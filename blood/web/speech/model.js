// The speech model itself: how sure it is that nobody speaks, and the words it hears with their times.
// Up to thirty seconds of sound at a time, 16 000 samples a second, one channel. It runs in the worker
// (worker.js). What follows from its answers is decided by the package `text`, not here.

/** Samples a second. */
export const RATE = 16_000;
/** The longest sound it hears at once, in seconds. */
export const LONGEST = 30;
/** The words come this late, measured on 400 sentences in two languages with both models (check/speech), in seconds. */
const LATE = 0.12;
/** A model that writes more than this is stuck. */
const MOST_TOKENS = 440;

/** The share each of `scores` has of all of them, at the places `ids`. */
export function shares(scores, ids) {
	let top = Number.NEGATIVE_INFINITY;
	for (const score of scores) if (score > top) top = score;
	let sum = 0;
	for (const score of scores) sum += Math.exp(score - top);
	return ids.map((id) => Math.exp(scores[id] - top) / sum);
}

export class Model {
	#lib;
	#speaks;

	/** `lib` is the library, `speaks` its pipeline for speech with the model in it. */
	constructor(lib, speaks) {
		this.#lib = lib;
		this.#speaks = speaks;
	}

	/** Loads the model `name` from the address `from`, the editor's own server, and from nowhere else. */
	static async load(lib, { from, name, device = "wasm", dtype = "q8" }) {
		// For the library that server is where models are. What it calls local it does not look for at an address.
		Object.assign(lib.env, { allowLocalModels: false, allowRemoteModels: true, remoteHost: from, remotePathTemplate: "{model}/" });
		// The server keeps the one copy.
		lib.env.useBrowserCache = false;
		lib.env.useWasmCache = false;
		return new Model(lib, await lib.pipeline("automatic-speech-recognition", name, { device, dtype }));
	}

	/**
	 * What the model thinks at the very first step: `nobody`, from 0 to 1, how sure it is that nobody
	 * speaks (null when this model never says so), and `languages`, the five most likely as `[["id", 0.9]]`.
	 */
	async doubt(sound) {
		const { model, processor } = this.#speaks;
		const { decoder_start_token_id: start, no_timestamps_token_id: noTimes, lang_to_id: languages = {} } = model.generation_config;
		const { input_features } = await processor(sound);
		const { logits } = await model({ input_features, decoder_input_ids: new this.#lib.Tensor("int64", BigInt64Array.of(BigInt(start)), [1, 1]) });
		const codes = Object.keys(languages);
		// The models from version 3 on keep the token and never use it.
		const says = noTimes === 50_363;
		const [nobody, ...rest] = shares(logits.data, [noTimes - 1, ...codes.map((code) => languages[code])]);
		const all = codes.map((code, i) => [code.replace(/^<\||\|>$/g, ""), rest[i]]).sort((a, b) => b[1] - a[1]);
		return { nobody: says ? nobody : null, languages: all.slice(0, 5) };
	}

	/** The words of `sound` in `language`: `{ words: [[text, start, end]], sure }`, `sure` the mean log of the chances of what it wrote. */
	async write(sound, language) {
		const { LogitsProcessor, LogitsProcessorList } = this.#lib;
		let sum = 0;
		let count = 0;
		let last = null;
		// Asked before each token, it learns then which one was taken the last time.
		class Sure extends LogitsProcessor {
			_call(ids, logits) {
				const taken = Number(ids[0].at(-1));
				if (last) {
					sum += Math.log(Math.max(shares(last, [taken])[0], 1e-10));
					count += 1;
				}
				last = Float32Array.from(logits.data);
				return logits;
			}
		}
		const watch = new LogitsProcessorList();
		watch.push(new Sure());
		const { chunks = [] } = await this.#speaks(sound, { language: language === "jv" ? "jw" : language, task: "transcribe", return_timestamps: "word", logits_processor: watch, max_new_tokens: MOST_TOKENS });
		const long = sound.length / RATE;
		const words = chunks
			.map(({ text, timestamp: [start, end] }) => {
				const from = Math.max(0, (start ?? 0) - LATE);
				return [text.trim(), from, Math.max(from + 0.02, Math.min(end ?? long, long) - LATE)];
			})
			.filter(([text, start]) => text && start < long);
		return { words, sure: count ? sum / count : 0 };
	}

	async close() {
		await this.#speaks.dispose();
	}
}
