// Word timings for a stored media file from a hosted speech-to-text service: Groq, OpenRouter or Google,
// whichever the key is of (speech-services.ts). Server only: the key never reaches the browser, and the
// audio is sent to that service.
//
// A key saved in the Setup tab, GROQ_API_KEY, or BOPENCUT_GROQ_KEY_FILE (a file holding the key)   turns it on
// BOPENCUT_WORDS_MODEL      default whisper-large-v3 (Google: gemini-3.5-transcribe)
// BOPENCUT_WORDS_LANGUAGE   e.g. `id`; unset lets the service detect the language (Setup can choose it too)
// BOPENCUT_WORDS_ENDPOINT   another service with an OpenAI-style transcription endpoint; one on this computer needs no key
import { execFile } from "node:child_process";
import { ffmpegAudioMap } from "@/media/audio-track";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SourceWord } from "@/media/words";
import { toolsFromEnv } from "@/retrieval/server";
import { storedMediaFile } from "@/services/storage/server/files";
import { readJsonLimited, TOO_LARGE } from "@/agent/request-body";
import { readProjectScript } from "@/agent/script-server";
import { dropMadeUpWords, dropNoSpeechWords, MAX_PROMPT_CHARS, parseHostedWords, parseSilences, refineWordEdges, takeScriptPrompt, type Silence } from "./hosted-words";
import { fixWords, glossaryPrompt, parseGlossary } from "./glossary";
import { readGlossary } from "./glossary-server";
import { inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";
import { speechSettings } from "@/accounts/store";
import { WORDS_LANGUAGE } from "@/accounts/types";
import { googleRequest, googleWords } from "./google-words";
import { onThisComputer, SPEECH_SERVICE_INFO, speechKeyHeaders, type SpeechService, speechServiceOf } from "./speech-services";

export type HostedWordsConfig = { /** Empty for a service on this computer without one. */ key: string; model: string; language?: string; endpoint: string; /** Without it, an OpenAI-style endpoint. */ service?: SpeechService };

/** The service takes files up to 25 MB; mono 16 kHz at 48 kbit/s is about 21 MB an hour. */
export const MAX_UPLOAD_BYTES = 24 * 1024 * 1024;
const TOO_LONG = "The recording is too long to transcribe in one request (about an hour at most).";
/** A recording up to this long (seconds) goes in one request; a longer one is sent in parts. */
export const ONE_REQUEST_SECONDS = 55 * 60;
/** Seconds of a recording each part holds (about 15 MB at 48 kbit/s), plus its margins. */
export const PART_SECONDS = 40 * 60;
/** Each part reaches this far past its cuts, so a word at a cut is heard whole by both parts. */
export const PART_MARGIN = 5;
/** Google hears 15 minutes at a time when it gives the words their times. */
const GOOGLE_LIMITS = { one: 14 * 60, part: 10 * 60 };
const limitsOf = ({ service }: HostedWordsConfig) => (service === "google" ? GOOGLE_LIMITS : { one: ONE_REQUEST_SECONDS, part: PART_SECONDS });
const REQUEST_TIMEOUT_MS = 180_000;
const TOOK_TOO_LONG = "The speech-to-text service took too long to answer.";
const MAX_ATTEMPTS = 3;

/**
 * The service's settings, or null when neither a key nor a service on this computer is set up: the key and
 * language saved in Setup, else the environment's. The key is read on each use, never logged.
 */
export function hostedWordsConfig(env: Record<string, string | undefined> = process.env): HostedWordsConfig | null {
	const { key, language } = speechSettings(env);
	const endpoint = env.BOPENCUT_WORDS_ENDPOINT?.trim();
	const chosen = env.BOPENCUT_WORDS_MODEL?.trim();
	if (endpoint && (key || onThisComputer(endpoint))) return { key: key ?? "", model: chosen || SPEECH_SERVICE_INFO.groq.model, ...(language && { language }), endpoint };
	if (!key) return null;
	const service = speechServiceOf(key);
	const model = chosen || SPEECH_SERVICE_INFO[service].model;
	return { key, model, ...(language && { language }), endpoint: SPEECH_SERVICE_INFO[service].endpoint(model), service };
}

/**
 * Encodes one audio track of the file (`track`, 0-based among its audio tracks), or the part of it from
 * `range.start` to `range.end` (seconds), with pauses counted from that start.
 */
export type SpeechEncoder = (file: string, signal: AbortSignal, track?: number, range?: { start: number; end: number }) => Promise<{ audio: Uint8Array<ArrayBuffer>; silences: Silence[] }>;

/**
 * The file's sound as mono 16 kHz MP3 (what the recogniser listens at), small enough to upload, and
 * its pauses (quieter than -40 dB for 0.18 s), found in the same pass. ffmpeg stops writing just past
 * `maxBytes`, and a file that went past it is refused before its sound is read into memory, so a
 * many-hour recording is neither encoded in full nor held in memory.
 */
export function ffmpegSpeechEncoder(env: Record<string, string | undefined> = process.env, { maxBytes = MAX_UPLOAD_BYTES }: { maxBytes?: number } = {}): SpeechEncoder {
	const tools = toolsFromEnv(env);
	return async (file, signal, track = 0, range) => {
		const out = path.join(os.tmpdir(), `bopcut-words-${randomUUID()}.mp3`);
		try {
			const { error, log } = await withJobSlot(signal, () => new Promise<{ error: Error | null; log: string }>((resolve) => {
				inBackground(execFile(tools.ffmpeg[0], [...tools.ffmpeg.slice(1), "-hide_banner", "-nostats", "-loglevel", "info", "-y",
					...(range ? ["-ss", range.start.toFixed(3)] : []), "-i", file, ...(range ? ["-t", (range.end - range.start).toFixed(3)] : []),
					...ffmpegAudioMap(track), "-af", "silencedetect=noise=-40dB:d=0.18", "-ac", "1", "-ar", "16000", "-b:a", "48k", "-fs", String(maxBytes + 64 * 1024), out],
				{ windowsHide: true, signal, maxBuffer: 16 * 1024 * 1024 }, (error, _stdout, stderr) => resolve({ error, log: String(stderr) })));
			}));
			if (((await fs.stat(out).catch(() => null))?.size ?? 0) > maxBytes) throw new Error(TOO_LONG);
			if (error) {
				const code = (error as NodeJS.ErrnoException).code;
				throw new Error(code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : `ffmpeg failed: ${log.trim().split(/\r?\n/).slice(-2).join(" ")}`);
			}
			return { audio: new Uint8Array(await fs.readFile(out)), silences: parseSilences(log) };
		} finally {
			await fs.rm(out, { force: true }).catch(() => {});
		}
	};
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
	const timer = setTimeout(resolve, ms);
	signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

/**
 * Sends the audio and returns its words, without those in segments the service heard no speech in
 * (counted in `madeUp`); a busy service (429, 503) is asked again after the wait it names.
 */
export async function requestHostedWords({ config, audio, prompt, terms, fetchImpl = fetch, signal, madeUp }: {
	config: HostedWordsConfig;
	audio: Uint8Array<ArrayBuffer>;
	prompt?: string;
	/** Names and terms to spell right, for a service that takes a list in place of the prompt. */
	terms?: readonly string[];
	fetchImpl?: typeof fetch;
	signal: AbortSignal;
	/** Adds up the words left out as made up. */
	madeUp?: { dropped: number };
}): Promise<SourceWord[]> {
	if (audio.byteLength > MAX_UPLOAD_BYTES) throw new Error(TOO_LONG);
	const { service = "groq" } = config;
	const openAiStyle = () => {
		const form = new FormData();
		form.append("file", new Blob([audio], { type: "audio/mpeg" }), "audio.mp3");
		form.append("model", config.model);
		form.append("response_format", "verbose_json");
		form.append("temperature", "0");
		form.append("timestamp_granularities[]", "word");
		// Segments carry how sure the service is that there is speech at all.
		form.append("timestamp_granularities[]", "segment");
		if (config.language) form.append("language", config.language);
		if (prompt) form.append("prompt", prompt);
		return form;
	};
	for (let attempt = 1; ; attempt++) {
		const headers = speechKeyHeaders(service, config.key);
		const response = await fetchImpl(config.endpoint, service === "google"
			? { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: googleRequest({ audio, language: config.language, terms }), signal }
			: { method: "POST", headers, body: openAiStyle(), signal }).catch((error) => {
			if (signal.aborted || !onThisComputer(config.endpoint)) throw error;
			throw new Error(`The speech-to-text service on this computer does not answer at ${new URL(config.endpoint).origin}. Start it and try again.`);
		});
		if ((response.status === 429 || response.status === 503) && attempt < MAX_ATTEMPTS) {
			await response.body?.cancel();
			const wait = Number(response.headers.get("retry-after"));
			await sleep(Math.min(30, Number.isFinite(wait) && wait > 0 ? wait : 5) * 1000, signal);
			continue;
		}
		const body = await response.json().catch(() => null) as { error?: { message?: unknown } } | null;
		if (!response.ok) {
			const message = typeof body?.error?.message === "string" ? body.error.message.slice(0, 200) : "";
			throw new Error(`The speech-to-text service answered ${response.status}${message ? `: ${message}` : ""}`);
		}
		const words = service === "google" ? googleWords(body) : parseHostedWords(body);
		if (!words) throw new Error("The speech-to-text service sent no word timings.");
		const heard = dropNoSpeechWords(words, body);
		if (madeUp) madeUp.dropped += heard.dropped;
		return heard.words;
	}
}

/** Where to cut between two parts: the middle of the longest pause near `at` (absolute seconds), else `at`. */
export function cutNear(silences: readonly Silence[], at: number, margin: number): number {
	const lo = at - margin + 1;
	const hi = at + margin - 1;
	let best: Silence | undefined;
	for (const [start, end] of silences) {
		const from = Math.max(start, lo), to = Math.min(end, hi);
		if (to > from && (!best || to - from > best[1] - best[0])) best = [from, to];
	}
	return best ? (best[0] + best[1]) / 2 : at;
}

/**
 * Words of a recording too long for one request, heard in parts of `partSeconds` one after another.
 * Each part reaches `margin` seconds past its cuts, and a cut falls in a pause where there is one, so a
 * word at a cut is heard whole; each word is kept from the part its middle falls in. Times are seconds
 * of the whole recording. `onPart` hears the number of each part (from 1) as it starts.
 */
export async function transcribeInParts({ file, track, duration, encode, transcribe, signal, partSeconds = PART_SECONDS, margin = PART_MARGIN, onPart }: {
	file: string;
	track?: number;
	duration: number;
	encode: SpeechEncoder;
	transcribe: (audio: Uint8Array<ArrayBuffer>) => Promise<SourceWord[]>;
	signal: AbortSignal;
	partSeconds?: number;
	margin?: number;
	onPart?: (part: number) => void;
}): Promise<{ words: SourceWord[]; silences: Silence[] }> {
	const words: SourceWord[] = [];
	const silences: Silence[] = [];
	let number = 0;
	for (let from = 0; from < duration;) {
		signal.throwIfAborted();
		onPart?.(++number);
		const start = Math.max(0, from - margin);
		const nominal = from + partSeconds;
		const last = nominal + margin >= duration;
		const part = await encode(file, signal, track, { start, end: last ? duration : nominal + margin });
		const heardSilences = part.silences.map(([a, b]): Silence => [a + start, b + start]);
		const to = last ? Infinity : cutNear(heardSilences, nominal, margin);
		const inside = (a: number, b: number) => (a + b) / 2 >= from && (a + b) / 2 < to;
		for (const word of await transcribe(part.audio)) {
			const shifted = { ...word, start: word.start + start, end: word.end + start };
			if (inside(shifted.start, shifted.end)) words.push(shifted);
		}
		silences.push(...heardSilences.filter(([a, b]) => inside(a, b)));
		if (last) break;
		from = to;
	}
	return { words, silences };
}

/**
 * Whether the service takes the key: its model list (an OpenAI-style endpoint's `/models` next to it), or what
 * it says of the key, is asked for, which sends no audio and costs nothing.
 */
export async function checkSpeechKey(config: HostedWordsConfig, { fetchImpl = fetch, signal }: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<{ ok: true } | { ok: false; error: string }> {
	const models = config.service ? SPEECH_SERVICE_INFO[config.service].check : config.endpoint.replace(/\/audio\/transcriptions\/?$/, "/models");
	if (models === config.endpoint) return { ok: false, error: "This endpoint cannot be tested; get words for a file to try it." };
	try {
		const response = await fetchImpl(models, { headers: speechKeyHeaders(config.service ?? "groq", config.key), signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]) });
		// Google answers 400 to a wrong key, and says so.
		const refused = response.status === 400 && (await response.text().catch(() => "")).includes("API_KEY_INVALID");
		if (response.status !== 400) await response.body?.cancel();
		if (response.ok) return { ok: true };
		return { ok: false, error: refused || response.status === 401 || response.status === 403 ? "The service refused the key." : `The service answered ${response.status}.` };
	} catch (error) {
		return { ok: false, error: `Could not reach the service: ${error instanceof Error ? error.message : String(error)}` };
	}
}

const ID = /^[\w-]{1,128}$/;
/** One transcription at a time: takes come one after another, and the service limits bursts. */
let running: Promise<unknown> = Promise.resolve();

export type WordsOptions = {
	workspace: string;
	env?: Record<string, string | undefined>;
	encode?: SpeechEncoder;
	fetchImpl?: typeof fetch;
};

export const WORDS_NOT_SET_UP = "Speech-to-text is not set up: paste a key of Groq, OpenRouter or Google in the Setup tab of the home page, or set GROQ_API_KEY.";

type HearWords = {
	file: string;
	track?: number;
	/** Seconds, when known: a recording longer than the service takes at once is sent in parts. */
	duration?: number;
	/** Whose glossary and script are the hint; without it there is none. */
	projectId?: string;
	/** The take's name; without one, the script is no hint. */
	name?: string;
	workspace: string;
	config: HostedWordsConfig;
	encode: SpeechEncoder;
	fetchImpl: typeof fetch;
	signal: AbortSignal;
	/** A recording heard in parts: the part that starts, and how many there are about to be. */
	onPart?: (progress: { part: number; parts: number }) => void;
};
export type HeardWords = { words: SourceWord[]; model: string; parts: number; fixed: number; dropped: number };

/**
 * The words of one audio track of a file, in the queue (one transcription at a time). The prompt is the
 * project's glossary terms, then the script lines the take's `name` covers (or the start of the script).
 * Words made up on silence are left out (`dropped`), edges are moved to the pauses, and the glossary's
 * fixes are applied (`fixed`).
 */
export async function hearWords({ file, track, duration, projectId, name, workspace, config, encode, fetchImpl, signal: asked, onPart }: HearWords): Promise<HeardWords> {
	const limits = limitsOf(config);
	const parts = duration !== undefined && duration > limits.one ? Math.ceil((duration - PART_MARGIN) / limits.part) : 1;
	let signal = asked;
	const turn = running.catch(() => {}).then(async () => {
		// Counted from its turn: the ones before it in the queue may take longer than this.
		signal = AbortSignal.any([asked, AbortSignal.timeout(REQUEST_TIMEOUT_MS * parts)]);
		const glossary = parseGlossary(projectId === undefined ? null : await readGlossary(workspace, projectId));
		// The terms first, so a long script never pushes them out; the script fills the rest.
		const terms = glossaryPrompt(glossary.terms);
		const lines = projectId !== undefined && name !== undefined && takeScriptPrompt(name, await readProjectScript(workspace, projectId), MAX_PROMPT_CHARS - (terms ? terms.length + 1 : 0));
		const prompt = [terms, lines].filter(Boolean).join(" ") || undefined;
		let heard: { words: SourceWord[]; silences: Silence[] };
		const madeUp = { dropped: 0 };
		if (parts > 1) {
			// The count is from the length: a cut moved to a pause can make one part more.
			heard = await transcribeInParts({ file, track, duration: duration!, encode, signal, partSeconds: limits.part, onPart: (part) => onPart?.({ part, parts: Math.max(parts, part) }),
				transcribe: (audio) => requestHostedWords({ config, audio, prompt, terms: glossary.terms, fetchImpl, signal, madeUp }) });
		} else {
			const { audio, silences } = await encode(file, signal, track);
			heard = { words: await requestHostedWords({ config, audio, prompt, terms: glossary.terms, fetchImpl, signal, madeUp }), silences };
		}
		const { words, dropped } = dropMadeUpWords(heard.words, heard.silences);
		return { ...fixWords(refineWordEdges(words, heard.silences), glossary.fixes), dropped: dropped + madeUp.dropped };
	});
	running = turn;
	const { words, fixed, dropped } = await turn.catch((error: unknown) => {
		if (signal.aborted && !asked.aborted) throw new Error(TOOK_TOO_LONG, { cause: error });
		throw error;
	});
	return { words, model: config.model, parts, fixed, dropped };
}

/** The words as the answer: `{words, model, parts?, fixed?, dropped?}`. */
async function answerWords(input: HearWords): Promise<Response> {
	try {
		const { words, model, parts, fixed, dropped } = await hearWords(input);
		return Response.json({ words, model, ...(parts > 1 && { parts }), ...(fixed > 0 && { fixed }), ...(dropped > 0 && { dropped }) }, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return Response.json({ error: message }, { status: input.signal.aborted || message === TOOK_TOO_LONG ? 504 : 502 });
	}
}

/**
 * The answer as lines of JSON, for a client that asks with `Accept: application/x-ndjson`: `{part, parts}`
 * as each part of a long recording starts, then the answer's body with its `status`. A client that goes
 * away stops the transcription, as with the plain answer.
 */
function streamedWords(answer: (onPart: (progress: { part: number; parts: number }) => void) => Promise<Response>): Response {
	const encoder = new TextEncoder();
	let open = true;
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const send = (line: unknown) => {
				if (open) controller.enqueue(encoder.encode(JSON.stringify(line) + "\n"));
			};
			try {
				const response = await answer(send);
				send({ ...(await response.json()), status: response.status });
			} catch (error) {
				send({ error: error instanceof Error ? error.message : String(error), status: 502 });
			}
			if (open) controller.close();
			open = false;
		},
		cancel() {
			open = false;
		},
	});
	return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}

/**
 * GET: `{available}`, whether a service is set up. POST `{projectId, mediaId, name?}`: the words of that
 * stored media (see answerWords), with the script lines the take's name covers in the prompt; as lines of
 * progress, then the answer, when asked with `Accept: application/x-ndjson` (see streamedWords).
 */
export async function handleWords(req: Request, { workspace, env = process.env, encode = ffmpegSpeechEncoder(env), fetchImpl = fetch }: WordsOptions): Promise<Response> {
	const config = hostedWordsConfig(env);
	if (req.method === "GET") return Response.json({ available: config !== null }, { headers: { "Cache-Control": "no-store" } });
	if (!config) return Response.json({ error: WORDS_NOT_SET_UP }, { status: 409 });
	// A few short fields.
	const read = await readJsonLimited(req, 64 * 1024);
	const body = (read === TOO_LARGE ? null : read) as { projectId?: unknown; mediaId?: unknown; name?: unknown } | null;
	const projectId = typeof body?.projectId === "string" && ID.test(body.projectId) ? body.projectId : null;
	const mediaId = typeof body?.mediaId === "string" && ID.test(body.mediaId) ? body.mediaId : null;
	if (!projectId || !mediaId) return Response.json({ error: "projectId and mediaId are needed" }, { status: 400 });
	const name = typeof body?.name === "string" ? body.name.slice(0, 200) : "";
	const stored = await storedMediaFile(projectId, mediaId);
	if (!stored) return Response.json({ error: "The media is not stored" }, { status: 404 });
	const answer = (onPart?: (progress: { part: number; parts: number }) => void) => answerWords({
		file: stored.file, track: stored.audioTrack, duration: stored.duration, projectId, name, workspace, config, encode, fetchImpl, signal: req.signal, onPart,
	});
	return req.headers.get("accept")?.includes("application/x-ndjson") ? streamedWords(answer) : answer();
}

/** The most sound the editor may send for captions: 16 kHz mono 16-bit WAV is about 115 MB an hour. */
export const MAX_TIMELINE_AUDIO_BYTES = 512 * 1024 * 1024;

/** Writes the request's body to `file`; false (and the file removed) when it holds more than `max` bytes. */
async function saveBody(req: Request, file: string, max: number): Promise<boolean> {
	if (Number(req.headers.get("content-length") ?? 0) > max) return false;
	const handle = await fs.open(file, "w");
	let size = 0;
	try {
		if (req.body) {
			for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
				size += chunk.byteLength;
				if (size > max) return false;
				await handle.write(chunk);
			}
		}
		return true;
	} finally {
		await handle.close();
		if (size > max) await fs.rm(file, { force: true });
	}
}

/** Seconds of sound in a WAV file (its data chunk over the byte rate), or null when it is not one. */
export async function wavDuration(file: string): Promise<number | null> {
	const handle = await fs.open(file, "r");
	try {
		const { size } = await handle.stat();
		const head = Buffer.alloc(Math.min(size, 4096));
		await handle.read(head, 0, head.length, 0);
		if (head.length < 12 || head.toString("latin1", 0, 4) !== "RIFF" || head.toString("latin1", 8, 12) !== "WAVE") return null;
		let byteRate = 0;
		for (let at = 12; at + 8 <= head.length;) {
			const id = head.toString("latin1", at, at + 4);
			const length = head.readUInt32LE(at + 4);
			if (id === "fmt " && at + 20 <= head.length) byteRate = head.readUInt32LE(at + 16);
			if (id === "data") return byteRate > 0 ? Math.min(length, size - at - 8) / byteRate : null;
			at += 8 + length + (length % 2);
		}
		return null;
	} finally {
		await handle.close();
	}
}

/**
 * POST `?projectId=&language=` with the sound of the editor's timeline as a WAV file: its words in
 * timeline seconds (see answerWords), for captions made with the service. `language` (2 or 3 letters)
 * replaces the one chosen in Setup for this request. The file is removed when the answer is sent.
 */
export async function handleTimelineWords(req: Request, { workspace, env = process.env, encode = ffmpegSpeechEncoder(env), fetchImpl = fetch }: WordsOptions): Promise<Response> {
	const config = hostedWordsConfig(env);
	if (!config) return Response.json({ error: WORDS_NOT_SET_UP }, { status: 409 });
	const url = new URL(req.url);
	const projectId = url.searchParams.get("projectId") ?? "";
	if (!ID.test(projectId)) return Response.json({ error: "projectId is needed" }, { status: 400 });
	const language = url.searchParams.get("language");
	if (language !== null && !WORDS_LANGUAGE.test(language)) return Response.json({ error: "language must be 2 or 3 lowercase letters, such as id" }, { status: 400 });
	const file = path.join(os.tmpdir(), `bopcut-timeline-${randomUUID()}.wav`);
	try {
		if (!await saveBody(req, file, MAX_TIMELINE_AUDIO_BYTES)) {
			return Response.json({ error: `The sound is too long to send: at most ${MAX_TIMELINE_AUDIO_BYTES / 1024 / 1024} MB.` }, { status: 413 });
		}
		const duration = await wavDuration(file);
		if (duration === null) return Response.json({ error: "Send the timeline's sound as a WAV file." }, { status: 400 });
		return await answerWords({ file, duration, projectId, name: "", workspace, config: language ? { ...config, language } : config, encode, fetchImpl, signal: req.signal });
	} finally {
		await fs.rm(file, { force: true }).catch(() => {});
	}
}
