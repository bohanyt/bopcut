// The models an engine in the page runs: fetched once, for every browser of this computer, and kept
// beside the projects. The page never names an address: what there is to fetch, how long it is and
// its SHA-256 stand in `SPEECH` and `CUTOUT` below.
//
// On the disk a file is <root>/.models/KIND/<sha256>/NAME, KIND "speech" or "cutout", without the folder it has at the site.
// While it comes in it is NAME.part, with NAME.tag beside it, by which the site knows whether it still
// has the same file. A download that breaks off goes on where it stopped, also after the server was
// started again, and a file gets its name only when its sum is right.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { renameSoon } from "./disk.js";
import { linkOf, publicLookup } from "./public.js";
import { Refusal } from "./refusal.js";

/**
 * The speech models: `{ NAME: { from, files: [{ name, bytes, sha256 }] } }`, `from` the address their
 * files are under, `name` with its folder there. Without `from` a model has no place yet it can be fetched from.
 * The address names one commit of the page, never a branch, so that what is there can't become something else.
 * Who made them and under which licence: NOTICES.md. Another model takes the place of one by its line here.
 */
export const SPEECH = {
	small: {
		from: "https://huggingface.co/onnx-community/whisper-small_timestamped/resolve/65caa70f294b46e1c33ff820aae6b16d048ab818/",
		files: [
			{ name: "config.json", bytes: 2227, sha256: "457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18" },
			{ name: "generation_config.json", bytes: 3893, sha256: "f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0" },
			{ name: "preprocessor_config.json", bytes: 339, sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d" },
			{ name: "tokenizer.json", bytes: 2480466, sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566" },
			{ name: "tokenizer_config.json", bytes: 282683, sha256: "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce" },
			{ name: "onnx/encoder_model_quantized.onnx", bytes: 92240498, sha256: "9f5635b596e6084045c7426ca6f6f99db8ce606ea895397c3b4a3c0aa3f9b070" },
			{ name: "onnx/decoder_model_merged_quantized.onnx", bytes: 156795750, sha256: "c831996a6d5a535cf17447b0d7ecc36da6b72696e6fb906852ba6136b9199abb" },
		],
	},
	base: {
		from: "https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/608c49e61301901684bc36cac8f74b95ff6b5a8e/",
		files: [
			{ name: "config.json", bytes: 2243, sha256: "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b" },
			{ name: "generation_config.json", bytes: 3832, sha256: "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0" },
			{ name: "preprocessor_config.json", bytes: 339, sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d" },
			{ name: "tokenizer.json", bytes: 2480466, sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566" },
			{ name: "tokenizer_config.json", bytes: 282682, sha256: "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573" },
			{ name: "onnx/encoder_model_quantized.onnx", bytes: 23159167, sha256: "2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f" },
			{ name: "onnx/decoder_model_merged_quantized.onnx", bytes: 53712708, sha256: "cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db" },
		],
	},
};

/**
 * The models of the cutouts: `characters` knows where a drawn character is in a picture, `follow` goes after one thing
 * that was picked with a box. The same form as above. `library` runs both on the graphics card: 27 MB that nobody has to
 * fetch with the editor, and code of the page like that in `web/`, so its sums count as much as ours.
 */
export const CUTOUT = {
	library: {
		from: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/",
		files: [
			{ name: "ort.webgpu.min.mjs", bytes: 66543, sha256: "5dd65363be87d182ce0617665489cab4b78359cea9f04d813b2a423c9be651a1" },
			{ name: "ort-wasm-simd-threaded.asyncify.mjs", bytes: 53057, sha256: "0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611" },
			{ name: "ort-wasm-simd-threaded.asyncify.wasm", bytes: 26861777, sha256: "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082" },
		],
	},
	characters: {
		from: "https://huggingface.co/skytnt/anime-seg/resolve/493cb60893f47441b26ec4fb9a306bce9e342982/",
		files: [{ name: "isnetis.onnx", bytes: 176069933, sha256: "f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99" }],
	},
	follow: {
		from: "https://huggingface.co/jax-image-tools/edgetam-video-onnx/resolve/8ca3d3e4169938e65b552cdf14542fde25e8badb/",
		files: [
			{ name: "vision_encoder.onnx", bytes: 19826101, sha256: "57fe1a2b3d500813fe4987c4209b856920f187ab0b7723d81586b607ea2cffc1" },
			{ name: "mask_decoder.onnx", bytes: 17800677, sha256: "ee24ee1cae6ecc71889912c1893e08b09f645bb63875108ccd180f7218a3647d" },
			{ name: "memory_attention.onnx", bytes: 20914958, sha256: "6477d775639905945949508c08a2c652d01e5933c0eb00a02225ae5f6aa1602c" },
			{ name: "memory_encoder.onnx", bytes: 6692568, sha256: "035b30f8fb1f7c99211ada6eb9d72f0819de819ef94310b14e8147dc97f120ec" },
		],
	},
};

/** What a kind of model is called in a sentence. */
const CALLED = { speech: "speech model", cutout: "cutout model" };

/** So much stays free on the disk. */
const SPARE = 500e6;
/** A connection on which nothing comes for so long is broken. */
const SILENCE = 30_000;
/** After so many breaks without a byte in between it gives up. The next `fetch` goes on from there. */
const TRIES = 5;

const sizeOf = async (path) => (await stat(path).catch(() => null))?.size ?? 0;

export class Models {
	#running = new Map();

	/** `kind` is "speech" or "cutout". `lookup` and `anywhere` are for the checks: an address of this computer is refused otherwise. */
	constructor({ root, kind = "speech", models = kind === "cutout" ? CUTOUT : SPEECH, lookup, anywhere = false, pause = 1000, room = statfs }) {
		this.folder = join(root, ".models", kind);
		this.called = CALLED[kind];
		this.models = models;
		this.net = { lookup, anywhere };
		this.pause = pause;
		this.room = room;
	}

	#model(id) {
		const model = Object.hasOwn(this.models, id) ? this.models[id] : null;
		if (!model) throw new Refusal("gone", `There is no ${this.called} "${id}". There are ${Object.keys(this.models).join(" and ")}.`);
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

	/** What is known of a model: how large it is, how much of it is here, the site it comes from, and what runs. */
	async state(id) {
		const { files, from } = this.#model(id);
		const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
		const running = this.#running.get(id);
		let here = 0;
		for (const file of files) here += (await sizeOf(this.#path(file))) || (await sizeOf(`${this.#path(file)}.part`));
		const ready = files.length > 0 && (await Promise.all(files.map(({ name }) => this.file(id, name)))).every(Boolean);
		return { id, bytes, here, ready, offered: Boolean(from), site: from ? new URL(from).hostname : "", files: files.map(({ name }) => name), ...(running && { fetching: running.progress() }) };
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
		if (!model.from) throw new Refusal("call", `This ${this.called} can't be fetched yet.`);
		const lacks = now.bytes - now.here;
		const { bavail, bsize } = await this.room(this.folder.replace(/[\\/]\.models.*$/, ""));
		if (bavail * bsize < lacks + SPARE) throw new Refusal("full", `There is too little room on the disk: the ${this.called} needs ${Math.ceil((lacks + SPARE) / 1e6)} MB.`);
		if (!this.#running.has(id)) this.#begin(id, model, now);
		return this.state(id);
	}

	/** Waits until the download that runs has ended. Fails as it does, also when it had ended before. */
	async whole(id) {
		await this.#running.get(id)?.done;
		const why = this.failures.get(id);
		if (why) throw why;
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
			} catch (error) {
				this.failures.set(id, ending.signal.aborted ? null : error);
				throw error;
			} finally {
				this.#running.delete(id);
			}
		})();
		// Whoever waits hears of it; nobody has to.
		running.done.catch(() => {});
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
						await renameSoon(part, path);
						await rm(`${path}.tag`, { force: true });
						return;
					}
					// Every byte came and one of them is wrong: nothing of it can be kept.
					count(-(await sizeOf(part)));
					await rm(part, { force: true });
					wrong += 1;
					if (wrong > 1) throw new Refusal("call", `${file.name} of the ${this.called} came damaged twice. Try again later.`);
					continue;
				}
				why = Error("the connection ended early");
			} catch (error) {
				if (signal.aborted) throw signal.reason;
				if (error instanceof Refusal || error.code === "ENOSPC") throw error.code === "ENOSPC" ? new Refusal("full", "The disk is full.") : error;
				why = error;
			}
			broken = (await sizeOf(part)) > before ? 0 : broken + 1;
			if (broken >= TRIES) throw new Refusal("away", `The ${this.called} can't be fetched: ${why.code === "ENOTFOUND" || why.code === "EAI_AGAIN" ? "there is no internet" : why.message}. What came is kept.`);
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
			if (status >= 400 && status < 500 && ![408, 416, 425, 429].includes(status)) throw new Refusal("gone", `The ${this.called} is not where it was: ${url.hostname} answered ${status}.`);
			throw Error(`${url.hostname} answered ${status}`);
		}
		throw new Refusal("call", `The address of the ${this.called} leads nowhere.`);
	}
}

/** The SHA-256 of a file, read in parts. */
async function sumOf(path, signal) {
	const sum = createHash("sha256");
	for await (const bytes of createReadStream(path, { signal, highWaterMark: 1 << 20 })) sum.update(bytes);
	return sum.digest("hex");
}
