// What is said in an online video (#205). Its own captions are read when it has them. A live stream that is
// still running has none, so the part asked for is heard by the speech-to-text service, as is a part of a video
// without captions; that needs a key (Setup). Nothing is stored: the words heard are kept in memory for a
// while, so reading on in a stream only sends what is new. Server only.
import { wordLines } from "@/media/find-moments/lines";
import type { SourceWord } from "@/media/words";
import { CHAT_LATER, readChat } from "@/retrieval/chat";
import { busyMoments, type ChatMessage } from "@/retrieval/chat-moments";
import { knownLive, lastSeconds } from "@/retrieval/live";
import { assertPublicUrl } from "@/retrieval/net";
import { withToolScratch } from "@/retrieval/process";
import { downloadSection, isPlaylistOnly, type Probe, type RetrievalDeps } from "@/retrieval/server";
import { RetrievalError } from "@/retrieval/server-errors";
import { isHttpUrl, parseTime } from "@/retrieval/time";
import type { Cue } from "@/retrieval/transcript-cues";
import { captionLanguage, cuesIn, getTranscript, NoCaptions, StillLive, type Transcript, type TranscriptRequest } from "@/retrieval/transcript";
import { addHeard, type Heard, partsToHear, type Span, wordsIn } from "./heard-spans";
import { ffmpegSpeechEncoder, type HostedWordsConfig, hostedWordsConfig, hearWords, type WordsOptions } from "./hosted-words-server";

export type LinkTranscriptRequest = TranscriptRequest & { /** The last seconds of a running stream, in place of a range. */ last?: number; /** Whose glossary spells the names. */ projectId?: string; /** Its live chat, in place of what is said: the busiest moments, or the messages of a range. */ chat?: true };
/** Of the live chat, a cue is a busy moment: how many people wrote, and how many times more than usual. */
type LinkCue = Cue & { people?: number; times?: number };
export type LinkTranscript = Omit<Transcript, "origin" | "language" | "cues"> & { cues: LinkCue[]; origin: Transcript["origin"] | "heard" | "chat"; language?: string; /** The stream is still running. */ live?: true };
type Deps = Omit<RetrievalDeps, "signal"> & Pick<WordsOptions, "workspace" | "encode"> & { signal: AbortSignal; /** For the speech-to-text service, in tests. */ hearImpl?: typeof fetch; progress?: (stage: string) => void };

/** Of a running stream, when no part is named. */
export const USUAL_LAST = 600;
/** Heard in one go at most: the service is paid or limited by the length of the sound. */
export const MAX_HEARD_SECONDS = 3600;
export const NEEDS_KEY = "A live stream has no captions while it runs. To read what is said in it, paste a speech-to-text key of Groq, OpenRouter or Google in the Setup tab of the home page.";

const KEPT_LINKS = 8;
const KEPT_MS = 2 * 3600 * 1000;
/** What was heard, by link and language. */
const kept = new Map<string, { at: number; heard: Heard; source: Transcript["source"] }>();
/** The captions read last, by link and language: searching them, or reading on, asks the site nothing again. */
const captions = new Map<string, { at: number; transcript: Transcript }>();
const CAPTIONS_MS = 20 * 60 * 1000;
/** The chats read last: a long one takes minutes to read. */
const chats = new Map<string, { at: number; source: Transcript["source"]; messages: ChatMessage[] }>();
/** One at a time for each link, so two readers of a stream do not both pay for the same words. */
const turns = new Map<string, Promise<unknown>>();

function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
	const turn = (turns.get(key) ?? Promise.resolve()).then(work, work);
	turns.set(key, turn);
	const done = () => {
		if (turns.get(key) === turn) turns.delete(key);
	};
	turn.then(done, done);
	return turn;
}

function keep<T>(entries: Map<string, T & { at: number }>, key: string, entry: T, forMs: number) {
	entries.delete(key);
	entries.set(key, { ...entry, at: Date.now() });
	for (const [oldest, { at }] of entries) {
		if (entries.size <= KEPT_LINKS && Date.now() - at < forMs) break;
		entries.delete(oldest);
	}
}

/** The video's own captions, all of them. */
function readCaptions({ url, language }: Pick<TranscriptRequest, "url" | "language">, deps: Deps): Promise<Transcript> {
	const key = JSON.stringify([url, language ?? ""]);
	return inTurn(key, async () => {
		const found = captions.get(key);
		if (found && Date.now() - found.at < CAPTIONS_MS) return found.transcript;
		const transcript = await getTranscript({ url, language }, deps);
		keep(captions, key, { transcript }, CAPTIONS_MS);
		return transcript;
	});
}

const sourceOf = (info: Probe, url: string): Transcript["source"] => ({
	id: [info.extractor_key?.toLowerCase(), info.id].filter(Boolean).join("-") || url,
	pageUrl: isHttpUrl(info.webpage_url) ? info.webpage_url : url, title: info.title,
	duration: typeof info.duration === "number" && info.duration > 0 ? info.duration : undefined,
});

/** The words of `wanted`, hearing only what was not heard before. */
async function hear({ url, wanted, config, projectId }: { url: string; wanted: Span; config: HostedWordsConfig; projectId?: string }, deps: Deps) {
	const key = JSON.stringify([url, config.language ?? "", projectId ?? ""]);
	return inTurn(key, async () => {
		for (const missing of partsToHear(kept.get(key)?.heard ?? { spans: [], words: [] }, wanted)) {
			const { start, end } = missing.hear;
			await withToolScratch(deps.signal, deps.filesRoot, async (dir, signal) => {
				deps.progress?.("fetching the sound");
				const { file, info } = await downloadSection({ url, start, end, audioOnly: true }, dir, signal, deps);
				deps.progress?.("hearing what is said");
				const { words } = await hearWords({
					file, duration: end - start, projectId, workspace: deps.workspace, config, signal,
					encode: deps.encode ?? ffmpegSpeechEncoder(deps.env), fetchImpl: deps.hearImpl ?? fetch,
				}).catch((error: unknown) => {
					throw error instanceof RetrievalError ? error : new RetrievalError(error instanceof Error ? error.message : String(error));
				});
				const round = (seconds: number) => Math.round(seconds * 100) / 100;
				const placed = words.map((word) => ({ ...word, start: round(word.start + start), end: round(word.end + start) }));
				const before = kept.get(key);
				keep(kept, key, { heard: addHeard(before?.heard ?? { spans: [], words: [] }, missing, placed), source: before?.source ?? sourceOf(info, url) }, KEPT_MS);
			}, deps.workspace);
		}
		const { heard, source } = kept.get(key)!;
		return { source, words: wordsIn(heard.words, wanted) };
	});
}

/** The live chat of a stream that is over: its busiest moments, or every message of `range`. */
async function linkChat(url: string, range: Span | undefined, deps: Deps): Promise<LinkTranscript> {
	const key = JSON.stringify(["chat", url]);
	const { source, messages } = await inTurn(key, async () => {
		const found = chats.get(key);
		if (found && Date.now() - found.at < KEPT_MS) return found;
		const read = await readChat(url, deps);
		const entry = { source: sourceOf(read.info, url), messages: read.messages };
		keep(chats, key, entry, KEPT_MS);
		return entry;
	});
	const cues = range ? messages.filter(({ at }) => at >= range.start && at < range.end).map(({ at, text }) => ({ start: at, end: at, text })) : busyMoments(messages);
	const end = source.duration ?? messages[messages.length - 1].at;
	return { source, origin: "chat", coverage: [range ? { start: range.start, end: Math.min(range.end, end) } : { start: 0, end }], cues, warnings: [] };
}

/** Words as the cues a caption track has: a line for each phrase. */
const cuesOf = (words: SourceWord[]) => wordLines(words).map(({ first, last, start, end }) => {
	const said = words.slice(first, last + 1);
	return { text: said.map(({ text }) => text.trim()).join(" "), start, end, words: said };
});

/** What is said in the video at `url`, in its own seconds: all of its captions or those in `range`, or what is heard of a stream. */
export async function linkTranscript(request: LinkTranscriptRequest, deps: Deps): Promise<LinkTranscript> {
	const { url, language, range, last, projectId } = request;
	if (request.chat) {
		if (knownLive(url)) throw new RetrievalError(CHAT_LATER);
		return linkChat(url, range, deps);
	}
	let live = last !== undefined || !!knownLive(url);
	if (!live) {
		try {
			const read = await readCaptions({ url, language }, deps);
			return range ? { ...read, cues: cuesIn(read.cues, range) } : read;
		} catch (error) {
			live = error instanceof StillLive;
			// Without captions, a part can be heard; the whole of a long video is not sent anywhere unasked.
			if (!live && !(error instanceof NoCaptions && range && range.end !== Infinity && hostedWordsConfig(deps.env))) throw error;
		}
	}
	const config = hostedWordsConfig(deps.env);
	if (!config) throw new RetrievalError(NEEDS_KEY);
	await assertPublicUrl(url, deps.env, undefined, deps.signal);
	const latest = range && range.end !== Infinity ? null : await lastSeconds(url, last ?? (range ? Infinity : USUAL_LAST), deps);
	const wanted = range && latest ? { start: range.start, end: latest.end } : range ?? latest;
	if (!wanted) throw new RetrievalError("last needs a live stream that is still running; give start and end");
	if (wanted.end - wanted.start > MAX_HEARD_SECONDS) throw new RetrievalError("At most an hour can be heard at once. Pass a shorter part.");
	const spoken = language?.split(/[-_]/)[0].toLowerCase() ?? config.language;
	const { source, words } = await hear({ url, wanted, config: { ...config, language: spoken }, projectId }, deps);
	return { source, ...(spoken && { language: spoken }), origin: "heard", ...(live && { live }), coverage: [wanted], cues: cuesOf(words), warnings: [] };
}

/**
 * POST /api/agent/link-transcript `{url, start?, end?, last?, language?, projectId?, chat?}`: what is said in an online
 * video or a running stream (see linkTranscript), or `{error}`.
 */
export async function handleLinkTranscript(body: unknown, deps: Deps): Promise<{ status: number; body: unknown }> {
	const request = linkTranscriptRequest(body);
	if ("error" in request) return { status: 400, body: request };
	try {
		return { status: 200, body: await linkTranscript(request, deps) };
	} catch (error) {
		if (!(error instanceof RetrievalError)) throw error;
		return { status: deps.signal.aborted ? 499 : error.message === NEEDS_KEY ? 409 : 502, body: { error: error.message } };
	}
}

/** A request from outside, checked; times may be seconds or 1:02:03. */
export function linkTranscriptRequest(body: unknown): LinkTranscriptRequest | { error: string } {
	const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const given = (value: unknown) => value !== undefined && value !== null && value !== "";
	const time = (value: unknown) => (typeof value === "string" || typeof value === "number" ? parseTime(value) : Number.NaN);
	const url = typeof input.url === "string" ? input.url.trim() : "";
	if (!isHttpUrl(url) || url.length > 2000) return { error: "url must be an http(s) link" };
	if (isPlaylistOnly(url)) return { error: "this is a playlist link; use the link of one video" };
	if (given(input.language) && !(typeof input.language === "string" && captionLanguage.test(input.language))) return { error: "language must be a code such as id or en" };
	if (given(input.projectId) && !(typeof input.projectId === "string" && /^[\w-]{1,128}$/.test(input.projectId))) return { error: "Invalid projectId" };
	const ranged = given(input.start) || given(input.end);
	if (given(input.last) && ranged) return { error: "give last, or start and end" };
	if (given(input.chat) && typeof input.chat !== "boolean") return { error: "chat must be true or false" };
	if (input.chat === true && given(input.last)) return { error: "last is for what is said; for the chat give start and end, or neither" };
	const last = given(input.last) ? time(input.last) : undefined;
	if (last !== undefined && !(last >= 1 && last <= MAX_HEARD_SECONDS)) return { error: "last must be a time from 1 second to an hour" };
	// Without an end: to the end of the video, or as far as the stream is.
	const range = ranged ? { start: given(input.start) ? time(input.start) : 0, end: given(input.end) ? time(input.end) : Infinity } : undefined;
	if (range && !(range.start >= 0 && range.end > range.start)) return { error: "end must be after start" };
	return {
		url, ...(input.chat === true && { chat: true as const }), ...(range && { range }), ...(last !== undefined && { last }),
		...(given(input.language) && { language: input.language as string }), ...(given(input.projectId) && { projectId: input.projectId as string }),
	};
}

/** Each word with its time; a caption without word times has them spread evenly over it. */
export const transcriptWords = ({ cues }: Pick<LinkTranscript, "cues">): SourceWord[] => cues.flatMap(({ text, start, end, words }) => {
	if (words?.length) return words;
	const said = text.split(/\s+/).filter(Boolean), each = (end - start) / said.length;
	return said.map((word, index) => ({ text: word, start: start + index * each, end: start + (index + 1) * each }));
});

/** For tests: forgets what was read and heard. */
export function forgetLinks() {
	kept.clear();
	captions.clear();
	chats.clear();
}
