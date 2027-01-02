// The few things the server does with files. They are in one object so that a check can put a
// disk in its place that fills up, or stops half-way through a write.
//
// Nothing here keeps a file open: a write opens, writes, waits for the disk and closes. So an idle
// server holds no handle, and a rename is never in the way of an open file.

import { existsSync } from "node:fs";
import { copyFile, link, mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";

/** What a file system says that has no second name for a file. */
const NO_LINKS = new Set(["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "EACCES", "EISDIR", "EMLINK"]);

/** Whether a failure says that, and no other name can be given here: then a copy is made. */
export const hasNoLinks = (error) => NO_LINKS.has(error?.code);

/** How long a rename waits between its tries, in ms: 1.6 s in all. */
const TRIES = [20, 50, 100, 200, 400, 800];
/** What Windows says while something reads there for a moment: a virus scanner, a backup, the search. */
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);

/** A rename that waits for whoever reads a file of it: on Windows a new file or folder is looked through as soon as it is there. */
export async function renameSoon(from, to, { windows = process.platform === "win32", move = rename } = {}) {
	for (let i = 0; ; i += 1) {
		try {
			return await move(from, to);
		} catch (error) {
			if (!windows || !HELD.has(error.code) || i === TRIES.length) throw error;
		}
		await new Promise((done) => setTimeout(done, TRIES[i]));
	}
}

export const disk = {
	/** The bytes of a file, or null when it is not there. */
	async read(path) {
		try {
			return new Uint8Array(await readFile(path));
		} catch (error) {
			if (error.code === "ENOENT") return null;
			throw error;
		}
	},

	/**
	 * Makes a file, or replaces all of it, and waits until it is on the disk. A crash in the middle
	 * leaves half a file: write under another name and `rename` it.
	 */
	async write(path, bytes) {
		const file = await open(path, "w");
		try {
			await file.writeFile(bytes);
			await file.sync();
		} finally {
			await file.close();
		}
	},

	/**
	 * Makes a file that is not there yet, and waits until it is on the disk. Answers false, and
	 * changes nothing, when a file of that name is there: of two that try at once, one makes it.
	 * The file is whole from the moment it has its name: it is written under another name first,
	 * and gets its own as a second name of the same file, which fails when the name is taken.
	 */
	async create(path, bytes) {
		const draft = `${path}.${process.pid}-${Math.random().toString(36).slice(2, 10)}.new`;
		try {
			await disk.write(draft, bytes);
			await link(draft, path);
			return true;
		} catch (error) {
			if (error.code === "EEXIST") return false;
			if (!hasNoLinks(error)) throw error;
		} finally {
			await rm(draft, { force: true }).catch(() => {});
		}
		// A file system without second names: the file is made by a call that fails when it is there.
		let file;
		try {
			file = await open(path, "wx");
		} catch (error) {
			if (error.code === "EEXIST") return false;
			throw error;
		}
		try {
			await file.writeFile(bytes);
			await file.sync();
		} finally {
			await file.close();
		}
		return true;
	},

	/** The names in a folder. None when it is not there. */
	async list(path) {
		try {
			return await readdir(path);
		} catch (error) {
			if (error.code === "ENOENT") return [];
			throw error;
		}
	},

	/** Cuts a file to `at` bytes, puts `bytes` there, and waits until they are on the disk. */
	async writeAt(path, at, bytes) {
		const file = await open(path, "r+");
		try {
			await file.truncate(at);
			let done = 0;
			while (done < bytes.length) {
				const { bytesWritten } = await file.write(bytes, done, bytes.length - done, at + done);
				if (!bytesWritten) throw Object.assign(Error("the disk took no more bytes"), { code: "ENOSPC" });
				done += bytesWritten;
			}
			await file.datasync();
		} finally {
			await file.close();
		}
	},

	/** Puts a file in the place of another in one go: after a crash there is the old one or the new one. */
	async rename(from, to) {
		await renameSoon(from, to);
	},

	/**
	 * Gives the bytes of a file a second name, in place of what had it. What is put in the first one's place later is no
	 * change of this one. It is a help and never waited for: when another program holds the old one, it fails at once.
	 */
	async keepAs(from, to) {
		const beside = `${to}.new`;
		await rm(beside, { force: true });
		try {
			await link(from, beside);
		} catch (error) {
			if (!hasNoLinks(error)) throw error;
			await copyFile(from, beside);
			const file = await open(beside, "r+");
			await file.sync().finally(() => file.close());
		}
		try {
			await rename(beside, to);
		} catch (error) {
			await rm(beside, { force: true }).catch(() => {});
			throw error;
		}
	},

	/** When a file was written last, in milliseconds since 1970. 0 when it is not there. */
	async changed(path) {
		return (await stat(path).catch(() => null))?.mtimeMs ?? 0;
	},

	/** No error when it is not there. */
	async remove(path) {
		await rm(path, { force: true });
	},

	/** Makes a rename last through a power cut, where the system can do that for a folder. */
	async syncFolder(path) {
		let folder;
		try {
			folder = await open(path, "r");
			await folder.sync();
		} catch {
			// Windows opens no folder for this. The rename itself is done.
		} finally {
			await folder?.close().catch(() => {});
		}
	},

	async isThere(path) {
		return existsSync(path);
	},

	async makeFolder(path) {
		await mkdir(path, { recursive: true });
	},
};

/** Why a write failed, for a person. */
export function whyNotWritten(error) {
	switch (error?.code) {
		case "ENOSPC":
		case "EDQUOT":
			return "The disk is full.";
		case "EACCES":
		case "EPERM":
		case "EROFS":
			return "The project's folder can't be written to.";
		case "EBUSY":
			return "Another program holds the project's file.";
		case "ENOENT":
			return "The project's folder is gone.";
		// What systems say of a disk that was pulled out, or a network drive that is away.
		case "EIO":
		case "ENXIO":
		case "ENODEV":
		case "EINVAL":
		case "EBADF":
		case "ESTALE":
		case "ETIMEDOUT":
		case "EHOSTUNREACH":
		case "UNKNOWN":
			return "The disk with the project does not answer.";
		default:
			return `The project could not be written: ${error?.message ?? error}`;
	}
}
