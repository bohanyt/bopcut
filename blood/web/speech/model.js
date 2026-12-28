// The speech model itself: how sure it is that nobody speaks, and the words it hears with their times.
// Up to thirty seconds of sound at a time, 16 000 samples a second, one channel. It runs in the worker
// (worker.js). What follows from its answers is decided by the package `text`, not here.

/** Samples a second. */
export const RATE = 16_000;
/** The longest sound it hears at once, in seconds. */
export const LONGEST = 30;
/** The words come this late, measured on 400 sentences in two languages with both models (check/speech), in seconds. */
const LATE = 0.12;
/** The model has room for so many tokens, those it is given at the start among them. */
const MOST_TOKENS = 444;
/** So many of them are for names at most: about 60 words. The rest is for what is said. */
const MOST_NAMES = 200;

/** The share each of `scores` has of all of them, at the places `ids`. */
export function shares(scores, ids) {
	let top = Number.NEGATIVE_INFINITY;
	for (const score of scores) if (score > top) top = score;
	let sum = 0;
	for (const score of scores) sum += Math.exp(score - top);
	return ids.map((id) => Math.exp(scores[id] - top) / sum);
}

/**
 * The chance of each word: that of its least likely token. `letters` is `[[token, chance]]` in the order they were
 * written, `decode` makes the text of some tokens. A letter of several tokens belongs to the word it ends in.
 */
export function chancesOf(words, letters, decode) {
	const bare = (text) => text.replace(/\s+/g, "").length;
	const ends = [];
	for (const word of words) ends.push((ends.at(-1) ?? 0) + bare(word));
	const out = words.map(() => 1);
	const tokens = [];
	let at = 0;
	let written = 0;
	for (const [token, chance] of letters) {
		while (at < ends.length - 1 && ends[at] <= written) at += 1;
		if (at < out.length) out[at] = Math.min(out[at], chance);
		tokens.push(token);
		written = bare(decode(tokens));
	}
	return out;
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

	/**
	 * The words of `sound` in `language`: `{ words: [[text, start, end, chance]], sure }`. `chance`, from 0 to 1, is
	 * that of the least likely part of the word, `sure` the mean log of the chances of all it wrote. `names` is a
	 * text with names and words that may be said, so that they are written like that.
	 */
	async write(sound, language, names = "") {
		const { LogitsProcessor, LogitsProcessorList } = this.#lib;
		const { model, tokenizer } = this.#speaks;
		const taken = [];
		let last = null;
		// Asked before each token, it learns then which one was taken the last time.
		class Sure extends LogitsProcessor {
			_call(ids, logits) {
				const token = Number(ids[0].at(-1));
				if (last) taken.push([token, Math.max(shares(last, [token])[0], 1e-10)]);
				last = Float32Array.from(logits.data);
				return logits;
			}
		}
		const watch = new LogitsProcessorList();
		watch.push(new Sure());
		const { decoder_start_token_id: start, lang_to_id, task_to_id } = model.generation_config;
		const spoken = language === "jv" ? "jw" : language;
		const first = [start, lang_to_id[`<|${spoken}|>`], task_to_id.transcribe];
		if (names) {
			const own = tokenizer.encode(` ${names.trim()}`, { add_special_tokens: false }).slice(0, MOST_NAMES);
			first.unshift(...tokenizer.encode("<|startofprev|>", { add_special_tokens: false }), ...own);
		}
		const { chunks = [] } = await this.#speaks(sound, { language: spoken, task: "transcribe", return_timestamps: "word", logits_processor: watch, decoder_input_ids: first, max_new_tokens: MOST_TOKENS - first.length });
		const long = sound.length / RATE;
		// The marks for the time come after the letters, and are no words.
		const letters = taken.filter(([token]) => token < start - 1);
		const chances = chancesOf(chunks.map(({ text }) => text), letters, (tokens) => tokenizer.decode(tokens, { skip_special_tokens: true }));
		const words = chunks
			.map(({ text, timestamp: [from, to] }, i) => {
				const begins = Math.max(0, (from ?? 0) - LATE);
				return [text.trim(), begins, Math.max(begins + 0.02, Math.min(to ?? long, long) - LATE), chances[i]];
			})
			.filter(([text, from]) => text && from < long);
		return { words, sure: taken.length ? taken.reduce((sum, [, chance]) => sum + Math.log(chance), 0) / taken.length : 0 };
	}

	async close() {
		await this.#speaks.dispose();
	}
}
