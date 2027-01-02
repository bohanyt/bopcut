// A voice from text: the sound of a text that is read aloud, as a WAV file, and when each word is said in it.
//
// Either a service does it, with the key the person has there, or a program of their own, which comes first when it is set.
//
// Services: Google and OpenRouter. How the key begins says whose it is. It lies in the folder of the projects, in
// `.keys/speech.key`, readable by its owner only where the system allows that, and never leaves the server but to the
// service it is of: a page sees its last four characters. The text goes to that service, and the sound that came back once
// more, to be heard for its words. Which model speaks and which one listens is looked up in the service's own list, so a
// new one needs no new version of this. BLOOD_VOICE_MODEL and BLOOD_WORDS_MODEL name others.
//
// The words of a recording can come from a service too, when the person gave a key for that: of one of these two or of
// Groq, which has no voice. It lies beside the other one, in `.keys/words.key`, or in a file that BLOOD_GROQ_KEY_FILE
// names. Without one the page listens by itself and no recording leaves this computer; a key for a voice alone changes
// nothing about that. A key for words reads aloud as well where its service can.
//
// The setting BLOOD_TTS names a program, a path or a command line with quoted parts. It is called as
//
//   PROGRAM --text-file IN.txt --out OUT.wav --words OUT.json [--voice ID] [--speed 0.5..2]
//
// and writes a WAV file and, if it can, the words as [{"text","start","end"}] in seconds. When `PROGRAM --list-voices`
// answers {"voices":[{"id","name"},"id"],"speed":true} within 30 seconds, one of the voices and a speed can be chosen; it
// is asked once. Each of the settings counts too under its name in the editor before this one, BOPENCUT_ in place of BLOOD_.
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renameSoon } from "./disk.js";
import { stop } from "./links.js";
import { commandOf, run } from "./matte-http.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";

/** The most characters at once. */
export const LONGEST_TEXT = 5000;
/** How long a text is, counted as the rules do (sound/speak.blood): an emoji is one. */
export const lengthOf = (text) => [...text].length;
/** So long one text may take, and the question which voices there are, in milliseconds. */
const PATIENCE = 600_000;
const ASKING = 30_000;
/** So much a service may answer: ten minutes of sound are far less. */
const MOST_BYTES = 200 * 1024 * 1024;

const setting = (name, env = process.env) => env[`BLOOD_${name}`] || env[`BOPENCUT_${name}`] || "";
export const ownVoice = (env = process.env) => commandOf(setting("TTS", env));

/** Twelve voices of Google, which OpenRouter has as well. The first is the usual one. */
export const VOICES = ["Kore", "Puck", "Charon", "Gacrux", "Sulafat", "Leda", "Aoede", "Zephyr", "Fenrir", "Achird", "Algieba", "Vindemiatrix"];

const SERVICES = {
	google: { name: "Google", at: "https://generativelanguage.googleapis.com/v1beta" },
	openrouter: { name: "OpenRouter", at: "https://openrouter.ai/api/v1" },
	groq: { name: "Groq", at: "https://api.groq.com/openai/v1", isDumb: true },
};
/** So much sound a service hears at once, in seconds. */
export const LONGEST_SOUND = 900;
/** A busy service is asked so often, and so long it is waited for at most, in milliseconds. */
const TRIES = 4;
const LONGEST_WAIT = 60_000;

/** Whose key it is, by how it begins. */
export const serviceOf = (key) => (/^sk-or-/.test(key) ? "openrouter" : /^(AIza|AQ\.)/.test(key) ? "google" : /^gsk_/.test(key) ? "groq" : null);

export const NO_VOICE = "Nothing here can speak yet. A person opens \"Voice from text\" in the Sounds tab and pastes a key of Google or OpenRouter, or names a program with BLOOD_TTS. Go on without a voice.";

/**
 * The newest of these names: of the first pattern that any of them has, the one with the highest number, as 3.8 before
 * 3.1. Of equal ones the shorter.
 */
export function newest(names, patterns) {
	const number = (name) => Number(/\d+(?:\.\d+)?/.exec(name.replace(/^.*\//, ""))?.[0] ?? 0);
	for (const pattern of patterns) {
		const [first] = names.filter((name) => pattern.test(name)).sort((a, b) => number(b) - number(a) || a.length - b.length || (a < b ? -1 : 1));
		if (first) return first;
	}
	return null;
}

const SPEAKS = [/^(?!.*lite).*-tts$/, /-tts$/, /-tts\b/];
/** Those that listen while somebody talks answer another way. */
const LISTENS = [/^(?!.*live).*-transcribe-[\d.]+$/, /^(?!.*live).*-transcribe$/];
const HEARS_WORDS = [/whisper-large-v\d$/, /whisper/, /./];

/** A WAV file with these bytes of 16 bit sound. */
export function waveOf(data, { rate = 24000, channels = 1 } = {}) {
	const head = Buffer.alloc(44);
	head.write("RIFF", 0);
	head.writeUInt32LE(36 + data.length, 4);
	head.write("WAVEfmt ", 8);
	head.writeUInt32LE(16, 16);
	head.writeUInt16LE(1, 20);
	head.writeUInt16LE(channels, 22);
	head.writeUInt32LE(rate, 24);
	head.writeUInt32LE(rate * channels * 2, 28);
	head.writeUInt16LE(channels * 2, 32);
	head.writeUInt16LE(16, 34);
	head.write("data", 36);
	head.writeUInt32LE(data.length, 40);
	return Buffer.concat([head, data]);
}

/** Where the sound lies in a WAV file, and how long it is, or null when the bytes are none. */
export function readWave(bytes) {
	if (bytes.length < 44 || bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WAVE") return null;
	let format = null;
	for (let at = 12; at + 8 <= bytes.length; ) {
		const [name, said] = [bytes.toString("latin1", at, at + 4), bytes.readUInt32LE(at + 4)];
		// One that was sent while it was made does not know its length.
		const size = Math.min(said, bytes.length - at - 8);
		if (name === "fmt " && size >= 16) format = { kind: bytes.readUInt16LE(at + 8), channels: bytes.readUInt16LE(at + 10), rate: bytes.readUInt32LE(at + 12), each: bytes.readUInt32LE(at + 16), bits: bytes.readUInt16LE(at + 22) };
		if (name === "data") return format?.each ? { ...format, data: bytes.subarray(at + 8, at + 8 + size), seconds: size / format.each } : null;
		at += 8 + size + (size % 2);
	}
	return null;
}

/** The words as `[text, from, to]`, in order and inside of a sound of `seconds`; null when they are no words with times. */
export function wordsIn(list, seconds) {
	if (!Array.isArray(list)) return null;
	const out = [];
	let last = 0;
	for (const one of list) {
		const text = String(one?.text ?? one?.word ?? "").trim();
		const time = (value) => (typeof value === "string" ? Number(/^([\d.]+)s?$/.exec(value)?.[1] ?? Number.NaN) : value);
		const [from, to] = [time(one?.start ?? one?.start_offset), time(one?.end ?? one?.end_offset)];
		if (!text) continue;
		if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || from < last - 0.05 || from > seconds + 0.5) return null;
		const start = Math.max(last, Math.min(from, seconds));
		last = start;
		const end = Math.max(start, Math.min(to, seconds));
		out.push([text.slice(0, 200), Math.round(start * 1000) / 1000, Math.round(end * 1000) / 1000]);
	}
	return out.length ? out : null;
}

/** The words of an answer as `[text, from, to]`, none that can't be: a long recording has some that lie over each other. */
function heardIn(list, seconds) {
	const time = (value) => (value === undefined ? 0 : typeof value === "string" ? Number.parseFloat(value) : value);
	const out = [];
	for (const one of Array.isArray(list) ? list : []) {
		const text = String(one?.text ?? one?.word ?? "").trim().slice(0, 200);
		const [from, to] = [time(one?.start ?? one?.start_offset), time(one?.end ?? one?.end_offset)];
		if (!text || !(from >= 0) || !(to >= from) || from > seconds + 0.5) continue;
		out.push([text, Math.round(from * 1000) / 1000, Math.round(Math.min(to, seconds) * 1000) / 1000]);
	}
	return out.sort((a, b) => a[1] - b[1]);
}

/** These words by what the service says of each part: how likely nobody speaks there, and how sure it is of the words. */
function partsOf(words, segments) {
	const parts = (Array.isArray(segments) ? segments : [])
		.filter((one) => Number.isFinite(one?.start) && Number.isFinite(one?.end))
		.map((one) => ({ from: one.start, to: one.end, nobody: Number(one.no_speech_prob) || 0, sure: Number(one.avg_logprob) || 0, words: [] }));
	const rest = { nobody: 0, sure: 0, words: [] };
	for (const word of words) {
		const middle = (word[1] + word[2]) / 2;
		(parts.find(({ from, to }) => middle >= from && middle < to) ?? rest).words.push(word);
	}
	return [...parts, rest].filter((part) => part.words.length).map(({ nobody, sure, words }) => ({ nobody, sure, words }));
}

export class Speaker {
	#file;
	#wordsFile;
	#found = new Map();
	#asked = null;

	/** `root` is the folder of the projects. `services` and `fetch` are for the checks. */
	constructor({ root, command = ownVoice(), services = {}, fetch = (...all) => globalThis.fetch(...all), patience = PATIENCE, asking = ASKING, voiceModel = setting("VOICE_MODEL"), wordsModel = setting("WORDS_MODEL"), groqFile = setting("GROQ_KEY_FILE"), ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", pause = 5000 }) {
		this.#file = join(root, ".keys", "speech.key");
		this.#wordsFile = join(root, ".keys", "words.key");
		this.groqFile = groqFile;
		this.ffmpeg = ffmpeg;
		this.pause = pause;
		this.command = command;
		this.services = Object.fromEntries(Object.entries(SERVICES).map(([id, one]) => [id, { ...one, ...(services[id] && { at: services[id] }) }]));
		this.fetch = fetch;
		this.patience = patience;
		this.asking = asking;
		this.voiceModel = voiceModel;
		this.wordsModel = wordsModel;
	}

	async #read(file) {
		const text = await readFile(file, "utf8").catch((error) => {
			if (error.code === "ENOENT") return "";
			throw new Refusal("call", `The key can't be read (${error.code}).`);
		});
		return text.trim();
	}

	/** The key for a voice: its own, or the one for words when that service speaks. */
	async #key() {
		const own = await this.#read(this.#file);
		if (own) return own;
		const other = await this.#read(this.#wordsFile);
		return other && !SERVICES[serviceOf(other)]?.isDumb ? other : "";
	}

	/** The key for words, and whether it was kept "here" or comes from the "setting". */
	async #wordsKey() {
		const own = await this.#read(this.#wordsFile);
		if (own) return { key: own, from: "here" };
		const other = this.groqFile ? await this.#read(this.groqFile).catch(() => "") : "";
		return serviceOf(other) ? { key: other, from: "setting" } : { key: "", from: "" };
	}

	/** Keeps the key for a voice, or forgets it when it is empty. */
	async setKey(text) {
		const key = String(text ?? "").trim();
		if (serviceOf(key) === "groq") throw new Refusal("call", "Groq has no voice. Paste a key of Google or OpenRouter.");
		await this.#keep(this.#file, key, "This is no key of Google or OpenRouter. Theirs begin with AIza, AQ. or sk-or-.");
	}

	/** The same for the key with which a service writes down what is said. */
	setWordsKey(text) {
		return this.#keep(this.#wordsFile, String(text ?? "").trim(), "This is no key of Groq, Google or OpenRouter. Theirs begin with gsk_, AIza, AQ. or sk-or-.");
	}

	async #keep(file, key, wrong) {
		this.#found.clear();
		if (!key) return rm(file, { force: true });
		if (key.length > 500 || !/^[\x21-\x7e]+$/.test(key) || !serviceOf(key)) throw new Refusal("call", wrong);
		await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
		const part = `${file}.part`;
		await writeFile(part, `${key}\n`, { mode: 0o600 });
		// Of a file that was there already the mode stays.
		await chmod(part, 0o600).catch(() => {});
		await renameSoon(part, file);
	}

	/** Who writes down what is said, for a page: `{ by, name, hint, from }`. `by` is null when the page listens itself. */
	async wordsState() {
		const { key, from } = await this.#wordsKey();
		const by = key ? serviceOf(key) : null;
		return { by, name: by ? this.services[by].name : "", hint: key.slice(-4), from };
	}

	/** What a page may know: `{ by, hint, voices: [{ id, name }], style, speed }`. `by` is "command", a service, or null. */
	async state() {
		const key = await this.#key();
		const hint = key ? key.slice(-4) : "";
		const service = key ? serviceOf(key) : null;
		if (this.command.length) {
			const { voices, speed } = await this.#ownVoices();
			return { by: "command", service, hint, voices, speed, style: false };
		}
		return { by: service, service, hint, voices: VOICES.map((id) => ({ id, name: id })), speed: false, style: true };
	}

	/** What makes one voice another file than another: who speaks. */
	async by() {
		if (this.command.length) return `command ${this.command.join(" ")}`;
		const key = await this.#key();
		return key ? `${serviceOf(key)} ${this.voiceModel}` : "";
	}

	/** Asks the service whether it takes the key. Nothing is spoken or sent to be heard for that. */
	async test({ signal, words = false } = {}) {
		const key = words ? (await this.#wordsKey()).key : await this.#key();
		const id = key && serviceOf(key);
		if (!id) throw new Refusal("call", "There is no key yet.");
		await this.#ask(id, key, { google: "/models?pageSize=1", openrouter: "/key", groq: "/models" }[id], { signal });
	}

	/**
	 * Has the service write down what is said in `sound`, a WAV file: `{ segments: [{ nobody, sure, words }] }`, each word as
	 * `[text, from, to]` in seconds of it. `language` as "id", or nothing for the service to find it; `names` is a text with
	 * names that may be said. A service that is busy is asked again after a while.
	 */
	async hear(sound, { language = "", names = "", signal } = {}) {
		const { key } = await this.#wordsKey();
		const id = key && serviceOf(key);
		if (!id) throw new Refusal("call", "There is no key yet.");
		const wave = readWave(sound);
		if (!(wave?.seconds > 0)) throw new Refusal("call", "This is no WAV file.");
		if (wave.seconds > LONGEST_SOUND) throw new Refusal("call", `At most ${LONGEST_SOUND / 60} minutes are heard at once.`);
		if (language && !/^[a-z]{2,3}$/.test(language)) throw new Refusal("call", '"language" is a code, as "id".');
		const late = AbortSignal.timeout(this.patience);
		const ends = signal ? AbortSignal.any([signal, late]) : late;
		const { name } = this.services[id];
		try {
			const small = await this.#smaller(sound, ends);
			const asked = { language, names: names.replace(/\s+/g, " ").trim().slice(0, 800), signal: ends };
			for (let n = 1; ; n += 1) {
				try {
					const { words, segments } = await this.#words(id, key, small, asked);
					if (!Array.isArray(words)) throw new Refusal("call", `${name} told no times for the words.`);
					return { segments: partsOf(heardIn(words, wave.seconds), segments) };
				} catch (error) {
					if (error?.wait === undefined || n === TRIES) throw error;
					await rest(Math.min(LONGEST_WAIT, error.wait || this.pause * n), ends);
				}
			}
		} catch (error) {
			if (signal?.aborted) throw new Refusal("call", "It was stopped.");
			if (late.aborted) throw new Refusal("call", `${name} did not answer within ${Math.round(this.patience / 60000)} minutes.`);
			throw error;
		}
	}

	/** A recording as MP3, a fifth as large, or as it is where there is no FFmpeg. */
	#smaller(sound, signal) {
		return new Promise((done) => {
			const as = (data, type) => done({ data, type, format: type === "audio/mpeg" ? "mp3" : "wav" });
			const child = spawn(this.ffmpeg, ["-v", "error", ...ONLY_MEDIA, "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "mp3", "pipe:1"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], signal });
			const parts = [];
			child.stdout.on("data", (part) => parts.push(part));
			child.stdin.on("error", () => {});
			child.on("error", () => as(sound, "audio/wav"));
			child.on("close", (code) => (code === 0 && parts.length ? as(Buffer.concat(parts), "audio/mpeg") : as(sound, "audio/wav")));
			child.stdin.end(sound);
		});
	}

	/** One question to a service: `{ words, segments }` as it writes them. */
	async #words(id, key, { data, type, format }, { language, names, signal }) {
		const model = this.wordsModel || (await this.#model(id, key, "listens", signal));
		if (id === "google") {
			const mode = { type: "verbatim", timestamp_granularities: ["word"] };
			const asked = { model, store: false, input: [{ type: "audio", data: data.toString("base64"), mime_type: type }], generation_config: { transcription_config: { mode, ...(language && { language_codes: [language] }) } } };
			const all = contents(jsonOf(await this.#ask(id, key, "/interactions", { body: asked, signal }), "Google"));
			const words = all.flatMap((one) => (Array.isArray(one?.annotations) ? one.annotations : [])).filter((one) => one?.type === "word_info");
			// Words without times are not the same as nobody who speaks.
			return { words: !words.length && all.some(({ text }) => typeof text === "string" && text.trim()) ? null : words };
		}
		const more = { model, response_format: "verbose_json", ...(language && { language }), ...(names && { prompt: names }) };
		if (id === "openrouter") {
			const asked = { ...more, input_audio: { data: data.toString("base64"), format }, timestamp_granularities: ["word", "segment"] };
			return jsonOf(await this.#ask(id, key, "/audio/transcriptions", { body: asked, signal }), "OpenRouter");
		}
		const form = new FormData();
		form.append("file", new Blob([data], { type }), `sound.${format}`);
		for (const [name, value] of Object.entries({ ...more, temperature: "0" })) form.append(name, value);
		for (const each of ["word", "segment"]) form.append("timestamp_granularities[]", each);
		return jsonOf(await this.#ask(id, key, "/audio/transcriptions", { body: form, signal }), "Groq");
	}

	/** The choice a program of the person's own offers. One that does not answer has none. */
	#ownVoices() {
		return (this.#asked ??= heard([...this.command, "--list-voices"], this.asking).then((text) => {
			try {
				const { voices, speed } = JSON.parse(text);
				const all = (Array.isArray(voices) ? voices : []).map((one) => (typeof one === "string" ? { id: one, name: one } : { id: String(one?.id ?? ""), name: String(one?.name ?? one?.id ?? "") }));
				return { voices: all.filter(({ id }) => id && id.length <= 200).slice(0, 500), speed: speed === true };
			} catch {
				return { voices: [], speed: false };
			}
		}));
	}

	/** Looks at what is asked before anything is sent. Answers `{ voice, style, speed }` as they are meant. */
	async wish({ voice, style, speed } = {}) {
		const { by, voices, speed: hasSpeed } = await this.state();
		if (!by) throw new Refusal("call", NO_VOICE);
		const wanted = typeof voice === "string" ? voice.trim() : "";
		const said = typeof style === "string" ? style.trim() : "";
		const one = voices.find(({ id }) => id === wanted) ?? voices.find(({ id, name }) => [id, name].some((text) => text.toLowerCase() === wanted.toLowerCase()));
		if (wanted && !one) throw new Refusal("call", voices.length ? `There is no voice "${wanted}". Send one of: ${voices.map(({ id }) => id).slice(0, 40).join(", ")}.` : 'The program that speaks here has one voice. Leave "voice" out.');
		if (said.length > 500) throw new Refusal("call", '"style" is a few words, 500 characters at most.');
		if (by === "command" && said) throw new Refusal("call", 'The program that speaks here takes no "style". Leave it out.');
		if (speed !== undefined && !hasSpeed) throw new Refusal("call", by === "command" ? 'The program that speaks here takes no "speed". Leave it out.' : 'Say how fast in "style", as "a little fast", in place of "speed".');
		if (speed !== undefined && !(speed >= 0.5 && speed <= 2)) throw new Refusal("call", '"speed" is a number from 0.5 to 2; 1 is its own.');
		return { voice: one?.id ?? (by === "command" ? "" : VOICES[0]), style: said, speed };
	}

	/**
	 * Has `text` read aloud into the file `to`. Answers `{ seconds, words, note }`: `words` as `[text, from, to]`, or null
	 * with the reason as `note`.
	 */
	async speak(text, asked, to, { signal } = {}) {
		if (typeof text !== "string" || !text.trim()) throw new Refusal("call", '"text" is missing: the words to say.');
		if (lengthOf(text) > LONGEST_TEXT) throw new Refusal("call", `At most ${LONGEST_TEXT} characters are spoken at once, and these are ${lengthOf(text)}. Send them in parts.`);
		const wish = await this.wish(asked);
		const late = AbortSignal.timeout(this.patience);
		const ends = signal ? AbortSignal.any([signal, late]) : late;
		try {
			return await (this.command.length ? this.#byCommand(text, wish, to, ends) : this.#byService(text, wish, to, ends));
		} catch (error) {
			if (signal?.aborted) throw new Refusal("call", "It was stopped.");
			if (late.aborted) throw new Refusal("call", `No voice came within ${Math.round(this.patience / 60000)} minutes. Try a shorter text.`);
			throw error;
		}
	}

	async #byCommand(text, { voice, speed }, to, signal) {
		const folder = await mkdtemp(join(tmpdir(), "speak-"));
		const [input, out, times] = ["in.txt", "out.wav", "out.json"].map((name) => join(folder, name));
		try {
			await writeFile(input, text);
			const more = [...(voice ? ["--voice", voice] : []), ...(speed !== undefined ? ["--speed", String(speed)] : [])];
			await run([...this.command, "--text-file", input, "--out", out, "--words", times, ...more], { signal, patience: this.patience, missing: `The program that speaks is not there: ${this.command[0]}` }).catch((error) => {
				throw signal.aborted ? error : new Refusal("call", `The program that speaks failed: ${error.message}`);
			});
			const bytes = await readFile(out).catch(() => null);
			const wave = bytes && readWave(bytes);
			if (!(wave?.seconds > 0)) throw new Refusal("call", "The program that speaks wrote no WAV file.");
			const said = await readFile(times, "utf8").then(JSON.parse).catch(() => null);
			const words = wordsIn(said, wave.seconds);
			await writeFile(to, bytes);
			return { seconds: wave.seconds, words, ...(!words && { note: said ? "The program that speaks told no times that fit its sound, so its words are not known." : "The program that speaks told no words, so when each is said is not known." }) };
		} finally {
			await rm(folder, { recursive: true, force: true }).catch(() => {});
		}
	}

	async #byService(text, { voice, style }, to, signal) {
		const key = await this.#key();
		const id = serviceOf(key);
		const { name } = this.services[id];
		const model = this.voiceModel || (await this.#model(id, key, "speaks", signal));
		const bytes = id === "google" ? await this.#googleSpeaks(key, model, text, voice, style, signal) : await this.#routerSpeaks(key, model, text, voice, style, signal);
		const wave = readWave(bytes) ?? { data: bytes, rate: 24000, channels: 1, kind: 1, bits: 16, seconds: bytes.length / 48000 };
		if (!(wave.seconds > 0.05)) throw new Refusal("call", `${name} sent no sound for this text. Try it again, or in other words.`);
		// Written anew: some know no length, or have more in them than sound.
		const sound = wave.kind === 1 && wave.bits === 16 ? waveOf(wave.data.subarray(0, wave.data.length - (wave.data.length % (wave.channels * 2))), wave) : bytes;
		await writeFile(to, sound);
		try {
			const words = wordsIn(id === "google" ? await this.#googleHears(key, sound, signal) : await this.#routerHears(key, sound, signal), wave.seconds);
			if (words) return { seconds: wave.seconds, words };
			return { seconds: wave.seconds, words: null, note: `${name} told no times for the words. Make captions of it to have them.` };
		} catch (error) {
			// The voice is there, and paid for.
			if (signal.aborted || error?.name !== "Refusal") throw error;
			return { seconds: wave.seconds, words: null, note: `When each word is said is not known: ${error.message}` };
		}
	}

	async #googleSpeaks(key, model, text, voice, style, signal) {
		const content = { type: "text", text, ...(style && { annotations: [{ type: "speech_metadata", style }] }) };
		const asked = { model, store: false, input: [{ type: "user_input", content: [content] }], response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] } };
		const answer = jsonOf(await this.#ask("google", key, "/interactions", { body: asked, signal }), "Google");
		const sound = contents(answer).findLast((one) => one?.type === "audio" && typeof one.data === "string");
		if (!sound) throw new Refusal("call", "Google sent no sound for this text. Try it again, or in other words.");
		const bytes = Buffer.from(sound.data, "base64");
		if (readWave(bytes)) return bytes;
		return waveOf(bytes, { rate: sound.sample_rate ?? Number(/rate=(\d+)/.exec(sound.mime_type ?? "")?.[1] ?? 24000), channels: sound.channels ?? 1 });
	}

	async #googleHears(key, sound, signal) {
		const model = this.wordsModel || (await this.#model("google", key, "listens", signal));
		const asked = { model, store: false, input: [{ type: "audio", data: sound.toString("base64"), mime_type: "audio/wav" }], generation_config: { transcription_config: { mode: { type: "verbatim", timestamp_granularities: ["word"] } } } };
		const answer = jsonOf(await this.#ask("google", key, "/interactions", { body: asked, signal }), "Google");
		return contents(answer).flatMap((one) => (Array.isArray(one?.annotations) ? one.annotations : [])).filter((one) => one?.type === "word_info");
	}

	async #routerSpeaks(key, model, text, voice, style, signal) {
		const bytes = await this.#ask("openrouter", key, "/audio/speech", { body: { model, input: text, voice, ...(style && { instructions: style }), response_format: "wav" }, signal });
		// An answer in words in place of a sound says why there is none.
		if (bytes[0] === 0x7b) throw new Refusal("call", `OpenRouter sent no sound${reasonIn(bytes, key)}`);
		return bytes;
	}

	async #routerHears(key, sound, signal) {
		const model = this.wordsModel || (await this.#model("openrouter", key, "listens", signal));
		const asked = { model, input_audio: { data: sound.toString("base64"), format: "wav" }, response_format: "verbose_json", timestamp_granularities: ["word"] };
		return jsonOf(await this.#ask("openrouter", key, "/audio/transcriptions", { body: asked, signal }), "OpenRouter").words;
	}

	/** The model of a service that speaks or listens, looked up once. */
	async #model(id, key, what, signal) {
		const known = this.#found.get(`${id} ${what}`);
		if (known) return known;
		let names = [];
		if (id === "google") {
			for (let page = "", n = 0; n < 10; n += 1) {
				const { models, nextPageToken } = jsonOf(await this.#ask(id, key, `/models?pageSize=1000${page && `&pageToken=${encodeURIComponent(page)}`}`, { signal }), "Google");
				names.push(...(models ?? []).map(({ name }) => String(name).replace(/^models\//, "")));
				if (!(page = nextPageToken ?? "")) break;
			}
		} else if (id === "groq") {
			const { data } = jsonOf(await this.#ask(id, key, "/models", { signal }), "Groq");
			names = (data ?? []).filter((one) => one?.active !== false).map((one) => String(one?.id)).filter((name) => /whisper/.test(name));
		} else {
			const { data } = jsonOf(await this.#ask(id, key, what === "speaks" ? "/audio/speech/models" : "/audio/transcriptions/models", { signal }), "OpenRouter");
			const fits = (one) => (what === "speaks" ? String(one?.id).startsWith("google/") : JSON.stringify(one).includes("timestamp_granularities"));
			names = (data ?? []).filter(fits).map((one) => String(one.id));
		}
		const model = newest(names, what === "speaks" ? SPEAKS : id === "google" ? LISTENS : HEARS_WORDS);
		if (!model) throw new Refusal("call", `${this.services[id].name} lists no model that ${what === "speaks" ? "speaks" : "tells when words are said"}. Name one with BLOOD_${what === "speaks" ? "VOICE" : "WORDS"}_MODEL.`);
		this.#found.set(`${id} ${what}`, model);
		return model;
	}

	/** Asks a service and answers the bytes it sends. What it refuses is said in its own words, without the key. */
	async #ask(id, key, path, { body, signal } = {}) {
		const { name, at } = this.services[id];
		const headers = { ...(id === "google" ? { "x-goog-api-key": key } : { authorization: `Bearer ${key}` }), ...(body && !(body instanceof FormData) && { "content-type": "application/json" }) };
		let response;
		let bytes;
		try {
			// An address the service sends one on to would get the key too.
			response = await this.fetch(`${at}${path}`, { method: body ? "POST" : "GET", headers, redirect: "error", ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }), signal: signal ?? AbortSignal.timeout(this.asking) });
			bytes = await bytesOf(response);
		} catch (error) {
			if (signal?.aborted || error?.name === "Refusal") throw error;
			throw new Refusal("call", `No answer from ${name}. Is this computer online?`);
		}
		if (response.ok) return bytes;
		const why = reasonIn(bytes, key);
		if (response.status === 401 || response.status === 403 || (response.status === 400 && /api.?key/i.test(why))) throw new Refusal("call", `${name} does not take this key${why}`);
		if (response.status === 402) throw new Refusal("call", `There is no credit left at ${name}${why}`);
		// How long it wants to be left alone, for who asks again.
		const wait = (Number(response.headers.get("retry-after")) || 0) * 1000;
		if (response.status === 429) throw Object.assign(new Refusal("call", `${name} has had enough for now. Try again in a while${why}`), { wait });
		throw Object.assign(new Refusal("call", `${name} refused this (${response.status})${why}`), response.status === 503 && { wait });
	}
}

/** Waits, unless it is ended before. */
const rest = (time, signal) =>
	new Promise((done, fail) => {
		const end = () => {
			clearTimeout(timer);
			fail(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", end);
			done();
		}, time);
		if (signal.aborted) end();
		else signal.addEventListener("abort", end, { once: true });
	});

/** The bytes of an answer, as many as there may be. */
async function bytesOf(response) {
	const parts = [];
	let size = 0;
	for await (const part of response.body ?? []) {
		size += part.length;
		if (size > MOST_BYTES) throw new Refusal("call", "The answer is too large.");
		parts.push(part);
	}
	return Buffer.concat(parts);
}

function jsonOf(bytes, name) {
	try {
		const answer = JSON.parse(bytes.toString("utf8"));
		if (answer && typeof answer === "object") return answer;
	} catch {
		// It is said below.
	}
	throw new Refusal("call", `The answer of ${name} can't be read.`);
}

/** What the steps of an answer hold, those the model made. */
const contents = ({ steps }) => (Array.isArray(steps) ? steps : []).filter((one) => one?.type === "model_output").flatMap((one) => one.content ?? []);

/** `: its reason.` of an answer that refuses, or only the full stop. */
function reasonIn(bytes, key) {
	let why = "";
	try {
		const answer = JSON.parse(bytes.toString("utf8"));
		const { error } = Array.isArray(answer) ? (answer[0] ?? {}) : answer;
		why = String(error?.message ?? (typeof error === "string" ? error : "")).replaceAll(key, "…").replace(/\s+/g, " ").trim().slice(0, 300);
	} catch {
		// No reason that can be read.
	}
	return why ? `: ${why.replace(/[.\s]+$/, "")}.` : ".";
}

/** What a program writes, or nothing when it fails or takes longer than `patience`. */
function heard([command, ...words], patience) {
	return new Promise((done) => {
		const child = spawn(command, words, { windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "ignore"] });
		let said = "";
		const timer = setTimeout(() => {
			said = "";
			stop(child);
			done("");
		}, patience);
		child.stdout.setEncoding("utf8").on("data", (text) => {
			if (said.length < 1_000_000) said += text;
		});
		child.on("error", () => (clearTimeout(timer), done("")));
		child.on("close", (code) => (clearTimeout(timer), done(code === 0 ? said : "")));
	});
}
