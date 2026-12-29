// A folder of the disk that answers as the browser's own files do, for the checks of store.js without a browser. It can
// be full, and it can stop for good at any write, in the middle of it too, as when a computer loses its power.
import { closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openAsBlob, openSync, readdirSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";

const fail = (name) => {
	throw new DOMException(name, name);
};

export class Disk {
	/** Bytes that may still come. */
	room = Number.POSITIVE_INFINITY;
	/** So many changes of the disk are still done; the one after it stops half-way, and nothing works from then on. */
	left = Number.POSITIVE_INFINITY;
	changes = 0;
	isDead = false;

	constructor(path) {
		this.root = new Folder(this, path);
	}
	/** Every change of the disk asks here. Answers false for the one that is to be cut off in the middle. */
	may() {
		if (this.isDead) fail("InvalidStateError");
		this.changes++;
		if (this.left-- > 0) return true;
		this.isDead = true;
		return false;
	}
}

class Folder {
	kind = "directory";
	constructor(disk, path) {
		Object.assign(this, { disk, path });
	}
	async getDirectoryHandle(name, { create = false } = {}) {
		const path = join(this.path, name);
		if (!existsSync(path)) {
			if (!create) fail("NotFoundError");
			if (!this.disk.may()) fail("InvalidStateError");
			mkdirSync(path);
		}
		return new Folder(this.disk, path);
	}
	async getFileHandle(name, { create = false } = {}) {
		const path = join(this.path, name);
		if (!existsSync(path)) {
			if (!create) fail("NotFoundError");
			if (!this.disk.may()) fail("InvalidStateError");
			closeSync(openSync(path, "w"));
		}
		return new File(this.disk, path);
	}
	async removeEntry(name) {
		const path = join(this.path, name);
		if (!existsSync(path)) fail("NotFoundError");
		if (!this.disk.may()) fail("InvalidStateError");
		rmSync(path, { recursive: true });
	}
	async *entries() {
		for (const one of readdirSync(this.path, { withFileTypes: true })) {
			const path = join(this.path, one.name);
			yield [one.name, one.isDirectory() ? new Folder(this.disk, path) : new File(this.disk, path)];
		}
	}
}

class File {
	kind = "file";
	constructor(disk, path) {
		Object.assign(this, { disk, path });
	}
	getFile() {
		return openAsBlob(this.path);
	}
	async createSyncAccessHandle() {
		const { disk, path } = this;
		const file = openSync(path, "r+");
		return {
			truncate: (size) => ftruncateSync(file, size),
			write(bytes, { at }) {
				const whole = disk.may();
				const more = Math.max(0, at + bytes.length - statSync(path).size);
				if (more > disk.room) fail("QuotaExceededError");
				disk.room -= more;
				writeSync(file, bytes, 0, whole ? bytes.length : bytes.length >> 1, at);
				if (!whole) fail("InvalidStateError");
				return bytes.length;
			},
			flush: () => fsyncSync(file),
			close: () => closeSync(file),
		};
	}
}

/** Locks as a browser's, which end with their page. */
export class Locks {
	#held = new Set();
	async request(name, { ifAvailable, signal }, work) {
		while (this.#held.has(name)) {
			if (ifAvailable) return work(null);
			signal.throwIfAborted();
			await new Promise((done) => setTimeout(done, 1));
		}
		this.#held.add(name);
		try {
			return await work({ name });
		} finally {
			this.#held.delete(name);
		}
	}
}
