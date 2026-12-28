// The models an engine in the page runs: fetched once, for every browser of this computer, and kept
// beside the projects. The page never names an address: what there is to fetch, how long it is and
// its SHA-256 stand in `SPEECH` below.
//
// On the disk a file is <root>/.models/speech/<sha256>/NAME, without the folder it has at the site.
// While it comes in it is NAME.part, with NAME.tag beside it, by which the site knows whether it still
// has the same file. A download that breaks off goes on where it stopped, also after the server was
// started again, and a file gets its name only when its sum is right.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { linkOf, publicLookup } from "./public.js";
import { Refusal } from "./refusal.js";

/**
 * The speech models: `{ NAME: { from, files: [{ name, bytes, sha256 }] } }`, `from` the address their
 * files are under, `name` with its folder there. Without `from` a model has no place yet it can be fetched from.
 */
export const SPEECH = {
	small: { from: null, files: [] },
	base: { from: null, files: [] },
};

/** So much stays free on the disk. */
const SPARE = 500e6;
/** A connection on which nothing comes for so long is broken. */
const SILENCE = 30_000;
/** After so many breaks without a byte in between it gives up. The next `fetch` goes on from there. */
const TRIES = 5;

const sizeOf = async (path) => (await stat(path).catch(() => null))?.size ?? 0;

export class Models {
	#running = new Map();

	/** `lookup` and `anywhere` are for the checks: an address of this computer is refused otherwise. */
	constructor({ root, models = SPEECH, lookup, anywhere = false, pause = 1000, room = statfs }) {
		this.folder = join(root, ".models", "speech");
		this.models = models;
		this.net = { lookup, anywhere };
		this.pause = pause;
		this.room = room;
	}

	#model(id) {
		const model = Object.hasOwn(this.models, id) ? this.models[id] : null;
		if (!model) throw new Refusal("gone", `There is no speech model "${id}". There are ${Object.keys(this.models).join(" and ")}.`);
		return model;
	}

	#path(file) {
		return join(this.folder, file.sha256, basename(file.name));
	}

	/** The file `name` of a model as `{ path, bytes, sha256 }`, or null while it isn't here. */
	async file(id, name) {
		const file = this.#model(id).files.find((one) => one.name === name);
		if (!file) return null;
		const path = this.#path(file);
		return (await sizeOf(path)) === file.bytes ? { path, bytes: file.bytes, sha256: file.sha256 } : null;
	}

	/** What is known of a model: how large it is, how much of it is here, and what runs. */
	async state(id) {
		const { files, from } = this.#model(id);
		const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
		const running = this.#running.get(id);
		let here = 0;
		for (const file of files) here += (await sizeOf(this.#path(file))) || (await sizeOf(`${this.#path(file)}.part`));
		const ready = files.length > 0 && (await Promise.all(files.map(({ name }) => this.file(id, name)))).every(Boolean);
		return { id, bytes, here, ready, offered: Boolean(from), files: files.map(({ name }) => name), ...(running && { fetching: running.progress() }) };
	}

	/**
	 * Begins to fetch a model, or goes on with it. Whoever asks for one that is coming in already gets
	 * the same download. Answers its state at once; `whole(id)` waits for the end.
	 */
	async fetch(id) {
		const model = this.#model(id);
		const now = await this.state(id);
		// Between the look above and here another caller may have begun.
		if (now.ready || this.#running.has(id)) return this.state(id);
		if (!model.from) throw new Refusal("call", "This speech model can't be fetched yet.");
		const lacks = now.bytes - now.here;
		const { bavail, bsize } = await this.room(this.folder.replace(/[\\/]\.models.*$/, ""));
		if (bavail * bsize < lacks + SPARE) throw new Refusal("full", `There is too little room on the disk: the speech model needs ${Math.ceil((lacks + SPARE) / 1e6)} MB.`);
		if (!this.#running.has(id)) this.#begin(id, model, now);
		return this.state(id);
	}

	/** Waits until the download that runs has ended. Fails as it does. */
	async whole(id) {
		await this.#running.get(id)?.done;
	}

	/** Ends a download. What came stays for the next time. */
	async stop(id) {
		const running = this.#running.get(id);
		running?.ending.abort();
		await running?.done.catch(() => {});
	}

	async close() {
		await Promise.all([...this.#running.keys()].map((id) => this.stop(id)));
	}

	#begin(id, model, { bytes, here }) {
		const ending = new AbortController();
		const began = Date.now();
		let came = 0;
		let held = here;
		const count = (more) => {
			held += more;
			if (more > 0) came += more;
		};
		const running = {
			ending,
			progress: () => {
				const rate = came / Math.max(1, Date.now() - began);
				return { part: bytes ? Math.min(1, held / bytes) : 0, bytes: held, of: bytes, ...(came > 1e6 && { left: Math.round((bytes - held) / rate / 1000) }) };
			},
		};
		running.done = (async () => {
			try {
				for (const file of model.files) if (!(await this.file(id, file.name))) await this.#bring(new URL(file.name, model.from), file, ending.signal, count);
			} finally {
				this.#running.delete(id);
			}
		})();
		// Whoever waits hears of it; nobody has to.
		running.done.catch((error) => {
			this.failures.set(id, ending.signal.aborted ? null : error);
		});
		this.failures.delete(id);
		this.#running.set(id, running);
	}

	/** Why the last download of a model ended without it, until the next one begins. */
	failures = new Map();

	/** Fetches one file, as often as it takes. */
	async #bring(from, file, signal, count) {
		const path = this.#path(file);
		const part = `${path}.part`;
		await mkdir(join(this.folder, file.sha256), { recursive: true });
		let broken = 0;
		let wrong = 0;
		for (;;) {
			const before = await sizeOf(part);
			let why = null;
			try {
				if (before < file.bytes) await this.#more(from, file, part, signal, count);
				if ((await sizeOf(part)) >= file.bytes) {
					if ((await sumOf(part, signal)) === file.sha256) {
						await rename(part, path);
						await rm(`${path}.tag`, { force: true });
						return;
					}
					// Every byte came and one of them is wrong: nothing of it can be kept.
					count(-(await sizeOf(part)));
					await rm(part, { force: true });
					wrong += 1;
					if (wrong > 1) throw new Refusal("call", `${file.name} of the speech model came damaged twice. Try again later.`);
					continue;
				}
				why = Error("the connection ended early");
			} catch (error) {
				if (signal.aborted) throw signal.reason;
				if (error instanceof Refusal || error.code === "ENOSPC") throw error.code === "ENOSPC" ? new Refusal("full", "The disk is full.") : error;
				why = error;
			}
			broken = (await sizeOf(part)) > before ? 0 : broken + 1;
			if (broken >= TRIES) throw new Refusal("away", `The speech model can't be fetched: ${why.code === "ENOTFOUND" || why.code === "EAI_AGAIN" ? "there is no internet" : why.message}. What came is kept.`);
			await wait(this.pause * 2 ** broken, undefined, { signal });
		}
	}

	/** Adds to `part` what the site sends of the rest of the file. */
	async #more(from, file, part, signal, count) {
		const tagged = part.replace(/\.part$/, ".tag");
		const tag = await readFile(tagged, "utf8").catch(() => "");
		const have = tag ? await sizeOf(part) : 0;
		const answer = await this.#ask(from, signal, have ? { range: `bytes=${have}-`, "if-range": tag } : {});
		const goesOn = answer.statusCode === 206 && have > 0 && answer.headers["content-range"]?.startsWith(`bytes ${have}-`);
		if (answer.statusCode === 206 && !goesOn) {
			answer.destroy();
			await rm(tagged, { force: true });
			throw Error("the site sent another part");
		}
		const was = await sizeOf(part);
		if (!goesOn && was) count(-was);
		const out = await open(part, goesOn ? "a" : "w");
		let size = goesOn ? have : 0;
		try {
			// Without a strong tag nobody can say that the rest belongs to what is here.
			const next = answer.headers.etag ?? "";
			if (!goesOn) await writeFile(tagged, next.startsWith('"') ? next : "");
			for await (const bytes of answer) {
				size += bytes.length;
				if (size > file.bytes) throw new Refusal("call", `The site has another ${file.name} than this editor knows.`);
				await out.write(bytes);
				count(bytes.length);
			}
			await out.sync();
		} catch (error) {
			if (error instanceof Refusal) {
				count(-(await sizeOf(part)));
				await out.truncate(0);
			}
			throw error;
		} finally {
			answer.destroy();
			await out.close();
		}
	}

	/** The site's answer, after it was followed to where the file is. Every address is looked at. */
	async #ask(from, signal, headers) {
		const { lookup, anywhere } = this.net;
		let url = linkOf(from.href, anywhere);
		for (let turn = 0; turn < 6; turn += 1) {
			const answer = await new Promise((done, fail) => {
				const asked = (url.protocol === "https:" ? https : http).get(url, { signal, timeout: SILENCE, headers: { "user-agent": "bopcut", ...headers }, ...(!anywhere && { lookup: publicLookup(lookup) }) }, done);
				asked.on("error", fail);
				asked.on("timeout", () => asked.destroy(Error("the site stopped sending")));
			});
			const { statusCode: status } = answer;
			if (status >= 300 && status < 400 && answer.headers.location) {
				answer.destroy();
				url = linkOf(new URL(answer.headers.location, url).href, anywhere);
				continue;
			}
			if (status === 200 || status === 206) return answer;
			answer.destroy();
			// What will be the same the next time is told at once.
			if (status >= 400 && status < 500 && ![408, 416, 425, 429].includes(status)) throw new Refusal("gone", `The speech model is not where it was: ${url.hostname} answered ${status}.`);
			throw Error(`${url.hostname} answered ${status}`);
		}
		throw new Refusal("call", "The address of the speech model leads nowhere.");
	}
}

/** The SHA-256 of a file, read in parts. */
async function sumOf(path, signal) {
	const sum = createHash("sha256");
	for await (const bytes of createReadStream(path, { signal, highWaterMark: 1 << 20 })) sum.update(bytes);
	return sum.digest("hex");
}
