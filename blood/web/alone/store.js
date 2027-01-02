// The projects a browser keeps by itself, in the files that belong to this page alone (the origin private file system).
// It runs in a worker (worker.js), and gets that folder handed in, so that the checks can give it one of the disk.
//
//   projects/<id>/save-12        the project as it was saved the 12th time, whole, with what is known of its files
//   projects/<id>/files/<file>   a video, picture, sound, 3D model or font, as it was brought in
//   projects/<id>/picture-12     the small picture of the 12th save, for the list
//   projects/<id>/removed-1767…  says that the project was thrown away, and when. Nothing else of it changes, so that it can
//                                come back. After 30 days it goes for good (../removed-lists.js)
//   projects/<id>/beside/<name>  what came with a project file and is no use here, to go back into the next one
//
// A save is a new file every time: a sum of all that follows, a line that says what is in it, the list of the files and
// the text. The one before it goes only when the new one is on the disk. So a save that was cut off leaves the last
// whole one where it was, and is known by its length and its sum.

import { LASTS } from "../removed-lists.js";

/** So many bytes of a file are held in memory while it is copied. */
export const PIECE = 4 << 20;
/** What a copy leaves free, so that the project itself can still be saved. */
export const SPARE = 32 << 20;
const FORMAT = 1;
/** The letters of a sum, and the space after it. */
const SUM = 65;
/** The first look at a save: its line fits in here, as a name has 200 letters at most. */
const HEAD = 4096;
const LINE_BREAK = 10;
const SAVE = /^save-(\d{1,15})$/;
const PICTURE = /^picture-(\d{1,15})$/;

const REMOVED = /^removed-(\d{13})$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** What stands in the way, by its `kind`: "full", "refused", "gone" (the project or the file is not there any more), "elsewhere" (another page has it), "trouble". */
export class Trouble extends Error {
	constructor(kind, message = kind) {
		super(message);
		this.kind = kind;
	}
}

/** What a browser throws, as one of the kinds above. */
export function troubleOf(error) {
	if (error instanceof Trouble) return error;
	if (error?.name === "QuotaExceededError") return new Trouble("full");
	if (error?.name === "SecurityError") return new Trouble("refused");
	if (error?.name === "NotFoundError") return new Trouble("gone");
	return new Trouble("trouble", error?.message || String(error));
}

const nothingThere = (error) => {
	if (error?.name === "NotFoundError") return null;
	throw error;
};

async function sumOf(bytes) {
	const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return Array.from(sum, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What a list says of a project, out of its text. One that only the first page has seen has none yet. */
function aboutOf(text) {
	if (!text.length) return { name: "" };
	const { metadata, settings } = JSON.parse(decoder.decode(text));
	return {
		name: String(metadata?.name ?? "").slice(0, 200),
		seconds: Math.round((metadata?.duration ?? 0) / 120) / 1000,
		width: settings?.canvasSize?.width,
		height: settings?.canvasSize?.height,
	};
}

export class Store {
	#root;
	#locks;
	#room;
	#now;
	/** What lets go of each project this page holds, by its id. */
	#held = new Map();
	/** The projects that are let go when their last copy is over, and how many copies each still has. */
	#leaving = new Set();
	#copies = new Map();
	/** The saves of a held project that are whole, the newest last, and the highest number there ever was. */
	#saves = new Map();
	/** What happens to a project happens one thing after another. Copies of files go on beside it. */
	#turns = new Map();

	/**
	 * `root()` answers the folder of the page. `locks` are the browser's: a project is one page's at a time.
	 * `room()` answers how many bytes may still come, or null when nobody knows.
	 */
	constructor({ root, locks, room = async () => null, now = () => new Date().toISOString() }) {
		this.#root = root;
		this.#locks = locks;
		this.#room = room;
		this.#now = now;
	}

	async #projects() {
		return (await this.#root()).getDirectoryHandle("projects", { create: true });
	}

	#turn(id, work) {
		const before = this.#turns.get(id) ?? Promise.resolve();
		const now = before.then(work, work);
		const over = now.catch(() => {});
		this.#turns.set(id, over);
		return now;
	}

	/** Holds the lock of a project until the function this answers is called. Null when another page has it, and still has it after `wait` milliseconds. */
	#lock(id, wait = 0) {
		if (!this.#locks) throw new Trouble("refused");
		const signal = wait ? AbortSignal.timeout(wait) : null;
		return new Promise((resolve, reject) => {
			this.#locks
				.request(`editor.project.${id}`, signal ? { signal } : { ifAvailable: true }, (lock) => (lock ? new Promise((letGo) => resolve(letGo)) : void resolve(null)))
				.catch((error) => (signal?.aborted ? resolve(null) : reject(error)));
		});
	}

	/** Takes a project for this page, a new one too. False when another page has it, and does not let go of it within `wait` milliseconds. */
	async take(id, wait = 0) {
		this.#leaving.delete(id);
		if (this.#held.has(id)) return true;
		const letGo = await this.#lock(id, wait);
		if (!letGo) return this.#held.has(id);
		this.#held.set(id, letGo);
		return true;
	}

	/** Lets another page have it, once everything is written. A page that takes it again before that keeps it. */
	async letGo(id) {
		this.#leaving.add(id);
		await this.#turn(id, () => {});
		this.#gone(id);
	}

	#gone(id) {
		if (!this.#leaving.has(id) || this.#copies.get(id)) return;
		this.#leaving.delete(id);
		this.#held.get(id)?.();
		this.#held.delete(id);
		this.#saves.delete(id);
	}

	/** The saves in a folder, `[{ n, file, head }]`, the newest first. `head` is null for one that was cut off. */
	async #savesIn(folder) {
		const found = [];
		for await (const [name, handle] of folder.entries()) {
			const n = Number(SAVE.exec(name)?.[1] ?? 0);
			if (!n || handle.kind !== "file") continue;
			const file = await handle.getFile();
			found.push({ n, file, head: await headOf(file) });
		}
		return found.sort((a, b) => b.n - a.n);
	}

	/** Every project, the one changed last first: `[{ id, name, changed, seconds, width, height, bytes, isOpen, picture }]`, `picture` a file or null. */
	async list() {
		return (await this.#all()).filter(({ at }) => !at);
	}

	/** Those that were thrown away and can come back, the last one first: the same of each, and `at`, when that was. */
	async removed() {
		return (await this.#all()).filter(({ at }) => at).sort((a, b) => b.at - a.at);
	}

	async #all() {
		const out = [];
		for await (const [id, folder] of (await this.#projects()).entries()) {
			if (folder.kind !== "directory") continue;
			const at = await removedAt(folder);
			if (at && at + LASTS <= Date.parse(this.#now())) {
				// The next look tries again what did not go.
				await this.end(id).catch(() => {});
				continue;
			}
			const [save] = (await this.#savesIn(folder)).filter(({ head }) => head);
			// One that is being made this moment, or a delete that was cut off.
			if (!save) {
				await this.#sweep(id);
				continue;
			}
			const { changed, name, seconds, width, height } = save.head;
			out.push({ ...(at && { at }), id, name, changed, seconds, width, height, bytes: await sizeOf(folder), isOpen: this.#held.has(id), picture: (await (await pictureIn(folder))?.handle.getFile()) ?? null });
		}
		return out.sort((a, b) => (a.changed < b.changed ? 1 : a.changed > b.changed ? -1 : a.id < b.id ? -1 : 1));
	}

	/** Takes away a folder that has no project in it, when no page is at work there. */
	async #sweep(id) {
		if (this.#held.has(id)) return;
		const letGo = await this.#lock(id);
		if (!letGo) return;
		try {
			await (await this.#projects()).removeEntry(id, { recursive: true });
		} catch {
			// The next look tries again.
		} finally {
			letGo();
		}
	}

	/**
	 * A project as it was saved last, also one that another page has open: `{ text, files, beside }`, as `open` answers it.
	 * Nothing is tidied up.
	 */
	async read(id) {
		// A page that has it open may take a save away while it is read here.
		for (let tries = 3; ; tries--) {
			try {
				const folder = await (await this.#projects()).getDirectoryHandle(id);
				for (const { file, head } of await this.#savesIn(folder)) {
					const read = head && (await readSave(file, head));
					if (read) return { text: read.text, files: await this.#filesOf(folder, read.files, false), beside: await besideOf(folder) };
				}
				throw new Trouble("trouble", "every save of it is damaged");
			} catch (error) {
				if (!tries || error?.name !== "NotFoundError") throw error;
			}
		}
	}

	/** Throws a project away: it says so in its folder, which takes no room. False when another page has it. */
	async remove(id) {
		return this.#marks(id, async (folder) => {
			if (!(await removedAt(folder))) await folder.getFileHandle(`removed-${Date.parse(this.#now())}`, { create: true });
		});
	}

	/** Puts it back. */
	async back(id) {
		return this.#marks(id, async (folder) => {
			for await (const [name] of folder.entries()) if (REMOVED.test(name)) await folder.removeEntry(name);
		});
	}

	async #marks(id, work) {
		if (!(await this.take(id))) return false;
		try {
			await this.#turn(id, async () => {
				const folder = await (await this.#projects()).getDirectoryHandle(id).catch(nothingThere);
				if (folder) await work(folder);
			});
			return true;
		} finally {
			await this.letGo(id);
		}
	}

	/** Deletes a project for good, with its files. Answers how many bytes that made free, or false when another page has it. */
	async end(id) {
		let bytes = 0;
		if (!(await this.take(id))) return false;
		try {
			await this.#turn(id, async () => {
				const projects = await this.#projects();
				const folder = await projects.getDirectoryHandle(id).catch(nothingThere);
				if (!folder) return;
				bytes = await sizeOf(folder);
				// The newest save goes last: a delete that is cut off never brings an older one back.
				for (const { n } of (await this.#savesIn(folder)).reverse()) await folder.removeEntry(`save-${n}`);
				await projects.removeEntry(id, { recursive: true });
			});
			return bytes;
		} finally {
			await this.letGo(id);
		}
	}

	/**
	 * A project this page has taken: `{ n, text, files, beside, cut }`, `n` the number of its last save. A file is what `save` was told of it, with its `blob`, or
	 * null when it was never whole here. `cut`: a newer save was cut off, and this is the one before it. Null when there is no such project.
	 */
	open(id) {
		return this.#turn(id, async () => {
			this.#mine(id);
			const folder = await (await this.#projects()).getDirectoryHandle(id).catch(nothingThere);
			if (!folder || (await removedAt(folder))) return null;
			const all = await this.#savesIn(folder);
			for (const [at, { n, file, head }] of all.entries()) {
				const read = head && (await readSave(file, head));
				if (!read) continue;
				this.#saves.set(id, { whole: [n], last: all[0].n });
				const files = await this.#filesOf(folder, read.files);
				return { n: all[0].n, text: read.text, files, beside: await besideOf(folder), cut: at > 0 };
			}
			if (all.length) throw new Trouble("trouble", "every save of it is damaged");
			return null;
		});
	}

	async #filesOf(folder, list, isTidied = true) {
		const inside = await folder.getDirectoryHandle("files").catch(nothingThere);
		const there = new Map();
		if (inside) for await (const [name, handle] of inside.entries()) if (handle.kind === "file") there.set(name, handle);
		const out = [];
		for (const one of list) {
			const file = await there.get(one.id)?.getFile();
			// One that is shorter was still on its way when the page went.
			const isWhole = file && file.size === one.bytes;
			if (isWhole) there.delete(one.id);
			// The browser knows a file by its ending, and here it has none.
			out.push({ ...one, blob: isWhole ? file.slice(0, file.size, one.type ?? "") : null });
		}
		if (isTidied) for (const name of there.keys()) await inside.removeEntry(name).catch(() => {});
		return out;
	}

	/**
	 * Saves what a page put aside in its last moment (late.js), when nothing newer was saved since: `n` is the number of
	 * the last save it knew of, or had begun. Answers false when there is something newer. A project that another page has,
	 * and keeps for `wait` milliseconds, is trouble of the kind "elsewhere": nothing is known of what was put aside then.
	 */
	async rescue(id, { n, text, files }, wait = 0) {
		const isMine = this.#held.has(id);
		if (!(await this.take(id, wait))) throw new Trouble("elsewhere");
		try {
			const folder = await (await this.#projects()).getDirectoryHandle(id, { create: true });
			const last = (await this.#savesIn(folder)).find(({ head }) => head)?.n ?? 0;
			if (n < last) return false;
			await this.save(id, { text, files });
			return true;
		} finally {
			if (!isMine) await this.letGo(id);
		}
	}

	#mine(id) {
		if (!this.#held.has(id)) throw new Trouble("gone", "another page has this project");
	}

	/**
	 * Saves a project this page has taken: `text` are the bytes of its file, `files` what the page wants to know of its
	 * media the next time, each with its `id`, and its `bytes` and `type`. Answers the number of the save, when it is on the disk.
	 */
	save(id, { text, files }) {
		return this.#turn(id, async () => {
			this.#mine(id);
			const folder = await (await this.#projects()).getDirectoryHandle(id, { create: true });
			const known = this.#saves.get(id) ?? { whole: [], last: (await this.#savesIn(folder))[0]?.n ?? 0 };
			this.#saves.set(id, known);
			// Only a project that nobody has worked on is empty. This would take somebody's work away.
			if (!text.length && known.last) throw new Trouble("trouble", "the project has no text");
			const list = encoder.encode(JSON.stringify(files));
			const head = encoder.encode(`${JSON.stringify({ v: FORMAT, changed: this.#now(), ...aboutOf(text), files: list.length, text: text.length })}\n`);
			const rest = new Uint8Array(head.length + list.length + text.length);
			rest.set(head);
			rest.set(list, head.length);
			rest.set(text, head.length + list.length);
			const whole = new Uint8Array(SUM + rest.length);
			whole.set(encoder.encode(`${await sumOf(rest)} `));
			whole.set(rest, SUM);
			const n = ++known.last;
			await write(folder, `save-${n}`, async (access) => put(access, whole, 0));
			// The one before stays, for the day the disk loses the newest. Anything older goes, and what was cut off.
			known.whole = [...known.whole.slice(-1), n];
			for await (const [name, handle] of folder.entries()) {
				const old = Number(SAVE.exec(name)?.[1] ?? 0);
				if (old && handle.kind === "file" && !known.whole.includes(old)) await folder.removeEntry(name).catch(() => {});
			}
			return n;
		});
	}

	/** The number of the save that its picture shows, or null. */
	async pictureOf(id) {
		return (await pictureIn(await (await this.#projects()).getDirectoryHandle(id)))?.n ?? null;
	}

	/** Keeps the picture of the save `n` of a project this page has taken, in place of the one before it. */
	putPicture(id, n, blob) {
		return this.#turn(id, async () => {
			this.#mine(id);
			const folder = await (await this.#projects()).getDirectoryHandle(id);
			const before = await pictureIn(folder);
			if (before?.n === n) return;
			await write(folder, `picture-${n}`, (access) => copy(blob, access, () => {}));
			if (before) await folder.removeEntry(`picture-${before.n}`);
		});
	}

	/**
	 * Copies a file into a project this page has taken, a piece at a time. `tell(bytes)` hears how far it is. What is
	 * not whole at the end is taken away again. `among`: "files", or "beside" for what the page has no use for.
	 */
	async putFile(id, name, blob, { among = "files", tell = () => {} } = {}) {
		if (among !== "files" && among !== "beside") throw new Trouble("trouble", `no place "${among}"`);
		this.#mine(id);
		this.#copies.set(id, (this.#copies.get(id) ?? 0) + 1);
		try {
			const room = await this.#room();
			if (room !== null && blob.size > room - SPARE) throw new Trouble("full");
			const project = await (await this.#projects()).getDirectoryHandle(id, { create: true });
			const folder = await project.getDirectoryHandle(among, { create: true });
			await write(folder, name, (access) => copy(blob, access, tell));
		} finally {
			this.#copies.set(id, this.#copies.get(id) - 1);
			this.#gone(id);
		}
	}
}

async function copy(blob, access, tell) {
	for (let at = 0; at < blob.size; at += PIECE) {
		const piece = await blob
			.slice(at, at + PIECE)
			.arrayBuffer()
			.catch(() => {
				throw new Trouble("gone", "the file can't be read any more");
			});
		put(access, new Uint8Array(piece), at);
		tell(Math.min(blob.size, at + PIECE));
	}
}

/** The line of a save, or null when the file is shorter or longer than the line says. */
async function headOf(file) {
	const bytes = new Uint8Array(await file.slice(SUM, SUM + HEAD).arrayBuffer());
	const end = bytes.indexOf(LINE_BREAK);
	if (end < 0) return null;
	try {
		const head = JSON.parse(decoder.decode(bytes.subarray(0, end)));
		return head.v === FORMAT && file.size === SUM + end + 1 + head.files + head.text ? { ...head, end: end + 1 } : null;
	} catch {
		return null;
	}
}

/** What is in a save, or null when its sum is another one. */
async function readSave(file, { end, files }) {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const rest = bytes.subarray(SUM);
	if ((await sumOf(rest)) !== decoder.decode(bytes.subarray(0, SUM - 1))) return null;
	return { files: JSON.parse(decoder.decode(rest.subarray(end, end + files))), text: rest.slice(end + files) };
}

/** When the project in a folder was thrown away, or 0. */
async function removedAt(folder) {
	for await (const [name] of folder.entries()) if (REMOVED.test(name)) return Number(REMOVED.exec(name)[1]);
	return 0;
}

/** The newest picture in a folder, `{ n, handle }`, or null. */
async function pictureIn(folder) {
	let best = null;
	for await (const [name, handle] of folder.entries()) {
		const n = Number(PICTURE.exec(name)?.[1] ?? 0);
		if (n > (best?.n ?? 0)) best = { n, handle };
	}
	return best;
}

/** Makes a file with `fill(access)` and brings it to the disk. A file that did not get whole is taken away. */
async function write(folder, name, fill) {
	const handle = await folder.getFileHandle(name, { create: true });
	try {
		const access = await handle.createSyncAccessHandle();
		try {
			access.truncate(0);
			await fill(access);
			access.flush();
		} finally {
			access.close();
		}
	} catch (error) {
		await folder.removeEntry(name).catch(() => {});
		throw error;
	}
}

/** Writes all of `bytes`. Some browsers write a part of them when the disk is full, and say so. */
function put(access, bytes, at) {
	if (access.write(bytes, { at }) < bytes.length) throw new Trouble("full");
}

/** `project/words/take-1.json` in the file of a project is `words take-1.json` here. */
export const besideName = (path) => path.replace(/^project\//, "").replace("/", " ");
async function besideOf(folder) {
	const inside = await folder.getDirectoryHandle("beside").catch(nothingThere);
	const out = [];
	if (inside) for await (const [name, handle] of inside.entries()) out.push({ path: `project/${name.replace(" ", "/")}`, blob: await handle.getFile() });
	return out;
}

async function sizeOf(folder) {
	let bytes = 0;
	for await (const [, handle] of folder.entries()) bytes += handle.kind === "directory" ? await sizeOf(handle) : (await handle.getFile()).size;
	return bytes;
}
