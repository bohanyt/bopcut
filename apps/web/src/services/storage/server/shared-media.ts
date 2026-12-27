// Media that several projects use takes its room on the disk once (#419): each project keeps a file of its own
// name, and the names are hard links to the same bytes. That is safe for files bopcut keeps, which are replaced
// or removed but never written over: taking one name away leaves the others. A person's or an agent's own file is
// never linked, because writing over it later would change the project's media.
import { promises as fs } from "node:fs";
import path from "node:path";

/** Smaller files are not looked for in other projects: they cost less than the look. */
export const SHARED_FROM_BYTES = 4 * 1024 * 1024;
const CHUNK = 1024 * 1024;
const MEDIA_FILE = /^[a-zA-Z0-9_-]{1,128}\.[a-z0-9]{1,10}$/;

async function sameBytes(one: string, other: string): Promise<boolean> {
	const a = await fs.open(one, "r");
	try {
		const b = await fs.open(other, "r");
		try {
			const [left, right] = [Buffer.allocUnsafe(CHUNK), Buffer.allocUnsafe(CHUNK)];
			for (let at = 0; ; ) {
				const [{ bytesRead }, second] = await Promise.all([a.read(left, 0, CHUNK, at), b.read(right, 0, CHUNK, at)]);
				if (bytesRead !== second.bytesRead || left.compare(right, 0, bytesRead, 0, bytesRead) !== 0) return false;
				if (bytesRead === 0) return true;
				at += bytesRead;
			}
		} finally {
			await b.close();
		}
	} finally {
		await a.close();
	}
}

/** Makes `target` a second name of `file`. False when the drive cannot: another drive, or one without hard links. */
export async function linkFile(file: string, target: string): Promise<boolean> {
	return fs.link(file, target).then(() => true, () => false);
}

/**
 * Makes `target` a second name of media in some project under `projects` that has the same bytes as `source`.
 * False, and no `target`, when there is none.
 */
export async function linkStoredTwin({ projects, source, target }: { projects: string; source: string; target: string }): Promise<boolean> {
	try {
		// As bigints: Windows numbers files past what a number holds exactly.
		const { size, ino, dev } = await fs.stat(source, { bigint: true });
		if (size < BigInt(SHARED_FROM_BYTES)) return false;
		const seen = new Set([`${dev}:${ino}`]);
		for (const id of await fs.readdir(projects).catch(() => [])) {
			const media = path.join(projects, id, "media");
			const names = (await fs.readdir(media).catch(() => [])).filter((name) => MEDIA_FILE.test(name));
			const stats = await Promise.all(names.map((name) => fs.lstat(path.join(media, name), { bigint: true }).catch(() => null)));
			for (const [i, stat] of stats.entries()) {
				if (!stat?.isFile() || stat.size !== size || seen.has(`${stat.dev}:${stat.ino}`)) continue;
				seen.add(`${stat.dev}:${stat.ino}`);
				// Linked first, then compared: what was compared is what the project gets, whatever happens to the other name.
				if (!(await linkFile(path.join(media, names[i]), target))) continue;
				if (await sameBytes(source, target)) return true;
				await fs.rm(target, { force: true });
			}
		}
	} catch (error) {
		// Sharing only saves room: without it the file is stored by itself.
		console.warn("Could not look for the same media in other projects:", error);
		await fs.rm(target, { force: true }).catch(() => {});
	}
	return false;
}
