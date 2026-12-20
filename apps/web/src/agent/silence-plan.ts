import { speedCurve } from "@/retime/curve";
import type { Silence } from "@/transcription/hosted-words";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import type { TranscriptClip } from "./packed-transcript";

export type SilenceOptions = {
	/** A pause between words is cut when it is at least this long (seconds). */
	minGap: number;
	/** Kept after the last word before a cut and before the first word after it (seconds). */
	pad: number;
	/** Also cut filler words ("eh", "umm") together with the pauses around them. */
	fillers: boolean;
	/** Cut the silence before the first word. */
	lead: boolean;
	/** Cut the silence after the last word. Off by default: endings often hold music or an end card. */
	tail: boolean;
	/** Media (names or IDs) without words that may be cut through, for example a music bed. */
	ignoreMedia: string[];
};

export const DEFAULT_SILENCE_OPTIONS: SilenceOptions = { minGap: 0.4, pad: 0.08, fillers: true, lead: true, tail: false, ignoreMedia: [] };

type Kind = "lead" | "gap" | "filler" | "tail";
type Span = { start: number; end: number };
export type SilenceCut = Span & { seconds: number; kind: Kind; after?: string; before?: string; fillers?: string[] };
export type SkippedSilence = Span & { kind: Kind; clips: string[] };
/** A planned cut that held voice the words did not: `voice` was kept out of it, and `cuts` pieces of it stay. */
export type VoicedSilence = Span & { kind: Kind; after?: string; before?: string; voice: [number, number][]; cuts: number };

/** Voice inside a cut, in seconds of its source: shorter than this in its middle is a click, not speech. Edges count at any length. */
const MIN_VOICE = 0.05;
/** Kept on either side of voice found inside a cut (seconds). */
const VOICE_GUARD = 0.03;
/** What is left of a cut around voice is cut only when at least this long (seconds). */
const MIN_PIECE = 0.1;

/** Hesitation sounds only, so real words are never taken for fillers (English and Indonesian). */
const FILLER = /^(?:e+h+|e+h+m+|e+m{2,}|u+h+|u+m+|u+h+m+|h+m+|e+r+m+|a+h+m+)$/;

export function isFiller(text: string) {
	return FILLER.test(text.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""));
}

function subtract(span: Span, blocks: Span[]): Span[] {
	let pieces = [span];
	for (const block of blocks) {
		pieces = pieces.flatMap((piece) => block.end <= piece.start || block.start >= piece.end ? [piece] : [
			...(block.start > piece.start ? [{ start: piece.start, end: block.start }] : []),
			...(block.end < piece.end ? [{ start: block.end, end: piece.end }] : []),
		]);
	}
	return pieces;
}

/**
 * Whether silencedetect heard this recording's pauses. Over a loud floor (music under the voice, room
 * noise) it finds next to none, and its "voice" is everywhere: such a file is not checked. With three or
 * more longer gaps between the words, most of them must be mostly quiet (a breath may split the quiet);
 * with fewer (words given back to back), at least a twentieth of the speech must be.
 */
export function pausesHeard(words: readonly { start: number; end: number }[], pauses: readonly Silence[]): boolean {
	const quietIn = (span: Span) => pauses.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, span.end) - Math.max(from, span.start)), 0);
	const gaps: Span[] = [];
	for (let index = 1; index < words.length; index++) {
		const start = words[index - 1].end, end = words[index].start;
		if (end - start >= 0.3) gaps.push({ start, end });
	}
	if (gaps.length >= 3) return gaps.filter((gap) => quietIn(gap) >= (gap.end - gap.start) / 2).length >= gaps.length / 2;
	if (!words.length) return true;
	const speech = { start: Math.min(...words.map((word) => word.start)), end: Math.max(...words.map((word) => word.end)) };
	return quietIn(speech) >= (speech.end - speech.start) / 20;
}

/**
 * Cuts for dead air and filler words on the root timeline, from the words stored with the media.
 * Every clip that plays sound without stored words blocks cuts over its time, unless its media is
 * ignored, so untranscribed speech is never cut. With `pauses` (each media's pauses in its source, as
 * silencedetect heard them), voice inside a planned cut that no word covers stays: the cut is shrunk or
 * split around it, or dropped, and listed under `onVoice`. Filler words inside a cut are cut as planned.
 * The ops run from the last cut to the first, so the times of earlier cuts stay valid while later parts
 * of the timeline move up.
 */
export function planSilenceCuts({ clips, duration, fps, options = DEFAULT_SILENCE_OPTIONS, pauses }: {
	clips: TranscriptClip[]; duration: number; fps: number; options?: SilenceOptions; pauses?: ReadonlyMap<string, readonly Silence[]>;
}) {
	const ignored = new Set(options.ignoreMedia);
	const isIgnored = (clip: TranscriptClip) => ignored.has(clip.media) || (!!clip.mediaId && ignored.has(clip.mediaId));
	const unknown = clips.filter((clip) => !clip.known && !isIgnored(clip));
	const words = clips.filter((clip) => clip.known && !isIgnored(clip))
		.flatMap((clip) => clip.phrases.flatMap((phrase) => phrase.words ?? [phrase]))
		.map((word) => ({ start: word.start, end: word.end, text: word.text, filler: options.fillers && isFiller(word.text) }))
		.sort((a, b) => a.start - b.start || a.end - b.end);
	const speech: (Span & { first: string; last: string })[] = [];
	for (const word of words.filter((entry) => !entry.filler)) {
		const previous = speech.at(-1);
		if (previous && word.start <= previous.end) {
			if (word.end > previous.end) Object.assign(previous, { end: word.end, last: word.text });
		} else speech.push({ start: word.start, end: word.end, first: word.text, last: word.text });
	}

	const candidates: (Span & { kind: Kind; after?: string; before?: string })[] = [];
	const fillerWords = (from: number, to: number) => words.filter((word) => word.filler && word.start >= from && word.end <= to);
	const fillersIn = (from: number, to: number) => fillerWords(from, to).map((word) => word.text);
	// The pad keeps air next to real words, but never keeps part of a filler: a filler that sits
	// closer to a word than the pad is cut up to that word's edge.
	const span = (from: number, to: number) => {
		const fillers = fillerWords(from, to);
		const start = Math.min(from + options.pad, fillers[0]?.start ?? Infinity);
		const end = Math.max(to - options.pad, fillers.at(-1)?.end ?? -Infinity);
		return { start: Math.max(from, start), end: Math.min(to, end), filler: fillers.length > 0 };
	};
	if (speech.length) {
		const [first] = speech, last = speech.at(-1)!;
		if (options.lead) {
			const { end } = span(-options.pad, first.start);
			candidates.push({ start: 0, end, kind: "lead", before: first.first });
		}
		speech.slice(1).forEach((next, index) => {
			const previous = speech[index];
			const { start, end, filler } = span(previous.end, next.start);
			if (!filler && next.start - previous.end < options.minGap) return;
			candidates.push({ start, end, kind: filler ? "filler" : "gap", after: previous.last, before: next.first });
		});
		if (options.tail) {
			const { start } = span(last.end, duration + options.pad);
			candidates.push({ start, end: duration, kind: "tail", after: last.last });
		}
	}

	// Clips whose sound was heard: their media's pauses, mapped onto the timeline through the clip's trim and speed.
	const heard = clips.filter((clip) => clip.known && !isIgnored(clip) && clip.mediaId && pauses?.has(clip.mediaId) && clip.end > clip.start)
		.map((clip) => {
			const speed = speedCurve({ retime: clip.retime ?? { rate: (clip.sourceEnd - clip.sourceStart) / (clip.end - clip.start) }, trimStart: clip.sourceStart, unit: TICKS_PER_SECOND });
			const toTimeline = (seconds: number) => clip.start + speed.clipAt(seconds - clip.sourceStart);
			const quiet: Span[] = pauses!.get(clip.mediaId!)!.map(([from, to]) => {
				const [a, b] = [toTimeline(from), toTimeline(to)];
				return { start: Math.min(a, b), end: Math.max(a, b) };
			});
			const fillers: Span[] = options.fillers ? clip.phrases.flatMap((phrase) => phrase.words ?? [phrase])
				.filter((word) => isFiller(word.text)).map((word) => ({ start: word.start, end: word.end })) : [];
			return { start: clip.start, end: clip.end, speed, allowed: [...quiet, ...fillers] };
		});
	/** Voice in [from, to) that no pause and no filler word covers, earliest first. A click is short in the source, whatever the speed. */
	const voiceIn = (from: number, to: number): Span[] => heard
		.filter((clip) => clip.start < to && clip.end > from)
		.flatMap((clip) => subtract({ start: Math.max(from, clip.start), end: Math.min(to, clip.end) }, clip.allowed)
			.filter((voice) => clip.speed.sourceAt(voice.end - clip.start) - clip.speed.sourceAt(voice.start - clip.start) >= MIN_VOICE || voice.start <= from + 1e-6 || voice.end >= to - 1e-6))
		.sort((a, b) => a.start - b.start);

	const blocks = unknown.map((clip) => ({ start: clip.start, end: clip.end, name: clip.name }));
	const cuts: SilenceCut[] = [];
	const skipped: SkippedSilence[] = [];
	const onVoice: VoicedSilence[] = [];
	const frame = (seconds: number) => seconds * fps;
	const ms = (seconds: number) => Math.round(seconds * 1000) / 1000;
	for (const candidate of candidates) {
		const blockers = blocks.filter((block) => block.start < candidate.end && block.end > candidate.start);
		if (blockers.length && candidate.end > candidate.start) {
			skipped.push({ start: candidate.start, end: candidate.end, kind: candidate.kind, clips: [...new Set(blockers.map((block) => block.name))] });
		}
		const pieces = subtract(candidate, blockers).flatMap((piece) => {
			const voice = piece.end > piece.start ? voiceIn(piece.start, piece.end) : [];
			if (!voice.length) return [piece];
			const kept = subtract(piece, voice.map((span) => ({ start: span.start - VOICE_GUARD, end: span.end + VOICE_GUARD })))
				.filter((rest) => rest.end - rest.start >= MIN_PIECE);
			onVoice.push({ start: ms(piece.start), end: ms(piece.end), kind: candidate.kind,
				...(candidate.after !== undefined && { after: candidate.after }),
				...(candidate.before !== undefined && { before: candidate.before }),
				voice: voice.map((span) => [ms(span.start), ms(span.end)]), cuts: kept.length });
			return kept;
		});
		for (const piece of pieces) {
			// The cut op keeps whole frames on both sides: the start rounds up and the end down.
			const startFrame = Math.max(0, Math.ceil(frame(piece.start) - 1e-6));
			const endFrame = Math.floor(frame(Math.min(piece.end, duration)) + 1e-6);
			if (endFrame - startFrame < 1) continue;
			const fillers = fillersIn(piece.start - options.pad, piece.end + options.pad);
			cuts.push({ start: startFrame / fps, end: endFrame / fps, seconds: (endFrame - startFrame) / fps, kind: candidate.kind,
				...(candidate.after !== undefined && { after: candidate.after }),
				...(candidate.before !== undefined && { before: candidate.before }),
				...(fillers.length && { fillers }) });
		}
	}
	const removed = cuts.reduce((sum, cut) => sum + cut.seconds, 0);
	return {
		fps, duration, settings: options,
		words: words.length,
		cuts, removed: Math.round(removed * 1000) / 1000,
		...(skipped.length && { skipped }),
		...(onVoice.length && { onVoice }),
		...(unknown.length && { unchecked: unknown.map((clip) => ({ clip: clip.id, name: clip.name, media: clip.media, start: clip.start, end: clip.end })) }),
		ops: [...cuts].sort((a, b) => b.start - a.start).map(({ start, end }) => ({ op: "cut" as const, start, end })),
	};
}

/**
 * The plan for a part of the timeline only (a note such as "0:12 to 0:18 is too slow"): its cuts inside [from, to],
 * a cut over an edge shortened to it on whole frames, and the pauses it left alone there.
 */
export function planInRange<T extends ReturnType<typeof planSilenceCuts>>(plan: T, from: number, to: number): T & { range: { from: number; to: number } } {
	// On a frame already, it stays there.
	const [start, end] = [Math.ceil(from * plan.fps - 1e-6) / plan.fps, to === Infinity ? Infinity : Math.floor(to * plan.fps + 1e-6) / plan.fps];
	const touches = (span: Span) => span.end > start && span.start < end;
	const cuts = plan.cuts.filter(touches).flatMap((cut) => {
		const inside = { start: Math.max(cut.start, start), end: Math.min(cut.end, end) };
		return inside.end - inside.start >= 1 / plan.fps - 1e-6 ? [{ ...cut, ...inside, seconds: Math.round((inside.end - inside.start) * 1000) / 1000 }] : [];
	});
	const { skipped, onVoice, ...rest } = plan as T & { skipped?: SkippedSilence[]; onVoice?: VoicedSilence[] };
	const keptSkipped = skipped?.filter(touches) ?? [];
	const keptVoice = onVoice?.filter(touches) ?? [];
	return {
		...rest, range: { from: start, to: Math.min(end, plan.duration) }, cuts,
		removed: Math.round(cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0) * 1000) / 1000,
		...(keptSkipped.length && { skipped: keptSkipped }), ...(keptVoice.length && { onVoice: keptVoice }),
		ops: [...cuts].sort((a, b) => b.start - a.start).map(({ start: cutStart, end: cutEnd }) => ({ op: "cut" as const, start: cutStart, end: cutEnd })),
	} as unknown as T & { range: { from: number; to: number } };
}
