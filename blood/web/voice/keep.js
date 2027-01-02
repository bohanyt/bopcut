// Takes that are not in the project yet, kept in this browser piece by piece while somebody speaks: after a crash, a
// closed page or a server that went away they are still here. The page has the first hour or so of a take in its memory too: a
// person may have the browser forget what it stored in the middle of it.

const NAME = "bopcut-voice";

/** How long a take waits for the thread that stores it too, before it is forgotten. Milliseconds. */
const LATE = 2000;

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
	/** What could not be stored, or not yet: it stays in memory, so that a full disk loses nothing while the page is open. */
	#takes = new Map();
	#pieces = new Map();
	/** Which of the pieces are in memory only. */
	#loose = new Set();
	/** The takes of which memory let go of a part. */
	#parted = new Set();
	#held = new Map();
	/** The thread that stores beside this page (keep-worker.js), and who waits until it is done with a take. */
	#beside = null;
	#ends = new Map();

	constructor({ store = globalThis.indexedDB, locks = globalThis.navigator?.locks } = {}) {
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
	async #all(name, ask = (one) => one.getAll()) {
		return done(ask((await this.#store).transaction(name).objectStore(name)));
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
	 * there is none: then the page alone stores them.
	 */
	line() {
		try {
			if (!this.#beside) {
				this.#beside = new Worker(new URL("./keep-worker.js", import.meta.url), { type: "module" });
				this.#beside.onmessage = ({ data }) => this.#ends.get(data.ended)?.();
				// It could not be loaded: nobody waits for it.
				this.#beside.onerror = () => {
					this.#beside = null;
					for (const done of this.#ends.values()) done();
				};
			}
			const { port1, port2 } = new MessageChannel();
			this.#beside.postMessage({ line: port1 }, [port1]);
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

	/** Begins a take, or changes what is known of it. Its `id` is its name here. */
	async note(take) {
		this.#takes.set(take.id, { ...take });
		await this.claim(take.id);
		return this.#write(["takes"], (all) => all.objectStore("takes").put({ ...take }), "strict");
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

	/** A piece of a take. Its frame is its number, the same one it has where the other thread stores it. */
	async add(id, piece) {
		const n = piece.frame;
		const mine = this.#pieces.get(id) ?? new Map();
		this.#pieces.set(id, mine);
		const [first = n] = mine.keys();
		mine.set(n, piece);
		const name = `${id} ${n}`;
		this.#loose.add(name);
		if (!(await this.#write(["pieces"], (all) => all.objectStore("pieces").put({ take: id, n, ...piece })))) return;
		this.#loose.delete(name);
		if ((n - first) * piece.samples.BYTES_PER_ELEMENT <= MEMORY) return;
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
			// The other thread may have gone on a little longer than the take.
			const last = mine ? Math.max(...mine.keys()) : Infinity;
			for (const { n, frame, ms, samples } of stored) if (n <= last && !mine?.has(n)) all.set(n, { frame, ms, samples });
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
		return [...all.values()]
			.filter((take) => take.project === project && (this.#held.has(take.id) || !used.has(`${NAME}:${take.id}`)))
			.sort((a, b) => a.started - b.started);
	}

	/** Forgets a take: it is in the project now, or a person threw it away. */
	async drop(id) {
		await this.#end(id);
		await this.#write(["takes", "pieces"], (all) => {
			all.objectStore("takes").delete(id);
			all.objectStore("pieces").delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
		});
		this.#takes.delete(id);
		this.#pieces.delete(id);
		this.#parted.delete(id);
		for (const name of this.#loose) if (name.startsWith(`${id} `)) this.#loose.delete(name);
		this.#held.get(id)?.();
		this.#held.delete(id);
	}
}
