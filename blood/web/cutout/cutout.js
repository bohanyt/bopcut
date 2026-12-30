// Makes the mask that `cutout.make` says it needs: gets the models from the server, has the worker cut, first one picture
// for a person to look at and then the rest, and gives the mask to the project. README.md has the calls.

/** Why there is no mask: `code` is "stopped", "card", "away", "full", "model", "nothing" or "broken". */
export class Uncut extends Error {
	constructor(code, why) {
		super(why);
		this.name = "Uncut";
		this.code = code;
	}
}

/**
 * Why this computer can't cut out, or null when it can. Asked before anything is fetched. `gpu` is `navigator.gpu`.
 */
export async function whyNot(gpu = globalThis.navigator?.gpu) {
	const none = { english: "This needs a graphics card, and Chrome or Edge found none it can use.", indonesian: "Ini butuh kartu grafis, dan Chrome atau Edge tidak menemukan yang bisa dipakai." };
	if (!gpu) return none;
	const card = await gpu.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
	if (!card) return none;
	// One that the processor pretends to be needs minutes for each second of film.
	if (card.info?.isFallbackAdapter ?? card.isFallbackAdapter) return none;
	return null;
}

export class Cutouts {
	/**
	 * - `address(media)`: where a file of the project is.
	 * - `keep(file, { name, seconds, width, height })`: puts the mask into the project, `"for":"mask"`, and answers its id.
	 * - `own(media)`: where the server takes the message for the person's own program (`/matte/PROJECT/MEDIA`).
	 * - `start()`: a new worker. `models`: the address of the models. `reader`: that of the reader of media files.
	 * - `during(work)`: called with the promise of a mask that is made, and answers it.
	 * - `can()`: `whyNot`. `device`: "webgpu", or "wasm" for the checks.
	 */
	constructor({ address, keep, own = () => "", start = () => new Worker(new URL("./worker.js", import.meta.url), { type: "module" }), models = "/models/cutout", reader = () => import.meta.resolve("mediabunny"), fetch = globalThis.fetch.bind(globalThis), pause = 500, can = whyNot, device = "webgpu", during = (work) => work }) {
		Object.assign(this, { address, keep, own, start, models, reader, fetch, pause, can, device, during });
	}

	/** What is cut out now, or null. */
	now = null;

	/** What has to be fetched for an answer of `cutout.make`: `{ bytes, ready, site, lacks: [{ id, bytes }] }`. */
	async wanted({ what }) {
		if (what === "people") return { lacks: [], bytes: 0, ready: true, site: "" };
		const answer = await this.fetch(this.models).catch(() => null);
		const said = await answer?.json().catch(() => ({}));
		if (!answer?.ok) throw new Uncut("away", said?.why ?? "The editor's server does not answer.");
		const names = ["library", "characters", ...(what === "box" ? ["follow"] : [])];
		const known = names.map((id) => (Array.isArray(said?.models) ? said.models.find((one) => one?.id === id) : null));
		if (known.includes(undefined) || known.includes(null)) throw new Uncut("model", "The editor's server does not know the models for this. Close the editor and start it again, so that both are of one version.");
		const lacks = known.filter(({ ready }) => !ready).map(({ id, bytes, here, site }) => ({ id, bytes: bytes - here, site }));
		return { lacks, bytes: lacks.reduce((sum, { bytes }) => sum + bytes, 0), ready: !lacks.length, site: [...new Set(lacks.map(({ site }) => site))].join(", ") };
	}

	/**
	 * Begins with `needs`, the answer of `cutout.make`. `told(state)` is called as it goes on:
	 * `{ stage: "model", share, left }`, `{ stage: "start" }`, then `{ stage: "find" | "follow" | "cut", share, left }`
	 * and `{ stage: "keep" }`.
	 *
	 * Answers `{ look(), cut(), stop() }`. `look()` answers `{ picture, drawn }`, one picture of the clip with only what
	 * would stay. `cut()` makes the whole mask and answers `{ media, from, to }`, for `"mask"` of the message in `send`.
	 * Both fail with an `Uncut`. One thing at a time: a second one while the first is on is refused.
	 */
	begin(needs, { told = () => {} } = {}) {
		if (this.now) throw new Uncut("broken", "Something else is being cut out. Wait for it, or stop it.");
		const run = new Run(this, needs, told);
		this.now = run;
		return run;
	}
}

class Run {
	#asked = new Map();
	#next = 1;
	#ending = new AbortController();
	#loaded = null;

	constructor(cutouts, needs, told) {
		Object.assign(this, { cutouts, needs, told });
	}

	async look() {
		return this.#do("look");
	}

	cut() {
		return this.cutouts.during(this.#cut());
	}

	async #cut() {
		const got = await this.#do("cut");
		this.told({ stage: "keep" });
		const { needs, cutouts } = this;
		const ending = needs.kind === "image" ? "png" : "webm";
		const media = await cutouts.keep(got.file, { name: `${needs.media}-mask.${ending}`, seconds: got.to - got.from, width: got.width, height: got.height });
		this.#ending.signal.throwIfAborted();
		this.stop();
		return { media, ...(needs.kind !== "image" && { from: got.from, to: got.to }) };
	}

	/** Ends it, also when it is over. */
	stop = () => {
		if (this.#ending.signal.aborted) return;
		this.#ending.abort(new Uncut("stopped", "Stopped."));
		this.worker?.terminate();
		this.#fail(this.#ending.signal.reason);
		if (this.cutouts.now === this) this.cutouts.now = null;
	};

	async #do(what) {
		this.#ending.signal.throwIfAborted();
		try {
			await (this.#loaded ??= this.#load());
			const { cutouts, needs } = this;
			const { kind, what: thing, box, at, from, to, look } = needs;
			return await this.#ask(what, { address: new URL(cutouts.address(needs.media), globalThis.location?.href).href, wish: { kind, what: thing, box, at, from, to, look } });
		} catch (error) {
			if (!(error instanceof Uncut)) error = new Uncut("broken", error.message);
			// Where nothing was found another box can be drawn; everything else is over.
			if (error.code !== "nothing") this.stop();
			throw error;
		}
	}

	async #load() {
		const { cutouts, needs, told } = this;
		const { signal } = this.#ending;
		const isOwn = needs.what === "people";
		const why = isOwn ? null : await cutouts.can();
		if (why) throw new Uncut("card", why.english);
		const { lacks, bytes } = await cutouts.wanted(needs);
		let here = 0;
		for (const one of lacks) {
			await this.#model(one, (part) => (here + part * one.bytes) / bytes);
			here += one.bytes;
		}
		signal.throwIfAborted();
		told({ stage: "start" });
		this.worker = cutouts.start();
		this.worker.onmessage = ({ data }) => this.#answered(data);
		this.worker.onerror = (event) => this.#fail(new Uncut("broken", event?.message || "Cutting out stopped."));
		await this.#ask("load", { from: new URL(`${cutouts.models}/`, globalThis.location?.href).href, reader: cutouts.reader(), own: isOwn ? new URL(cutouts.own(needs.media), globalThis.location?.href).href : null, follow: needs.what === "box", device: cutouts.device }).catch((error) => {
			throw error instanceof Uncut && error.code !== "broken" ? error : new Uncut("model", isOwn ? error.message : `The cutout model does not run here: ${error.message}`);
		});
	}

	/** Has the server fetch a model, and waits for it. `share(part)` is how much of all is here then. */
	async #model({ id: name }, share) {
		const { cutouts, told } = this;
		const { signal } = this.#ending;
		for (let first = true; ; first = false) {
			let answer;
			try {
				answer = await cutouts.fetch(`${cutouts.models}/${name}`, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify(first ? { go: true } : {}) });
			} catch (error) {
				signal.throwIfAborted();
				throw new Uncut("away", `The editor's server does not answer: ${error.message}`);
			}
			const said = await answer.json().catch(() => ({}));
			if (answer.status === 200) return;
			if (answer.status !== 202) throw new Uncut({ full: "full", away: "away" }[said.kind] ?? "model", said.why ?? "The cutout model can't be fetched.");
			const { part = 0, left } = said.fetching ?? {};
			const [all, own] = [share(part), share(1) - share(part)];
			// As fast as this one comes, so do the others.
			told({ stage: "model", share: all, ...(left !== undefined && own > 0 && { left: Math.round((left * (1 - all)) / own) }) });
			await new Promise((done) => setTimeout(done, cutouts.pause));
			signal.throwIfAborted();
		}
	}

	#ask(what, fields) {
		return new Promise((done, fail) => {
			const id = this.#next++;
			this.#asked.set(id, { done, fail });
			this.worker.postMessage({ id, do: what, ...fields });
		});
	}

	#answered({ id, told, ok, got, why, code }) {
		if (told) return this.told(told);
		const asked = this.#asked.get(id);
		this.#asked.delete(id);
		if (ok) asked?.done(got);
		else asked?.fail(new Uncut(code || "broken", why));
	}

	#fail(error) {
		for (const { fail } of this.#asked.values()) fail(error);
		this.#asked.clear();
	}
}
