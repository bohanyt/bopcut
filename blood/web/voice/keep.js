// Takes that are not in the project yet, kept in this browser piece by piece while somebody speaks: after a crash, a
// closed page or a server that went away they are still here. The page has the first hour or so of a take in its memory too: a
// person may have the browser forget what it stored in the middle of it.

import { LASTS } from "../removed-lists.js";

const NAME = "bopcut-voice";

/** So much of a take stays in memory though it is stored, in bytes. */
const MEMORY = 300e6;

const done = (request) =>
	new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

const finished = (work) =>
	new Promise((resolve, reject) => {
		work.oncomplete = () => resolve();
		work.onerror = work.onabort = () => reject(work.error ?? new Error("The browser stored nothing."));
	});

function open(factory) {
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
	/** What could not be stored, or not yet: it stays in memory, so that a full disk loses nothing while the page is open. */
	#takes = new Map();
	#pieces = new Map();
	/** Which of the pieces are in memory only. */
	#loose = new Set();
	/** The takes of which memory let go of a part. */
	#parted = new Set();
	#held = new Map();

	constructor({ store = globalThis.indexedDB, locks = globalThis.navigator?.locks } = {}) {
		const opens = () => {
			this.#store = Promise.resolve()
				.then(() => open(store))
				// The browser closes it when it forgets all, or when the disk is full.
				.then((opened) => Object.assign(opened, { onclose: opens }))
				.catch(() => null);
		};
		opens();
		this.#locks = locks;
	}

	/** What the store answers to `ask(store)`. It throws when the store can't be read: that is not the same as nothing. */
	async #all(name, ask = (one) => one.getAll()) {
		return done(ask((await this.#store).transaction(name).objectStore(name)));
	}

	async #write(names, work) {
		const store = await this.#store;
		if (!store) return false;
		try {
			const all = store.transaction(names, "readwrite");
			work(all);
			await finished(all);
			return true;
		} catch {
			return false;
		}
	}

	/** Begins a take, or changes what is known of it. Its `id` is its name here. */
	async note(take) {
		this.#takes.set(take.id, { ...take });
		await this.claim(take.id);
		return this.#write(["takes"], (all) => all.objectStore("takes").put({ ...take }));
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

	/** The piece number `n` of a take. */
	async add(id, n, piece) {
		const mine = this.#pieces.get(id) ?? new Map();
		this.#pieces.set(id, mine);
		mine.set(n, piece);
		const name = `${id} ${n}`;
		this.#loose.add(name);
		if (!(await this.#write(["pieces"], (all) => all.objectStore("pieces").put({ take: id, n, ...piece })))) return;
		this.#loose.delete(name);
		if (n * piece.samples.byteLength <= MEMORY) return;
		mine.delete(n);
		this.#parted.add(id);
	}

	/** All pieces of a take in their order. Throws when they can't be read now: who took that for an empty take would throw it away. */
	async read(id) {
		// First what is in memory: a piece that gets stored meanwhile is then in both, not in neither.
		const mine = this.#pieces.get(id);
		const all = new Map(mine);
		try {
			const stored = await this.#all("pieces", (pieces) => pieces.getAll(IDBKeyRange.bound([id, 0], [id, Infinity])));
			for (const { n, frame, ms, samples } of stored) all.set(n, { frame, ms, samples });
		} catch (error) {
			// This page recorded it, and has all of it.
			if (!mine || this.#parted.has(id)) throw error;
		}
		return [...all].sort(([a], [b]) => a - b).map(([, piece]) => piece);
	}

	/** The takes of a project that no page is working on, the oldest first. */
	async left(project) {
		const stored = await this.#all("takes").catch(() => []);
		const all = new Map([...stored.map((take) => [take.id, take]), ...this.#takes]);
		const used = new Set(((await this.#locks?.query())?.held ?? []).map((lock) => lock.name));
		for (const { id, away } of all.values()) if (away && away + LASTS <= Date.now()) await this.drop(id);
		return [...all.values()]
			.filter((take) => take.project === project && !take.away && (this.#held.has(take.id) || !used.has(`${NAME}:${take.id}`)))
			.sort((a, b) => a.started - b.started);
	}

	/** Lays a take aside that a person threw away: it stays in the store until it is put back, dropped, or its days are over. False when the store has not all of it. */
	async setAside(take, at = Date.now()) {
		if ([...this.#loose].some((name) => name.startsWith(`${take.id} `))) return false;
		if (!(await this.#write(["takes"], (all) => all.objectStore("takes").put({ ...take, away: at })))) return false;
		this.#forget(take.id);
		return true;
	}

	/** Those that were laid aside, of every project. */
	async aside() {
		return (await this.#all("takes").catch(() => [])).filter(({ away }) => away && away + LASTS > Date.now());
	}

	/** Puts one back: `left` has it again. False when it is gone. */
	async putBack(id) {
		const take = (await this.aside()).find((one) => one.id === id);
		if (!take) return false;
		const { away: _, ...rest } = take;
		return this.#write(["takes"], (all) => all.objectStore("takes").put(rest));
	}

	/** Forgets a take: it is in the project now, or its days are over. */
	async drop(id) {
		await this.#write(["takes", "pieces"], (all) => {
			all.objectStore("takes").delete(id);
			all.objectStore("pieces").delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
		});
		this.#forget(id);
	}

	/** Lets go of what this page holds of it. */
	#forget(id) {
		this.#takes.delete(id);
		this.#pieces.delete(id);
		this.#parted.delete(id);
		for (const name of this.#loose) if (name.startsWith(`${id} `)) this.#loose.delete(name);
		this.#held.get(id)?.();
		this.#held.delete(id);
	}
}
