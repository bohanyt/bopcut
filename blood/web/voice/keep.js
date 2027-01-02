// Takes that are not in the project yet, kept in this browser piece by piece while somebody speaks: after a crash, a
// closed page or a server that went away they are still here. The page has the first hour or so of a take in its memory too: a
// person may have the browser forget what it stored in the middle of it.

import { FOLDER, Ring } from "./tail.js";
import { LASTS } from "../removed-lists.js";

const NAME = "bopcut-voice";
/** Where the end of a take is that the page had no time to store: by the name of the take, in what a browser writes at once. */
const QUICK = `${NAME}:end:`;
/** So long is the store waited for, in milliseconds. After a computer slept it may never answer: then it counts as full. */
const ANSWERS = 4000;

/** How long a take waits for the thread that stores it too, before it is forgotten. Milliseconds. */
const LATE = 2000;

/** So many pieces are read at once, a minute of them: a long take takes its time, and each part of it has to answer. */
const AT_ONCE = 600;
/** So much of a take stays in memory though it is stored, in bytes. */
const MEMORY = 300e6;

const done = (request) =>
	new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

export const finished = (work) =>
	new Promise((resolve, reject) => {
		work.oncomplete = () => resolve();
		work.onerror = work.onabort = () => reject(work.error ?? new Error("The browser stored nothing."));
	});

const inTime = (work) => {
	let late;
	return Promise.race([work, new Promise((_, fail) => (late = setTimeout(fail, ANSWERS, new Error("The browser's store does not answer."))))]).finally(() => clearTimeout(late));
};

/** Samples as letters, and back. */
function lettersOf(samples) {
	const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
	let text = "";
	for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
	return btoa(text);
}
const samplesOf = (letters) => new Int16Array(Uint8Array.from(atob(letters), (one) => one.charCodeAt(0)).buffer);

/** What a page writes at once, or null where a browser lets it keep nothing: even asking for it fails there. */
function quickStore() {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

/**
 * Pieces in their order, each moment once: the same one may come from the store, the memory and what was written in a hurry,
 * cut in other places.
 */
function inOrder(pieces, rate) {
	const all = [];
	let end = -Infinity;
	for (const piece of pieces.sort((a, b) => a.frame - b.frame || b.samples.length - a.samples.length)) {
		const over = Math.max(0, end - piece.frame);
		if (over && over >= piece.samples.length) continue;
		all.push(over ? { frame: piece.frame + over, ms: piece.ms + (over / rate) * 1000, samples: piece.samples.subarray(over) } : piece);
		end = piece.frame + piece.samples.length;
	}
	return all;
}

export function openStore(factory = globalThis.indexedDB) {
	const asked = factory.open(NAME, 1);
	asked.onupgradeneeded = () => {
		asked.result.createObjectStore("takes", { keyPath: "id" });
		asked.result.createObjectStore("pieces", { keyPath: ["take", "n"] });
	};
	return done(asked);
}

export class Keeper {
	#store;
	#locks;
	#quick;
	/** What could not be stored, or not yet: it stays in memory, so that a full disk loses nothing while the page is open. */
	#takes = new Map();
	#pieces = new Map();
	/** Which of the pieces are in memory only. */
	#loose = new Set();
	/** The last piece of each take that came to this page. */
	#last = new Map();
	/** The takes of which memory let go of a part. */
	#parted = new Set();
	#held = new Map();
	/** The thread that stores beside this page (keep-worker.js), and who waits until it is done with a take. */
	#beside = null;
	#ends = new Map();
	/** The threads that write the ends of takes into files, by the names of the takes. */
	#followers = new Map();

	constructor({ store = globalThis.indexedDB, locks = globalThis.navigator?.locks, quick = quickStore() } = {}) {
		this.#quick = quick;
		const opens = () => {
			this.#store = Promise.resolve()
				.then(() => openStore(store))
				// The browser closes it when it forgets all, or when the disk is full.
				.then((opened) => Object.assign(opened, { onclose: opens }))
				.catch(() => null);
		};
		opens();
		this.#locks = locks;
	}

	/** What the store answers to `ask(store)`. It throws when the store can't be read: that is not the same as nothing. */
	#all(name, ask = (one) => one.getAll()) {
		return inTime(this.#store.then((store) => done(ask(store.transaction(name).objectStore(name)))));
	}

	async #write(names, work, durability = "default") {
		const store = await this.#store;
		if (!store) return false;
		try {
			const all = store.transaction(names, "readwrite", { durability });
			work(all);
			await finished(all);
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * A line for the thread of the sound, by which each piece is stored without waiting for this page. Undefined where
	 * there is none: then the page alone stores them. `take`: one that goes on with this microphone.
	 */
	line(take = null) {
		try {
			if (!this.#beside) {
				this.#beside = new Worker(new URL("./keep-worker.js", import.meta.url), { type: "module" });
				this.#beside.onmessage = ({ data }) => this.#ends.get(data.ended)?.();
				// It could not be loaded: nobody waits for it, and it stores nothing after a take is forgotten.
				this.#beside.onerror = ({ target }) => {
					target.terminate();
					this.#beside = null;
					for (const done of this.#ends.values()) done();
				};
			}
			const { port1, port2 } = new MessageChannel();
			this.#beside.postMessage({ line: port1, goes: take?.id }, [port1]);
			return port2;
		} catch {
			return undefined;
		}
	}

	/** What comes by the line is this take from now on. */
	begin({ id, rate, started }) {
		this.#beside?.postMessage({ begin: id, rate, started });
	}

	/** Nothing of this take is stored after this. */
	async #end(id) {
		if (!this.#beside) return;
		await new Promise((done) => {
			const late = setTimeout(done, LATE);
			this.#ends.set(id, () => (clearTimeout(late), done()));
			this.#beside.postMessage({ end: id });
		});
		this.#ends.delete(id);
	}

	/**
	 * The page goes this very moment, and the store would answer too late: what it does not have yet, and `tail`, the piece
	 * `{ frame, ms, samples }` that did not come yet, are written where that takes no time. `read` puts all together.
	 */
	hurry(take, tail = null) {
		const loose = [...(this.#pieces.get(take.id) ?? [])].filter(([n]) => this.#loose.has(`${take.id} ${n}`)).map(([, piece]) => piece);
		const put = (pieces) => {
			if (!pieces.length) return false;
			try {
				this.#quick.setItem(QUICK + take.id, JSON.stringify({ take, pieces: pieces.map(({ samples, ...rest }) => ({ ...rest, samples: lettersOf(samples) })) }));
				return true;
			} catch {
				return false;
			}
		};
		// There is room for half a minute or so.
		return put(tail ? [...loose, tail] : loose) || put(tail ? [tail] : []);
	}

	/**
	 * Has a thread of its own write down what the microphone hears (`memory`, tail.js), for a browser that is ended hard: the
	 * pieces come later, and much later from a page that draws. Where that can't be, the pieces are all there is.
	 */
	follow(id, memory) {
		if (!memory || typeof Worker !== "function" || !globalThis.navigator?.storage?.getDirectory) return;
		try {
			const worker = new Worker(new URL("./tail-worker.js", import.meta.url), { type: "module" });
			worker.addEventListener("error", () => this.#followers.delete(id));
			worker.postMessage({ memory, name: id });
			this.#followers.set(id, worker);
		} catch {
			// As above.
		}
	}

	/** What such a thread wrote, after the frame `from`: a piece, or null. */
	async #followed(id, from) {
		try {
			const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER);
			const file = await (await folder.getFileHandle(id)).getFile();
			return new Ring(await file.arrayBuffer()).after(from);
		} catch {
			return null;
		}
	}

	async #unfollow(id) {
		const worker = this.#followers.get(id);
		this.#followers.delete(id);
		if (worker) return worker.postMessage("forget");
		try {
			const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER);
			await folder.removeEntry(id);
		} catch {
			// There is none.
		}
	}

	#forgetHurried(id) {
		try {
			this.#quick.removeItem(QUICK + id);
		} catch {
			// There is none.
		}
	}

	/** What was written so, by the name of the take: `{ take, pieces }`, or null. */
	#hurried(id) {
		try {
			const kept = JSON.parse(this.#quick.getItem(QUICK + id));
			return kept && { take: kept.take, pieces: kept.pieces.map((piece) => ({ ...piece, samples: samplesOf(piece.samples) })) };
		} catch {
			return null;
		}
	}

	#hurriedIds() {
		try {
			return Array.from({ length: this.#quick.length }, (_, i) => this.#quick.key(i)).filter((name) => name?.startsWith(QUICK)).map((name) => name.slice(QUICK.length));
		} catch {
			return [];
		}
	}

	/** Begins a take, or changes what is known of it. Its `id` is its name here. */
	async note(take) {
		this.#takes.set(take.id, { ...take });
		await this.claim(take.id);
		return inTime(this.#write(["takes"], (all) => all.objectStore("takes").put({ ...take }), "strict")).catch(() => false);
	}

	/** Whether something is in the memory of this page only: a full disk, or a browser that stores nothing. */
	get isLoose() {
		return this.#loose.size > 0;
	}

	/** Works on a take: no other page takes it for one that was left behind. False when another one has it. */
	async claim(id) {
		if (this.#held.has(id) || !this.#locks) return true;
		return new Promise((got) => {
			const hold = (lock) => {
				got(!!lock);
				return lock ? new Promise((free) => this.#held.set(id, free)) : null;
			};
			this.#locks.request(`${NAME}:${id}`, { ifAvailable: true }, hold).catch(() => got(true));
		});
	}

	/**
	 * A piece of a take. Its frame is its number, the same one it has where the other thread stores it. It is stored when
	 * this is over, or the store does not answer and it stays in memory.
	 */
	add(id, piece) {
		return inTime(this.#add(id, piece)).catch(() => {});
	}

	async #add(id, piece) {
		const n = piece.frame;
		const mine = this.#pieces.get(id) ?? new Map();
		this.#pieces.set(id, mine);
		const [first = n] = mine.keys();
		mine.set(n, piece);
		this.#last.set(id, n);
		const name = `${id} ${n}`;
		this.#loose.add(name);
		if (!(await this.#write(["pieces"], (all) => all.objectStore("pieces").put({ take: id, n, ...piece })))) return;
		this.#loose.delete(name);
		if ((n - first) * piece.samples.BYTES_PER_ELEMENT <= MEMORY) return;
		mine.delete(n);
		this.#parted.add(id);
	}

	/**
	 * All pieces of a take in their order. `rate` is its own, and `isCut`: nobody ended it, so its end may be in the file of
	 * its thread. Throws when they can't be read now: who took that for an empty take would throw it away.
	 */
	async read(id, { rate, isCut = false } = {}) {
		// First what is in memory: a piece that gets stored meanwhile is then in both, not in neither.
		const mine = this.#pieces.get(id);
		const all = [...(mine?.values() ?? [])];
		// The other thread may have gone on a little longer than the take.
		const last = this.#last.get(id) ?? Infinity;
		try {
			for (let from = 0; ; ) {
				const some = await this.#all("pieces", (pieces) => pieces.getAll(IDBKeyRange.bound([id, from], [id, Infinity]), AT_ONCE));
				for (const { n, frame, ms, samples } of some) if (n <= last && !mine?.has(n)) all.push({ frame, ms, samples });
				if (some.length < AT_ONCE) break;
				from = some.at(-1).n + 1;
			}
		} catch (error) {
			// This page recorded it, and has all of it.
			if (!mine || this.#parted.has(id)) throw error;
		}
		const pieces = inOrder([...all, ...(this.#hurried(id)?.pieces ?? [])], rate);
		const end = pieces.at(-1);
		const rest = isCut && end ? await inTime(this.#followed(id, end.frame + end.samples.length)).catch(() => null) : null;
		return rest ? [...pieces, rest] : pieces;
	}

	/** The takes of a project that no page is working on, the oldest first. */
	async left(project) {
		const stored = await this.#all("takes").catch(() => []);
		const all = new Map(this.#hurriedIds().flatMap((id) => (this.#hurried(id)?.take ? [[id, this.#hurried(id).take]] : [])));
		// What was stored later knows more, but for when the film began to play: that may have come too late for it.
		for (const take of stored) {
			const { play = null, marks = [] } = all.get(take.id) ?? {};
			// So may the last lines of a whole script.
			all.set(take.id, { ...take, play: take.play ?? play, ...(marks.length > (take.marks?.length ?? 0) && { marks }) });
		}
		for (const [id, take] of this.#takes) all.set(id, take);
		const used = new Set(((await this.#locks?.query())?.held ?? []).map((lock) => lock.name));
		for (const { id, away } of all.values()) if (away && away + LASTS <= Date.now()) await this.drop(id);
		return [...all.values()]
			.filter((take) => take.project === project && !take.away && (this.#held.has(take.id) || !used.has(`${NAME}:${take.id}`)))
			.sort((a, b) => a.started - b.started);
	}

	/**
	 * Lays a take aside that a person threw away: it stays in the store until it is put back, ended, or its days are over.
	 * All of it goes there first, also what only this page, the quick storage or the file of its thread has (`isCut`, as for
	 * `read`). False when the store takes no more. Throws when it does not answer: then the take is where it was.
	 */
	async setAside(take, { isCut = false, at = Date.now() } = {}) {
		const { id, rate } = take;
		if (!(await inTime(this.#store))) return false;
		await this.#end(id);
		const loose = [...(this.#pieces.get(id) ?? [])].filter(([n]) => this.#loose.has(`${id} ${n}`)).map(([, piece]) => piece);
		const last = isCut ? (await this.read(id, { rate, isCut })).slice(-1) : [];
		const missing = [];
		for (const piece of [...loose, ...(this.#hurried(id)?.pieces ?? []), ...last]) {
			const stored = await this.#all("pieces", (pieces) => pieces.getAll(IDBKeyRange.bound([id, piece.frame], [id, piece.frame])));
			// The beginning of the same piece may be there.
			if (!stored.some(({ n, samples }) => n === piece.frame && samples.length >= piece.samples.length)) missing.push(piece);
		}
		// The shorter first: of two with one number the longer one stays.
		missing.sort((one, other) => one.samples.length - other.samples.length);
		const isStored = await inTime(
			this.#write(["takes", "pieces"], (all) => {
				all.objectStore("takes").put({ ...take, away: at });
				for (const { frame, ms, samples } of missing) all.objectStore("pieces").put({ take: id, n: frame, frame, ms, samples: samples.slice() });
			}, "strict"),
		);
		if (!isStored) return false;
		this.#forgetHurried(id);
		void this.#unfollow(id);
		this.#forget(id);
		return true;
	}

	/** Those that were laid aside, of every project. Throws when the store can't be read now. */
	async aside() {
		if (!(await inTime(this.#store))) return [];
		return (await this.#all("takes")).filter(({ away }) => away && away + LASTS > Date.now());
	}

	/** Puts one back: `left` has it again. False when it is gone. */
	async putBack(id) {
		const take = (await this.aside()).find((one) => one.id === id);
		if (!take) return false;
		const { away: _, ...rest } = take;
		return inTime(this.#write(["takes"], (all) => all.objectStore("takes").put(rest), "strict"));
	}

	/** Forgets one that was laid aside. One that is back by now stays. */
	async end(id) {
		if ((await this.aside()).some((one) => one.id === id)) await this.drop(id);
	}

	/** Forgets a take: it is in the project now, or its days are over. */
	async drop(id) {
		const goes = this.#end(id).then(() => this.#write(["takes", "pieces"], (all) => {
			all.objectStore("takes").delete(id);
			all.objectStore("pieces").delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
		})).then(async (isGone) => {
			// Without its end a take that is still stored would be found again, and shorter. However late it goes, its end goes too.
			if (isGone || !(await this.#store)) this.#forgetHurried(id);
		});
		await inTime(goes).catch(() => {});
		void this.#unfollow(id);
		this.#forget(id);
	}

	/** Lets go of what this page holds of it. */
	#forget(id) {
		this.#takes.delete(id);
		this.#pieces.delete(id);
		this.#parted.delete(id);
		this.#last.delete(id);
		for (const name of this.#loose) if (name.startsWith(`${id} `)) this.#loose.delete(name);
		this.#held.get(id)?.();
		this.#held.delete(id);
	}
}
