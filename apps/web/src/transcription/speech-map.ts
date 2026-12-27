// Where in a recording somebody speaks, so that the speech model writes nothing down for music or game sound.
// Over sound without speech, Whisper makes up whole sentences; but asked about that sound alone, its first answer
// says how sure it is that nobody speaks (#5). Pure: the caller asks the model.
import { DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "./audio";
import type { Span } from "./heard-spans";
import type { TranscriptionSegment } from "./types";

/**
 * From this chance of "nobody speaks" in a piece, nobody does. In 2 seconds of music alone the small and tiny
 * models gave 0.81 to 0.95. Speech gave the small one at most 0.66, over a game or under music twice as loud too.
 */
export const NOBODY = 0.7;
/** Below this chance a window has speech for sure; from it on, its pieces decide. Music alone mostly gave 0.5 to 0.85, one word under it 0.45 at most, and busy speech up to 0.81. */
export const UNSURE = 0.49;
/** Seconds asked about at once. The model takes as long for 1 second as for 30. */
export const WINDOW = 10;
/** Seconds of a piece: of a window that may have no speech, and at the edge of speech, inwards, to find where it starts and stops. */
export const PIECE = 2;
/** Seconds kept beside speech: a word may begin just before the piece it is heard in. */
const BESIDE = 0.5;
/** A recording is silent where no moment is louder than this (-60 dB). */
const SILENT = 0.001;
/** Seconds of one moment, for how loud it is. */
const MOMENT = 0.05;
/** A pause between words is this much quieter than the speech (-35 dB), for at most this many moments, and there are a few of them. */
const PAUSE = 0.018;
const LONGEST_PAUSE = 20;
const PAUSES = 3;

/** `alone`: a voice with nothing under it. */
type Window = Span & { spoken: boolean; alone: boolean };

/** How loud each moment is. */
function loudness(audio: Float32Array, rate: number): number[] {
	const size = Math.max(1, Math.round(MOMENT * rate));
	const moments: number[] = [];
	for (let at = 0; at < audio.length; at += size) {
		const end = Math.min(audio.length, at + size);
		let power = 0;
		for (let i = at; i < end; i++) power += audio[i] ** 2;
		moments.push(Math.sqrt(power / (end - at)));
	}
	return moments;
}

/** Whether the sound goes almost silent between words, as a voice does with nothing under it: no need to ask the model. */
function voiceAlone(moments: number[]): boolean {
	const loud = moments.toSorted((a, b) => a - b)[Math.floor(moments.length * 0.9)] ?? 0;
	let pauses = 0;
	let quiet = 0;
	for (const [i, moment] of moments.entries()) {
		if (moment < loud * PAUSE) quiet++;
		if (moment >= loud * PAUSE || i === moments.length - 1) {
			// Two moments at least: a drum also has a quiet moment before the next hit.
			if (quiet >= 2 && quiet <= LONGEST_PAUSE) pauses++;
			quiet = 0;
		}
	}
	return pauses >= PAUSES;
}

/**
 * The parts of the recording in which somebody speaks, in seconds, in order. `nobody` is the model's chance that
 * nobody speaks in a sound; it is not asked about silence and about a voice with nothing under it.
 */
export async function speechSpans({ audio, nobody, rate = DEFAULT_TRANSCRIPTION_SAMPLE_RATE, onWindow }: {
	audio: Float32Array;
	nobody: (sound: Float32Array) => Promise<number>;
	rate?: number;
	/** The share of the recording asked about, from 0 to 1. */
	onWindow?: (share: number) => void;
}): Promise<Span[]> {
	const length = audio.length / rate;
	const between = (start: number, end: number) => audio.subarray(Math.round(start * rate), Math.round(end * rate));
	const asked = new Map<number, Promise<number>>();
	const spokenIn = async ({ start, end }: Span) => {
		const known = asked.get(start) ?? nobody(between(start, end));
		asked.set(start, known);
		return !((await known) >= NOBODY);
	};
	const windows: Window[] = [];
	for (let start = 0; start < length; start += WINDOW) {
		// A short rest is heard with the last window: a second alone says little.
		const end = length - start < WINDOW + PIECE ? length : start + WINDOW;
		const sound = between(start, end);
		const moments = loudness(sound, rate);
		const silent = moments.every((moment) => moment < SILENT);
		const alone = !silent && voiceAlone(moments);
		let spoken = alone || (!silent && !((await nobody(sound)) >= UNSURE));
		if (!spoken && !silent) {
			for (const piece of piecesOf({ start, end })) if ((spoken = await spokenIn(piece))) break;
		}
		windows.push({ start, end, alone, spoken });
		onWindow?.(end / length);
		if (end === length) break;
	}
	// Then, from both ends of each run of windows with speech, piece by piece inwards to where it is heard.
	const spans: Span[] = [];
	for (let first = 0; first < windows.length; first++) {
		if (!windows[first].spoken) continue;
		let last = first;
		while (windows[last + 1]?.spoken) last++;
		const start = Math.max(0, (await speechEdge(windows[first], spokenIn)) - BESIDE);
		const end = Math.min(length, (await speechEdge(windows[last], spokenIn, true)) + BESIDE);
		const before = spans.at(-1);
		if (before && start <= before.end) before.end = end;
		else spans.push({ start, end });
		first = last;
	}
	return spans;
}

/** The pieces of a window. A rest under half a piece is heard with the piece before it. */
function piecesOf({ start, end }: Span): Span[] {
	const count = Math.max(1, Math.round((end - start) / PIECE));
	return Array.from({ length: count }, (_, i) => ({ start: start + i * PIECE, end: i === count - 1 ? end : start + (i + 1) * PIECE }));
}

/**
 * Where speech is first heard in a window, from its start or, `backwards`, from its end. A short word cut in two by
 * the pieces, seconds away from the other speech, is lost here.
 */
async function speechEdge(window: Window, spokenIn: (piece: Span) => Promise<boolean>, backwards = false): Promise<number> {
	const edge = (span: Span) => (backwards ? span.end : span.start);
	const pieces = window.alone ? [] : piecesOf(window);
	for (const piece of backwards ? pieces.toReversed() : pieces) if (await spokenIn(piece)) return edge(piece);
	// Heard in the window but in none of its pieces: a word cut in two by them. All of it stays.
	return edge(window);
}

/**
 * What was heard in one span, at its time in the recording and not outside the span: the model rounds, and lets
 * its last sentence go on past the end.
 */
export function segmentsAt(segments: readonly TranscriptionSegment[], { start, end }: Span): TranscriptionSegment[] {
	return segments.flatMap((segment) => {
		const at = { ...segment, start: start + segment.start, end: Math.min(end, start + segment.end) };
		return at.start < end ? [at] : [];
	});
}

/** `<|notimestamps|>` in the version 3 models, which have one language more than those before. */
const NO_TIMES_V3 = 50364;

/**
 * The token that says nobody speaks: the one before `<|notimestamps|>` in every Whisper model. Null for the
 * version 3 models, which give it no chance over any sound, music included.
 */
export function nobodyToken(noTimestamps: number | null | undefined): number | null {
	return noTimestamps && noTimestamps !== NO_TIMES_V3 ? noTimestamps - 1 : null;
}

/** The chance of one token among all of a model's first answer. */
export function chanceOf(scores: ArrayLike<number>, token: number): number {
	let best = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < scores.length; i++) best = Math.max(best, scores[i]);
	let sum = 0;
	for (let i = 0; i < scores.length; i++) sum += Math.exp(scores[i] - best);
	return Math.exp(scores[token] - best) / sum;
}
