// The same media takes its room once: a file that comes into a project gets the bytes of another project as a second
// name (a hard link) when they are the same, and what is stored more than once can be merged.
//
// Merging is only done when the person asks. Nothing outside the folder of the projects is looked at or changed.
// Nothing here writes into a file: a name is replaced as a whole. So a project that is deleted, or whose file is
// replaced, takes nothing away from the others. On a drive without hard links everything stays a copy.

import { randomUUID } from "node:crypto";
import { copyFile, link, open, readdir, rm, stat } from "node:fs/promises";
import { renameSoon } from "./disk.js";

/** Smaller files are not worth a look. */
export const FROM = 4 * 1048576;
const PIECE = 1 << 20;
const look = (path) => stat(path, { bigint: true }).catch(() => null);
/** Whether a file is still the one that was looked at. */
const unchanged = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs;

/** The media files of all projects from `least` bytes on: `[{ project, path, about }]`. */
async function mediaIn(root, least) {
	const out = [];
	for (const one of await readdir(root, { withFileTypes: true }).catch(() => [])) {
		if (!one.isDirectory() || one.name.startsWith(".")) continue;
		const folder = `${root}/${one.name}/media`;
		for (const file of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
			// One that is on its way, or half replaced.
			if (!file.isFile() || file.name.startsWith(".") || file.name.endsWith(".part")) continue;
			const path = `${folder}/${file.name}`;
			const about = await look(path);
			if (about && about.size >= BigInt(least)) out.push({ project: one.name, path, about });
		}
	}
	return out;
}

/** Whether two files have the same bytes. Ends at the first that differ. */
export async function alike(a, b) {
	const one = await open(a);
	try {
		const two = await open(b);
		try {
			const [x, y] = [Buffer.allocUnsafe(PIECE), Buffer.allocUnsafe(PIECE)];
			const fill = async (file, into) => {
				let got = 0;
				while (got < PIECE) {
					const { bytesRead } = await file.read(into, got, PIECE - got, null);
					if (!bytesRead) break;
					got += bytesRead;
				}
				return got;
			};
			for (;;) {
				const [m, n] = await Promise.all([fill(one, x), fill(two, y)]);
				if (m !== n || x.compare(y, 0, n, 0, m) !== 0) return false;
				if (m < PIECE) return true;
			}
		} finally {
			await two.close();
		}
	} finally {
		await one.close();
	}
}

/**
 * Gives the file at `path`, which lies in a project, the bytes another project (or this one) has already: then it is
 * one file with two names. Answers whether it did.
 */
export async function shareOne(root, path, least = FROM) {
	const about = await look(path);
	if (!about || about.size < BigInt(least)) return false;
	for (const other of await mediaIn(root, least)) {
		if (other.path === path || other.about.size !== about.size || other.about.dev !== about.dev || other.about.ino === about.ino) continue;
		if (await replaced(path, about, other.path)) return true;
	}
	return false;
}

/**
 * Copies `from`, a file of the person, to `to` in a project: as a second name of the same bytes in a project, if
 * there are any, and else as a copy. Never as a name of `from` itself, which its owner may write over.
 */
export async function copyOne(root, from, to, least = FROM) {
	const beside = `${to}.part`;
	const about = await look(from);
	if (about && about.size >= BigInt(least)) {
		for (const other of await mediaIn(root, least)) {
			if (other.about.size !== about.size) continue;
			try {
				await link(other.path, beside);
				if (await alike(beside, from)) return await renameSoon(beside, to);
			} catch {
				// No hard links here: it is copied.
			}
			await rm(beside, { force: true });
		}
	}
	// A copy that was cut short is never taken for the file.
	await copyFile(from, beside);
	await renameSoon(beside, to);
}

/** Makes `path` a second name of `kept`, if the bytes are the same and `path` is still the file it was. */
async function replaced(path, about, kept) {
	const beside = `${path.slice(0, path.lastIndexOf("/"))}/.same-${randomUUID()}.part`;
	try {
		// Linked first and compared then: the bytes compared are the ones it gets, whoever replaces a name meanwhile.
		await link(kept, beside);
		if (!(await alike(beside, path)) || !unchanged(about, await look(path))) return false;
		await renameSoon(beside, path);
		return true;
	} catch {
		// No hard links here, or a file that is in use: it stays a copy.
		return false;
	} finally {
		await rm(beside, { force: true }).catch(() => {});
	}
}

/**
 * What is stored more than once. Without `merge` it only counts. `isOpen(project)`: names in an open project are not
 * replaced. Answers `{ files, bytes, left }`: how many names could be (or were) replaced, what that frees, and how
 * many stayed because their project is open or their file in use.
 */
export async function repeated(root, { merge = false, isOpen = () => false, least = FROM } = {}) {
	const sizes = new Map();
	for (const one of await mediaIn(root, least)) {
		const key = `${one.about.dev} ${one.about.size}`;
		if (!sizes.has(key)) sizes.set(key, new Map());
		const files = sizes.get(key);
		const file = String(one.about.ino);
		if (!files.has(file)) files.set(file, { names: [], about: one.about });
		files.get(file).names.push({ ...one, open: isOpen(one.project) });
	}
	const out = { files: 0, bytes: 0, left: 0 };
	for (const group of sizes.values()) {
		const files = [...group.values()];
		// The one that stays: of an open project first, then the one with the most names, then the oldest.
		files.sort((a, b) => b.names.some((one) => one.open) - a.names.some((one) => one.open) || Number(b.about.nlink - a.about.nlink) || Number(a.about.mtimeNs - b.about.mtimeNs));
		const stay = [];
		for (const file of files) {
			let kept = null;
			for (const one of stay) if (!kept && (await alike(one.names[0].path, file.names[0].path).catch(() => false))) kept = one;
			if (!kept) {
				stay.push(file);
				continue;
			}
			let done = 0;
			for (const one of file.names) {
				if (one.open || (merge && (isOpen(one.project) || !(await replaced(one.path, one.about, kept.names[0].path))))) out.left += 1;
				else done += 1;
			}
			out.files += done;
			// Its room is free only when none of its names is left, also outside the projects.
			if (BigInt(done) === file.about.nlink) out.bytes += Number(file.about.size);
		}
	}
	return out;
}
