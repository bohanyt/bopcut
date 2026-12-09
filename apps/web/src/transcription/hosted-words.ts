// Word timings from a hosted speech-to-text service (pure parts, shared by the server and tests).
import { MAX_WORD_LENGTH, type SourceWord } from "@/media/words";
import { scriptLines } from "@/agent/script-lines";

/** Whisper reads at most about 224 tokens of prompt; a few lines of a script fit in this many characters. */
export const MAX_PROMPT_CHARS = 700;

/**
 * The words of a `verbose_json` transcription with word timestamps (`words: [{word, start, end}]`), in
 * seconds of the file sent, rounded to 10 ms. Words without text are left out; null when there is no list.
 */
export function parseHostedWords(json: unknown): SourceWord[] | null {
	const list = (json as { words?: unknown } | null)?.words;
	if (!Array.isArray(list)) return null;
	const words: SourceWord[] = [];
	for (const entry of list) {
		const { word, start, end } = (entry ?? {}) as { word?: unknown; start?: unknown; end?: unknown };
		if (typeof word !== "string" || typeof start !== "number" || typeof end !== "number") continue;
		const text = word.trim().slice(0, MAX_WORD_LENGTH);
		if (!text || !Number.isFinite(start) || !Number.isFinite(end) || start < 0) continue;
		const from = Math.round(start * 100) / 100;
		words.push({ text, start: from, end: Math.max(from, Math.round(end * 100) / 100) });
	}
	return words.sort((a, b) => a.start - b.start);
}

/** Whisper's own test for a segment with no speech in it: silence likely, and its words unsure. */
const NO_SPEECH_PROB = 0.6;
const UNSURE_LOGPROB = -1;

/**
 * The words of a `verbose_json` answer that lie in a segment the model heard no speech in: one it rates
 * as likely silent (`no_speech_prob` above 0.6) and whose words it is unsure of (`avg_logprob` below
 * -1), the test Whisper itself skips segments by. Over music or noise it writes made-up lines there,
 * which a pause in the sound does not show. A word goes by its middle. Without segments, none are.
 */
export function dropNoSpeechWords(words: SourceWord[], json: unknown): { words: SourceWord[]; dropped: number } {
	const list = (json as { segments?: unknown } | null)?.segments;
	if (!Array.isArray(list)) return { words, dropped: 0 };
	const spans: [number, number][] = [];
	for (const segment of list) {
		const { start, end, no_speech_prob: silent, avg_logprob: sure } = (segment ?? {}) as Record<string, unknown>;
		if (typeof start !== "number" || typeof end !== "number" || typeof silent !== "number" || typeof sure !== "number") continue;
		if (silent > NO_SPEECH_PROB && sure < UNSURE_LOGPROB) spans.push([start, end]);
	}
	const kept = words.filter((word) => !spans.some(([from, to]) => (word.start + word.end) / 2 >= from && (word.start + word.end) / 2 < to));
	return { words: kept, dropped: words.length - kept.length };
}

/** The script line codes in a take's name: `Voice 3 · A03–A05` -> ["A03", "A05"], `Voice 3 · A03` -> ["A03", "A03"]. */
export function takeLineCodes(name: string): [string, string] | null {
	const match = /·\s*([A-Za-z]{1,4}\d{1,4}[a-z]?)(?:\s*[–-]\s*([A-Za-z]{1,4}\d{1,4}[a-z]?))?\s*$/.exec(name);
	if (!match) return null;
	return [match[1].toUpperCase(), (match[2] ?? match[1]).toUpperCase()];
}

/**
 * A prompt that tells the recogniser what is being said, so names and terms come out spelled as in the
 * script: the lines the take's name covers (and the next one, a take often runs on), else the start of
 * the script. Undefined without a script.
 */
export function takeScriptPrompt(takeName: string, script: string | null, limit = MAX_PROMPT_CHARS): string | undefined {
	if (!script) return undefined;
	const lines = scriptLines(script);
	if (!lines.length) return undefined;
	const codes = takeLineCodes(takeName);
	let chosen = lines;
	if (codes) {
		const first = lines.findIndex((line) => line.code === codes[0]);
		const last = lines.findIndex((line) => line.code === codes[1]);
		if (first >= 0 && last >= first) chosen = lines.slice(first, last + 2);
	}
	const text = chosen.map((line) => line.text).join(" ").replace(/\s+/g, " ").trim();
	if (!text) return undefined;
	if (text.length <= limit) return text;
	const cut = text.slice(0, limit);
	return cut.slice(0, Math.max(cut.lastIndexOf(" "), limit / 2)).trim() || undefined;
}

/** A pause in the recording, in seconds: [start, end]. */
export type Silence = [number, number];

/** `silence_start: 3.89` / `silence_end: 4.54` lines of ffmpeg's silencedetect, as pauses. */
export function parseSilences(log: string): Silence[] {
	const silences: Silence[] = [];
	let start: number | null = null;
	for (const match of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
		const value = Math.max(0, Number(match[2]));
		if (match[1] === "start") start = value;
		else if (start !== null) {
			silences.push([start, value]);
			start = null;
		}
	}
	return silences;
}

/**
 * Recognisers often stretch a word over the pause after it (or start it early, inside the pause before).
 * A word that runs into a pause lasting until the next word ends where the pause starts; a word that
 * starts inside a pause after the previous word starts where the pause ends. Cuts in a pause then no
 * longer read as cuts inside a word.
 */
/** How far inside a pause a word must lie, from the voice on both sides, to count as made up. */
export const MADE_UP_MARGIN = 0.5;

/**
 * Recognisers make up words on silence ("Terima kasih." at the end of a quiet take). A word that lies
 * inside a pause, at least `margin` seconds from where the voice stops before it and starts again
 * after it, was not said: it is left out. Words near a pause's edges stay, since their times can be
 * a little off (refineWordEdges moves them).
 */
export function dropMadeUpWords(words: SourceWord[], silences: readonly Silence[], margin = MADE_UP_MARGIN): { words: SourceWord[]; dropped: number } {
	const kept = words.filter((word) => !silences.some(([from, to]) => from <= word.start - margin && to >= word.end + margin));
	return { words: kept, dropped: words.length - kept.length };
}

export function refineWordEdges(words: SourceWord[], silences: Silence[]): SourceWord[] {
	const MIN_WORD = 0.05;
	const refined: SourceWord[] = [];
	words.forEach((word, index) => {
		let { start, end } = word;
		const next = words[index + 1];
		const previous = refined[index - 1];
		for (const [from, to] of silences) {
			// The pause after the word: it starts inside the word and lasts until the next word.
			if (from > start + MIN_WORD && from < end && (!next || to >= next.start - 0.1)) end = Math.min(end, from);
			// The pause before the word: it covers the word's start and comes after the previous word.
			if (to > start && to < end - MIN_WORD && from <= start + 0.02 && (!previous || from >= previous.end - 0.1)) start = Math.max(start, to);
		}
		refined.push(start === word.start && end === word.end ? word : { ...word, start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 });
	});
	return refined;
}
