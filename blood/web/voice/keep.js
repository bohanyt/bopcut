// Takes that are not in the project yet, kept in this browser piece by piece while somebody speaks: after a crash, a
// closed page or a server that went away they are still here.

const NAME = "bopcut-voice";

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
	#held = new Map();

	constructor({ store = globalThis.indexedDB, locks = globalThis.navigator?.locks } = {}) {
		this.#store = Promise.resolve()
			.then(() => open(store))
			.catch(() => null);
		this.#locks = locks;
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
		return [...this.#pieces.values()].some((pieces) => pieces.size > 0);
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
		if (await this.#write(["pieces"], (all) => all.objectStore("pieces").put({ take: id, n, ...piece }))) mine.delete(n);
	}

	/** All pieces of a take in their order. */
	async read(id) {
		// First what is in memory: a piece that gets stored meanwhile is then in both, not in neither.
		const all = new Map(this.#pieces.get(id));
		const store = await this.#store;
		if (store) {
			const range = IDBKeyRange.bound([id, 0], [id, Infinity]);
			const stored = await done(store.transaction("pieces").objectStore("pieces").getAll(range));
			for (const { n, frame, ms, samples } of stored) all.set(n, { frame, ms, samples });
		}
		return [...all].sort(([a], [b]) => a - b).map(([, piece]) => piece);
	}

	/** The takes of a project that no page is working on, the oldest first. */
	async left(project) {
		const store = await this.#store;
		const stored = store ? await done(store.transaction("takes").objectStore("takes").getAll()) : [];
		const all = new Map([...stored.map((take) => [take.id, take]), ...this.#takes]);
		const used = new Set(((await this.#locks?.query())?.held ?? []).map((lock) => lock.name));
		return [...all.values()]
			.filter((take) => take.project === project && (this.#held.has(take.id) || !used.has(`${NAME}:${take.id}`)))
			.sort((a, b) => a.started - b.started);
	}

	/** Forgets a take: it is in the project now, or a person threw it away. */
	async drop(id) {
		await this.#write(["takes", "pieces"], (all) => {
			all.objectStore("takes").delete(id);
			all.objectStore("pieces").delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
		});
		this.#takes.delete(id);
		this.#pieces.delete(id);
		this.#held.get(id)?.();
		this.#held.delete(id);
	}
}
