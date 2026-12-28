// The few things the server does with files. They are in one object so that a check can put a
// disk in its place that fills up, or stops half-way through a write.
//
// Nothing here keeps a file open: a write opens, writes, waits for the disk and closes. So an idle
// server holds no handle, and a rename is never in the way of an open file.

import { mkdir, open, readFile, rename, rm } from "node:fs/promises";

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
		await rename(from, to);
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
		default:
			return `The project could not be written: ${error?.message ?? error}`;
	}
}
