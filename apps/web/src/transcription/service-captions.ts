// Captions made with the speech-to-text service (Captions panel): the timeline's sound goes to the
// server as a WAV file, and its words come back in timeline seconds with their own times, so each
// caption keeps the times of its words for word-by-word styles.
import type { SourceWord } from "@/media/words";
import type { SubtitleCue } from "@/subtitles/types";
import { DEFAULT_WORDS_PER_CAPTION, MIN_CAPTION_DURATION_SECONDS } from "./caption-defaults";

/** Mono 16-bit PCM WAV of `samples` (-1..1), what the server sends on to the service. */
export function encodeWav16(samples: Float32Array, sampleRate: number): Blob {
	const header = new ArrayBuffer(44);
	const view = new DataView(header);
	const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
	const bytes = samples.length * 2;
	text(0, "RIFF");
	view.setUint32(4, 36 + bytes, true);
	text(8, "WAVE");
	text(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, bytes, true);
	const pcm = new Int16Array(samples.length);
	for (let i = 0; i < samples.length; i++) {
		const value = Math.max(-1, Math.min(1, samples[i]));
		pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
	}
	return new Blob([header, pcm.buffer], { type: "audio/wav" });
}

/** A pause longer than this between words starts a new caption. */
export const CAPTION_PAUSE_SECONDS = 0.6;
const ENDS_SENTENCE = /[.!?…]["'”’)]*$/u;

/**
 * Captions from words: at most `wordsPerCue` words each, a new one after a pause or at the end of a
 * sentence. A caption shows from its first word to its last (at least `minDuration`, never into the next
 * one), and keeps its words' times, counted from its start.
 */
export function wordsToCues(words: readonly SourceWord[], { wordsPerCue = DEFAULT_WORDS_PER_CAPTION, pause = CAPTION_PAUSE_SECONDS, minDuration = MIN_CAPTION_DURATION_SECONDS }: {
	wordsPerCue?: number;
	pause?: number;
	minDuration?: number;
} = {}): SubtitleCue[] {
	// One word per token: a fix may have written two words into one.
	const tokens: SourceWord[] = [];
	for (const word of [...words].sort((a, b) => a.start - b.start)) {
		const parts = word.text.match(/\S+/gu) ?? [];
		const step = (word.end - word.start) / Math.max(1, parts.length);
		parts.forEach((text, index) => tokens.push({ text, start: word.start + step * index, end: word.start + step * (index + 1) }));
	}
	const groups: SourceWord[][] = [];
	let group: SourceWord[] = [];
	tokens.forEach((word, index) => {
		group.push(word);
		const next = tokens[index + 1];
		if (!next || group.length >= wordsPerCue || ENDS_SENTENCE.test(word.text) || next.start - word.end > pause) {
			groups.push(group);
			group = [];
		}
	});
	const round = (value: number) => Math.round(value * 1000) / 1000;
	return groups.map((cue, index) => {
		const start = cue[0].start;
		const last = cue[cue.length - 1].end;
		const next = groups[index + 1]?.[0].start ?? Infinity;
		const end = Math.max(Math.min(Math.max(last, start + minDuration), next), start + 0.05);
		const duration = round(end - start);
		let previous = 0;
		const timed = cue.map((word) => {
			const from = Math.max(round(word.start - start), previous);
			const to = Math.min(Math.max(round(word.end - start), from + 0.01), duration);
			previous = to;
			return { text: word.text, start: from, end: to };
		});
		return { text: cue.map((word) => word.text).join(" "), startTime: round(start), duration, words: timed };
	});
}

/** The words of the timeline's sound from the service, in timeline seconds; throws the server's error. */
export async function requestTimelineWords({ projectId, audio, language, signal }: {
	projectId: string;
	audio: Blob;
	/** A language for this request instead of the one chosen in Accounts. */
	language?: string;
	signal?: AbortSignal;
}): Promise<SourceWord[]> {
	const query = new URLSearchParams({ projectId, ...(language && { language }) });
	const response = await fetch(`/api/agent/words/timeline?${query}`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: audio, signal });
	const answer = (await response.json().catch(() => null)) as { words?: SourceWord[]; error?: string } | null;
	if (!response.ok || !Array.isArray(answer?.words)) throw new Error(answer?.error ?? `The speech-to-text service answered ${response.status}.`);
	return answer.words;
}

/** Whether the server has a speech-to-text service set up; false when it cannot be asked. */
export async function serviceAvailable(signal?: AbortSignal): Promise<boolean> {
	try {
		const response = await fetch("/api/agent/words", { cache: "no-store", signal });
		return response.ok && ((await response.json()) as { available?: unknown }).available === true;
	} catch {
		return false;
	}
}
