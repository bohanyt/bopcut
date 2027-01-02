// Hears what `text.hear` asks for: gets the model from the server, reads the sound in parts, has the worker
// listen, and gives the words to the project part by part. So what was heard before a stop is kept, and the
// next time goes on from there. README.md has the calls.
import { levels } from "./loudness.js";
import { RATE } from "./model.js";

/** So much sound is read at once, in seconds. */
const STRETCH = 600;
/** The steps of the loudness: for finding speech, and for the edges of words. */
const COARSE = 0.05;
const FINE = 0.01;
/** Where a stretch is cut for a service: at the quietest place of its last seconds, so that no word is. */
const LAST = 20;
/** Below this there is nothing to hear, in decibels. */
const SILENT = -60;
/** The language is taken from so many parts with speech. */
const VOTES = 3;

/** Why nothing more is heard: `code` is "stopped", "away", "full", "model", "service" or "broken". `indonesian` is `why` for a page in that language. */
export class Unheard extends Error {
	constructor(code, why, indonesian = why) {
		super(why);
		this.name = "Unheard";
		this.code = code;
		this.indonesian = indonesian;
	}
}

/** Why the server has no model for us: it says so in English, and `kind` is what a page in Indonesian can go by. */
function refused({ kind, why = "The speech model can't be fetched." }) {
	const room = /\d+ MB/.exec(why)?.[0];
	if (kind === "full") return new Unheard("full", why, `Ruang di disk tidak cukup untuk model ucapan${room ? `: perlu ${room}` : ""}.`);
	if (kind === "away") return new Unheard("away", why, "Model ucapan tidak bisa di-download. Cek internetnya, lalu coba lagi. Yang sudah ter-download tetap disimpan.");
	return new Unheard("model", why, "Model ucapan tidak bisa di-download. Coba lagi nanti.");
}

export class Speech {
	/**
	 * - `rules(name, fields)`: sends `text.NAME` to the module and answers its values.
	 * - `sound(file, from, until, signal)`: that sound as a Float32Array (sound.js).
	 * - `keep(file, words, heard)`: `media.words` with `"heard"`.
	 * - `start()`: a new worker. `models`: the address of the models.
	 * - `service()`: who hears in place of a model here, `{ name, hear(sound, { language, names, signal }) }`, or null. `hear`
	 *   answers `segments` as `text.heard` takes them, in seconds of that sound, or fails with the reason.
	 * - `memory`: a storage as `localStorage`, for how fast this computer was the last time.
	 */
	constructor({ rules, sound, keep, start = () => new Worker(new URL("./worker.js", import.meta.url), { type: "module" }), models = "/models/speech", fetch = globalThis.fetch.bind(globalThis), pause = 500, memory = null, service = async () => null, during = (work) => work }) {
		Object.assign(this, { rules, sound, keep, start, models, fetch, pause, memory, service, during });
	}

	/** What is heard now, or null. */
	now = null;

	/** The models the server has: `[{ id, bytes, here, ready, offered, site }]`. */
	async known() {
		const gone = () => new Unheard("away", "The editor's server does not answer.", "bopcut tidak menjawab. Masih jalan?");
		const answer = await this.fetch(this.models).catch(() => {
			throw gone();
		});
		const said = await answer.json().catch(() => ({}));
		if (!answer.ok) throw said.why ? refused(said) : gone();
		return said.models;
	}

	/** About how many seconds it takes to hear `hear` with `model`, or null before the first time on this computer. */
	about(hear, model = "small") {
		const speed = Number(this.#remembered(model));
		return speed > 0 ? Math.round(lengthOf(hear) / speed) : null;
	}

	#remembered(model) {
		try {
			return this.memory?.getItem(`speech.speed.${model}`);
		} catch {
			return null;
		}
	}

	/** Keeps how many seconds of sound it heard in one second. */
	remember(model, speed) {
		try {
			this.memory?.setItem(`speech.speed.${model}`, String(Math.round(speed * 100) / 100));
		} catch {
			// No room, or not allowed: it is measured again the next time.
		}
	}

	/**
	 * Hears `hear`, the list of `text.hear`. `told(state)` is called as it goes on:
	 * `{ stage: "model", part, bytes, of, left }`, `{ stage: "start" }`, then
	 * `{ stage: "listen", file, name, done, of, left }`, all in seconds or bytes, and
	 * `{ stage: "words", file, name, words }` with the words of each part once they are kept.
	 *
	 * `names` are names and special words that may be said, in one text. `model` is one of the server, or "service".
	 *
	 * Answers `{ done, stop }`. `done` is `{ heard, words, failed: [{ media, name, why }] }`, and fails with
	 * `Unheard`. One thing at a time: a second call while the first one runs is refused. After one that runs in the
	 * background (`isQuiet`), which nobody sees, it waits.
	 */
	listen({ hear, language = "", names = "", model = "small", told = () => {}, isQuiet = false }) {
		const before = this.now;
		if (before && !before.isQuiet) throw new Unheard("broken", "The editor is listening already.", "Editor sedang mendengarkan.");
		const ending = new AbortController();
		const run = new Run(this, { hear, language, names, model, told, signal: ending.signal });
		const stop = () => ending.abort(new Unheard("stopped", "Stopped."));
		const all = async () => {
			const { signal } = ending;
			const stopped = new Promise((_, fail) => signal.addEventListener("abort", () => fail(signal.reason), { once: true }));
			await Promise.race([before?.done.catch(() => {}), stopped]);
			return run.all();
		};
		const done = this.during(
			all().finally(() => {
				run.close();
				now.isOver = true;
				// Stopped while it waited: the one before still runs.
				if (this.now === now) this.now = before && !before.isOver ? before : null;
			}),
		);
		const now = { done, stop, isQuiet, isOver: false };
		this.now = now;
		return now;
	}
}

class Run {
	#asked = new Map();
	#next = 1;

	constructor(speech, asked) {
		Object.assign(this, asked);
		this.speech = speech;
		this.done = 0;
		this.of = lengthOf(asked.hear);
	}

	async all() {
		const { signal } = this;
		if (this.model === "service") {
			this.service = await this.speech.service();
			if (!this.service) throw new Unheard("service", "There is no key for a service any more.", "Kunci layanannya sudah tidak ada.");
			this.told({ stage: "start" });
		} else await this.#engine(signal);
		this.began = performance.now();
		const got = { heard: 0, words: 0, failed: [] };
		for (const row of this.hear) {
			const before = this.done;
			this.file = row;
			try {
				got.words += await (this.service ? this.#sent(row) : this.#file(row));
				got.heard += row.until - row.from;
			} catch (error) {
				signal.throwIfAborted();
				if (error instanceof Unheard) throw error;
				got.failed.push({ media: row.media, name: row.name ?? row.media, why: error.message });
			}
			this.done = before + row.until - row.from;
			this.#tell();
		}
		const speed = this.#speed();
		if (speed) this.speech.remember(this.model, speed);
		return got;
	}

	/** The model in its worker, ready to listen. */
	async #engine(signal) {
		await this.#model();
		this.told({ stage: "start" });
		this.worker = this.speech.start();
		this.worker.onmessage = ({ data }) => this.#answered(data);
		this.worker.onerror = (event) => this.#fail(new Unheard("broken", event?.message || "The speech model stopped.", "Model ucapan berhenti."));
		signal.addEventListener("abort", () => this.#fail(signal.reason), { once: true });
		signal.throwIfAborted();
		await this.#ask("load", { from: new URL(`${this.speech.models}/`, globalThis.location?.href ?? "http://localhost/").href, name: this.model }).catch((error) => {
			throw error instanceof Unheard ? error : new Unheard("model", `The speech model does not run here: ${error.message}`, `Model ucapan tidak jalan di sini: ${error.message}`);
		});
	}

	close() {
		this.worker?.terminate();
		this.#fail(new Unheard("stopped", "Stopped."));
	}

	/** Has the server fetch the model, and waits for it. */
	async #model() {
		const { signal, speech, model } = this;
		for (let first = true; ; first = false) {
			let answer;
			try {
				answer = await speech.fetch(`${speech.models}/${encodeURIComponent(model)}`, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify(first ? { go: true } : {}) });
			} catch (error) {
				signal.throwIfAborted();
				throw new Unheard("away", `The editor's server does not answer: ${error.message}`, "bopcut tidak menjawab. Masih jalan?");
			}
			const said = await answer.json().catch(() => ({}));
			if (answer.status === 200) return;
			if (answer.status !== 202) throw refused(said);
			this.told({ stage: "model", ...said.fetching });
			await this.#wait(speech.pause);
		}
	}

	#wait(time) {
		const { signal } = this;
		return new Promise((done, fail) => {
			const end = () => {
				clearTimeout(clock);
				fail(signal.reason);
			};
			const clock = setTimeout(() => {
				signal.removeEventListener("abort", end);
				done();
			}, time);
			if (signal.aborted) end();
			else signal.addEventListener("abort", end, { once: true });
		});
	}

	/** Asks the worker. The sound is copied, so that the page keeps its own. */
	#ask(what, fields) {
		return new Promise((done, fail) => {
			const id = this.#next++;
			this.#asked.set(id, { done, fail });
			this.worker.postMessage({ id, do: what, ...fields });
		});
	}

	#answered({ id, ok, got, why }) {
		const asked = this.#asked.get(id);
		this.#asked.delete(id);
		if (ok) asked?.done(got);
		else asked?.fail(Error(why));
	}

	#fail(error) {
		for (const { fail } of this.#asked.values()) fail(error);
		this.#asked.clear();
	}

	/** Seconds of sound in one second, once enough was heard to say it. */
	#speed(done = this.done) {
		const took = (performance.now() - this.began) / 1000;
		return this.wrote && done > 5 && took > 1 ? done / took : 0;
	}

	#tell(more = 0) {
		const done = Math.min(this.of, this.done + more);
		const speed = this.#speed(done);
		this.told({ stage: "listen", file: this.file.media, name: this.file.name ?? this.file.media, done, of: this.of, ...(speed > 0 && { left: Math.round((this.of - done) / speed) }) });
	}

	/** One entry of `hear`, heard by a service: a long stretch at a time. Answers how many words there were. */
	async #sent({ media, from, until }) {
		const { speech, signal, service, language, names } = this;
		let count = 0;
		for (let at = from; at < until - 0.01; ) {
			this.#tell(at - from);
			const end = Math.min(until, at + STRETCH);
			const sound = await speech.sound(media, at, end, signal);
			const real = Math.min(end, at + sound.length / RATE);
			// The file is shorter than somebody said.
			if (real - at < 0.05) {
				await speech.keep(media, [], [[at, until]]);
				break;
			}
			const loud = levels(sound, RATE, COARSE);
			const cutAt = real === end && end < until ? at + quietest(loud) * COARSE : real;
			const next = real < end ? until : cutAt;
			if (Math.max(...loud) < SILENT) await speech.keep(media, [], [[at, next]]);
			else {
				const own = cut(sound, at, at, cutAt);
				const segments = await service.hear(own, { language, names, signal }).catch((error) => {
					signal.throwIfAborted();
					throw error instanceof Unheard ? error : new Unheard("service", error.english ?? error.message, error.message);
				});
				const clean = await speech.rules("heard", {
					from: at, until: next, hear: [at, cutAt], step: FINE, levels: levels(own, RATE, FINE),
					segments: segments.map(({ words, ...more }) => ({ ...more, words: words.map(([text, a, b]) => [text, round(at + a), round(at + b)]) })),
				});
				signal.throwIfAborted();
				await speech.keep(media, clean.words, clean.heard);
				count += clean.words.length;
				this.wrote = true;
				if (clean.words.length) this.told({ stage: "words", file: media, name: this.file.name ?? media, words: clean.words });
			}
			at = next;
		}
		return count;
	}

	/** One entry of `hear`. Answers how many words there were. */
	async #file({ media, from, until }) {
		const { speech, signal } = this;
		const file = { language: this.language, votes: 0, chances: new Map(), spent: 0, words: 0 };
		for (let at = from; at < until - 0.01; ) {
			this.#tell(at - from);
			const end = Math.min(until, at + STRETCH);
			const sound = await speech.sound(media, at, end, signal);
			const real = Math.min(end, at + sound.length / RATE);
			// The file is shorter than somebody said.
			if (real - at < 0.05) {
				await speech.keep(media, [], [[at, until]]);
				break;
			}
			let parts = await this.#parts(file, sound, at, real, until - from);
			// A sentence at the end of this stretch goes on in the next one.
			const goesOn = real === end && end < until && parts.length > 1 && parts.at(-1).until > real - 1;
			const next = goesOn ? parts.at(-1).from : real < end ? until : end;
			if (goesOn) parts = parts.slice(0, -1);
			await this.#language(file, sound, at, parts);
			let quiet = at;
			for (const part of parts) {
				if (part.from > quiet) await speech.keep(media, [], [[quiet, part.from]]);
				await this.#write(file, media, sound, at, part);
				quiet = part.until;
				this.#tell(quiet - from);
			}
			if (next > quiet) await speech.keep(media, [], [[quiet, next]]);
			at = next;
		}
		return file.words;
	}

	/** The parts of a stretch in which somebody speaks, by the rules of `text.speech`. */
	async #parts(file, sound, from, until, length) {
		const loud = levels(sound, RATE, COARSE);
		const doubts = [];
		for (;;) {
			this.signal.throwIfAborted();
			const { ask, write } = await this.speech.rules("speech", { from, until, step: COARSE, levels: loud, length, spent: file.spent, doubts, ...(file.never && { asks: false }) });
			if (!ask) return write ?? [];
			for (const [a, b] of ask) {
				const began = performance.now();
				const { nobody } = await this.#ask("doubt", { sound: cut(sound, from, a, b) });
				file.spent += (performance.now() - began) / 1000;
				// This model never says it.
				if (nobody === null) {
					file.never = true;
					break;
				}
				doubts.push([a, b, Number.isFinite(nobody) ? nobody : null]);
			}
		}
	}

	/** Finds the language from the first parts in which somebody speaks, unless a person said it. */
	async #language(file, sound, from, parts) {
		if (file.language || !parts.length) return;
		for (const { hear: [a, b] } of parts) {
			if (file.votes >= VOTES) break;
			const { languages } = await this.#ask("doubt", { sound: cut(sound, from, a, b) });
			for (const [code, chance] of languages) file.chances.set(code, (file.chances.get(code) ?? 0) + chance * (b - a));
			file.votes += 1;
		}
		const [best] = [...file.chances].sort((a, b) => b[1] - a[1]);
		file.found = best?.[0] ?? "en";
		if (file.votes >= VOTES) file.language = file.found;
	}

	async #write(file, media, sound, from, { from: start, until, hear: [a, b] }) {
		const own = cut(sound, from, a, b);
		const { words, sure } = await this.#ask("write", { sound: own, language: file.language || file.found, names: this.names });
		// It is asked only in doubt: the answer costs as much as the words.
		const nobody = sure < -1 && !file.never ? (await this.#ask("doubt", { sound: own })).nobody : 0;
		const clean = await this.speech.rules("heard", {
			from: start, until, hear: [a, b], step: FINE, levels: levels(own, RATE, FINE),
			segments: [{ nobody: nobody ?? 0, sure, words: words.map(([text, s, e, chance]) => [text, round(a + s), round(a + e), ...(Number.isFinite(chance) ? [Math.round(chance * 100) / 100] : [])]) }],
		});
		this.signal.throwIfAborted();
		await this.speech.keep(media, clean.words, clean.heard);
		file.words += clean.words.length;
		this.wrote = true;
		if (clean.words.length) this.told({ stage: "words", file: media, name: this.file.name ?? media, words: clean.words });
	}
}

const lengthOf = (hear) => hear.reduce((sum, { from, until }) => sum + until - from, 0);
/** Which of these steps is the middle of the quietest third of a second near the end. */
function quietest(loud) {
	const wide = Math.round(0.3 / COARSE);
	const over = (i) => Math.max(...loud.slice(i, i + wide));
	let best = loud.length - wide;
	for (let i = best - 1; i >= Math.max(0, loud.length - LAST / COARSE); i--) if (over(i) < over(best)) best = i;
	return Math.max(1, best + wide / 2);
}
const round = (x) => Math.round(x * 1000) / 1000;
const cut = (sound, from, a, b) => sound.slice(Math.round((a - from) * RATE), Math.round((b - from) * RATE));
