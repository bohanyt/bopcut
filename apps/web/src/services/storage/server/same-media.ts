// Media that projects stored before bopcut shared them (shared-media.ts), or that came in as uploads at the same
// time: finds files with the same bytes in all projects and makes them one file with several names, and back.
// Each project keeps its own name, so deleting or replacing media in one never reaches another.
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { dataRoot, renameWithRetry, restoreMediaWaveforms, retryTransient, toDisk, withProjectLock } from "./files";
import { linkFile, MEDIA_FILE, PROJECT, sameBytes, SHARED_FROM_BYTES } from "./shared-media";

type Name = { project: string; file: string };
/** One file on the disk, with its names in projects. `links` counts all its names, also those outside projects. */
type Stored = { key: string; dev: string; size: number; modified: bigint; links: number; names: Name[] };

export type SameMediaReport = {
	/** Names in projects that are (or with `count` would be) second names of another file. */
	files: number;
	/** What that frees: only files of which every name was replaced. */
	bytes: number;
	/** Projects left out in part because they are open in an editor. */
	open: string[];
	/** Names left as they were: in use, changed meanwhile, or on a drive that cannot link them. */
	left: number;
};

/** Whether something reads a project's media now. */
type IsOpen = (project: string) => boolean;
const never: IsOpen = () => false;

/** Every media file of `SHARED_FROM_BYTES` and more in the projects, each file once. */
async function storedFiles(projects: string): Promise<Stored[]> {
	const found = new Map<string, Stored>();
	for (const project of (await fs.readdir(projects).catch(() => [])).filter((name) => PROJECT.test(name)).sort()) {
		const media = path.join(projects, project, "media");
		const names = (await fs.readdir(media).catch(() => [])).filter((name) => MEDIA_FILE.test(name)).sort();
		const stats = await Promise.all(names.map((name) => fs.lstat(path.join(media, name), { bigint: true }).catch(() => null)));
		for (const [i, stat] of stats.entries()) {
			if (!stat?.isFile() || stat.size < BigInt(SHARED_FROM_BYTES)) continue;
			const key = `${stat.dev}:${stat.ino}`;
			const one = found.get(key) ?? { key, dev: String(stat.dev), size: Number(stat.size), modified: stat.mtimeNs, links: Number(stat.nlink), names: [] };
			one.names.push({ project, file: path.join(media, names[i]) });
			found.set(key, one);
		}
	}
	return [...found.values()];
}

/** Files of one size on one drive, for each size that several files have. */
function bySize(files: Stored[]): Stored[][] {
	const groups = new Map<string, Stored[]>();
	for (const file of files) {
		const key = `${file.dev}:${file.size}`;
		groups.set(key, [...(groups.get(key) ?? []), file]);
	}
	return [...groups.values()].filter((group) => group.length > 1);
}

/** What merging could free at most: files of exactly the same size, without reading any. */
export async function likelySameBytes(projects = path.join(dataRoot(), "projects")): Promise<number> {
	return bySize(await storedFiles(projects)).reduce((sum, group) => {
		const whole = group.filter(({ links, names }) => links === names.length).length;
		return sum + Math.min(whole, group.length - 1) * group[0].size;
	}, 0);
}

const isStill = async (file: string, { key, size, modified }: Stored) => {
	const now = await fs.lstat(file, { bigint: true }).catch(() => null);
	return !!now && `${now.dev}:${now.ino}` === key && Number(now.size) === size && now.mtimeNs === modified;
};

/** Puts `temp` in the place of a project's media file, unless that file changed or the project was opened since it was looked at. */
function takePlace(temp: string, { project, file }: Name, stored: Stored, isOpen: IsOpen): Promise<boolean> {
	return withProjectLock(project, async () => {
		if (!(await isStill(file, stored)) || isOpen(project)) return false;
		await renameWithRetry(temp, file);
		await restoreMediaWaveforms(project, path.basename(file, path.extname(file)), await retryTransient(() => fs.stat(file)));
		return true;
	});
}

/** A name for a file on its way, on the projects' drive and outside every project. */
async function tempName({ project, file }: Name): Promise<string> {
	const uploads = path.join(dataRoot(), "uploads");
	await fs.mkdir(uploads, { recursive: true });
	return path.join(uploads, `${project}.${path.basename(file, path.extname(file))}.${randomUUID()}.tmp`);
}

const drop = (temp: string) => retryTransient(() => fs.rm(temp, { force: true })).catch((error) => console.warn("Could not remove a link to other media:", error));

/** Makes one name of `from` a name of `keeper`, once all their bytes are found to be the same. */
async function shareOne(keeper: Stored, from: Stored, name: Name, isOpen: IsOpen): Promise<boolean> {
	const temp = await tempName(name);
	try {
		// Linked first, then compared: what was compared is what the project gets, whatever happens to the other name.
		if (!(await linkFile(keeper.names[0].file, temp)) || !(await sameBytes(temp, name.file))) return false;
		return await takePlace(temp, name, from, isOpen);
	} catch (error) {
		console.warn("Could not share a media file:", error);
		return false;
	} finally {
		await drop(temp);
	}
}

/**
 * Finds media stored more than once in the projects of the data folder, comparing whole files. With `merge` they become
 * one file; without it nothing is written. Projects that are open keep their files: an open editor would take its media
 * for changed.
 */
export async function mergeSameMedia({ merge, isOpen = never, signal }: { merge: boolean; isOpen?: IsOpen; signal?: AbortSignal }): Promise<SameMediaReport> {
	const report: SameMediaReport = { files: 0, bytes: 0, open: [], left: 0 };
	const open = new Set<string>();
	const held = (file: Stored) => file.names.some(({ project }) => isOpen(project));
	for (const group of bySize(await storedFiles(path.join(dataRoot(), "projects")))) {
		// Kept: a file that cannot be replaced now, else the one with the most names, else the oldest.
		group.sort((a, b) => Number(held(b)) - Number(held(a)) || b.links - a.links || (a.modified < b.modified ? -1 : 1));
		const keepers: Stored[] = [];
		for (const file of group) {
			signal?.throwIfAborted();
			let keeper: Stored | undefined;
			for (const each of keepers) if (await sameBytes(each.names[0].file, file.names[0].file).catch(() => false)) { keeper = each; break; }
			if (!keeper) {
				keepers.push(file);
				continue;
			}
			let replaced = 0;
			for (const name of file.names) {
				if (isOpen(name.project)) open.add(name.project);
				else if (!merge || (await shareOne(keeper, file, name, isOpen))) replaced++;
				else report.left++;
			}
			report.files += replaced;
			if (replaced === file.links) report.bytes += file.size;
		}
	}
	report.open = [...open].sort();
	return report;
}

/** The way back: gives every media file of these projects (all without `only`) bytes of its own again. */
export async function separateMedia({ only, isOpen = never, signal }: { only?: string[]; isOpen?: IsOpen; signal?: AbortSignal } = {}): Promise<SameMediaReport> {
	const report: SameMediaReport = { files: 0, bytes: 0, open: [], left: 0 };
	const open = new Set<string>();
	for (const stored of await storedFiles(path.join(dataRoot(), "projects"))) {
		let links = stored.links;
		for (const name of stored.names) {
			if (links < 2) break;
			if (only && !only.includes(name.project)) continue;
			signal?.throwIfAborted();
			if (isOpen(name.project)) { open.add(name.project); continue; }
			const temp = await tempName(name);
			try {
				const { atime, mtime } = await fs.stat(name.file);
				await fs.copyFile(name.file, temp, fs.constants.COPYFILE_EXCL);
				await fs.utimes(temp, atime, mtime);
				await toDisk(temp);
				if (!(await sameBytes(name.file, temp))) throw new Error("The copy is not the same");
				if (await takePlace(temp, name, stored, isOpen)) { links--; report.files++; report.bytes += stored.size; }
				else report.left++;
			} catch (error) {
				if ((error as NodeJS.ErrnoException)?.code === "ENOSPC") throw error;
				console.warn("Could not separate a media file:", error);
				report.left++;
			} finally {
				await drop(temp);
			}
		}
	}
	report.open = [...open].sort();
	return report;
}
