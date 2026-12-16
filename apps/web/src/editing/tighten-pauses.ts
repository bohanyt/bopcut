// Tightening the pauses in a recorded take, from its audio levels: no words are needed. Each quiet
// stretch longer than a pause is shortened to `keep` on each side of the sound, and the rest of the take
// (and what follows it on its own track) moves up. Other tracks stay where they are (pure).
import type { SourceWaveformSummary } from "@/media/waveform-summary";
import type { SourceWord } from "@/media/words";
import { isFiller } from "@/agent/silence-plan";
import type { AudioElement, ElementRef, SceneTracks } from "@/timeline";
import { cutRange } from "@/timeline/range-cut";
import { isLockedElement } from "@/timeline/lock";
import { isRetimed } from "@/retime/curve";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

export type PauseOptions = {
	/** A quiet stretch at least this long (seconds) is shortened. */
	minPause: number;
	/** Kept next to the sound on each side of a shortened pause (seconds). */
	keep: number;
	/** Quieter than this (dBFS) counts as a pause; null: set from each take's own noise and speech levels. */
	silence: number | null;
	/** With a take's words: filler sounds (eh, umm) count as pause and are cut whole, at any length. */
	fillers?: boolean;
};

export const DEFAULT_PAUSE_OPTIONS: PauseOptions = { minPause: 0.4, keep: 0.12, silence: null, fillers: true };

/** The length of one level window (seconds). */
export const LEVEL_WINDOW = 0.02;
/** Sound shorter than this between quiet windows is a click or a breath pop, not speech (seconds). */
const BLIP = 0.06;
/** Cuts shorter than this are not worth a split (seconds). */
const MIN_CUT = 0.05;
const QUIET_DB = -120;

type LevelSource = Pick<SourceWaveformSummary, "amplitudes" | "bucketSize" | "sampleRate">;

/** The level (dBFS of the loudest sample) of each 20 ms window of [from, to) seconds of the source. */
export function windowLevels(summary: LevelSource, from: number, to: number): Float32Array {
	const bucketSeconds = summary.bucketSize / summary.sampleRate;
	const count = Math.max(0, Math.ceil((to - from) / LEVEL_WINDOW - 1e-9));
	const levels = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const first = Math.max(0, Math.floor((from + i * LEVEL_WINDOW) / bucketSeconds));
		const last = Math.min(summary.amplitudes.length, Math.ceil(Math.min(to, from + (i + 1) * LEVEL_WINDOW) / bucketSeconds));
		let peak = 0;
		for (let j = first; j < last; j++) peak = Math.max(peak, Math.abs(summary.amplitudes[j]));
		levels[i] = peak > 0 ? Math.max(QUIET_DB, 20 * Math.log10(peak)) : QUIET_DB;
	}
	return levels;
}

/**
 * A pause level for one take: 30% of the way (in dB) from its noise floor (its quietest tenth) to its
 * speech (its loudest twentieth), kept between -60 and -20 dBFS. Null when nothing stands 12 dB above
 * the noise: there is no speech to tell the pauses from.
 */
export function autoSilenceLevel(levels: Float32Array): number | null {
	if (!levels.length) return null;
	const sorted = Float32Array.from(levels).sort();
	const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
	const noise = Math.max(-90, at(0.1));
	const speech = at(0.95);
	if (speech - noise < 12) return null;
	return Math.round(Math.min(-20, Math.max(-60, noise + 0.3 * (speech - noise))) * 10) / 10;
}

/**
 * The spans (seconds of the source) to cut from [from, to): every quiet stretch at least `minPause`
 * long, less `keep` next to the sound on each side. At the take's start and end there is no sound
 * beyond the stretch, so only `keep` before the first sound and after the last stays. A take with no
 * sound loses nothing.
 */
export function findPauses({ levels, from, to, silence, minPause, keep, fillers = [] }: {
	levels: Float32Array; from: number; to: number; silence: number; minPause: number; keep: number;
	/** Filler sounds (source seconds): they count as pause, and a pause holding one is cut at any length, the filler whole. */
	fillers?: readonly { start: number; end: number }[];
}): { start: number; end: number }[] {
	const quiet = Array.from(levels, (level) => level < silence);
	const window = (seconds: number) => Math.min(quiet.length, Math.max(0, Math.floor((seconds - from) / LEVEL_WINDOW + 1e-6)));
	for (const filler of fillers) quiet.fill(true, window(filler.start), Math.max(window(filler.start), Math.ceil((filler.end - from) / LEVEL_WINDOW - 1e-6)));
	// A blip of sound inside a pause stays part of the pause.
	const blip = Math.max(1, Math.round(BLIP / LEVEL_WINDOW));
	for (let i = 0; i < quiet.length;) {
		if (quiet[i]) { i++; continue; }
		let j = i;
		while (j < quiet.length && !quiet[j]) j++;
		if (j - i < blip && i > 0 && j < quiet.length) quiet.fill(true, i, j);
		i = j;
	}
	if (!quiet.includes(false)) return [];
	const spans: { start: number; end: number }[] = [];
	for (let i = 0; i < quiet.length;) {
		if (!quiet[i]) { i++; continue; }
		let j = i;
		while (j < quiet.length && quiet[j]) j++;
		const runStart = from + i * LEVEL_WINDOW;
		const runEnd = Math.min(to, from + j * LEVEL_WINDOW);
		const held = fillers.filter((filler) => filler.end > runStart && filler.start < runEnd);
		if (runEnd - runStart >= minPause || held.length) {
			let start = i === 0 ? from : runStart + keep;
			let end = j === quiet.length ? to : runEnd - keep;
			// The filler itself goes whole, also when the words around it leave less than `keep`.
			if (held.length) {
				start = Math.min(start, Math.max(runStart, Math.min(...held.map((filler) => filler.start))));
				end = Math.max(end, Math.min(runEnd, Math.max(...held.map((filler) => filler.end))));
			}
			if (end - start >= MIN_CUT) spans.push({ start, end: Math.min(end, to) });
		}
		i = j;
	}
	return spans;
}

export type PauseTake = ElementRef & { summary: LevelSource; words?: readonly SourceWord[] };
export type PauseCut = { trackId: string; elementId: string; start: MediaTime; end: MediaTime };
export type PausePlan = {
	/** Timeline ranges to cut, the latest first, so each cut leaves the earlier ones where they are. */
	cuts: PauseCut[];
	/** Seconds the takes get shorter in total. */
	removed: number;
	/** The pause level used for each take (dBFS). */
	levels: Record<string, number>;
	/** Takes that were left alone, and why. */
	skipped: { elementId: string; reason: "notFound" | "locked" | "retimed" | "noSound" }[];
};

/** An audio clip in the tracks, or null. */
export function findAudioClip(tracks: SceneTracks, { trackId, elementId }: ElementRef): AudioElement | null {
	const track = tracks.audio.find(({ id }) => id === trackId);
	const element = track?.elements.find(({ id }) => id === elementId);
	return element?.type === "audio" ? element : null;
}

/** The cuts that tighten the pauses of these audio takes, on whole frames of the timeline. */
export function planTightenPauses({ tracks, takes, fps, options = DEFAULT_PAUSE_OPTIONS }: {
	tracks: SceneTracks; takes: PauseTake[]; fps: number; options?: PauseOptions;
}): PausePlan {
	const frame = TICKS_PER_SECOND / fps;
	const cuts: PauseCut[] = [];
	const levels: Record<string, number> = {};
	const skipped: PausePlan["skipped"] = [];
	for (const take of takes) {
		const element = findAudioClip(tracks, take);
		if (!element) { skipped.push({ elementId: take.elementId, reason: "notFound" }); continue; }
		// A locked take is not cut (later clips on its track still move up with a cut before them).
		if (isLockedElement(tracks.audio.find(({ id }) => id === take.trackId), element)) { skipped.push({ elementId: take.elementId, reason: "locked" }); continue; }
		if (isRetimed(element.retime)) { skipped.push({ elementId: take.elementId, reason: "retimed" }); continue; }
		const from = element.trimStart / TICKS_PER_SECOND;
		const to = from + element.duration / TICKS_PER_SECOND;
		const windows = windowLevels(take.summary, from, to);
		const silence = options.silence ?? autoSilenceLevel(windows);
		if (silence === null || !windows.some((level) => level >= silence)) { skipped.push({ elementId: take.elementId, reason: "noSound" }); continue; }
		levels[take.elementId] = silence;
		const fillers = options.fillers && take.words
			? take.words.filter((word) => word.end > from && word.start < to && isFiller(word.text))
			: [];
		const spans = findPauses({ levels: windows, from, to, silence, minPause: options.minPause, keep: options.keep, fillers });
		const toTimeline = (seconds: number) => element.startTime + (seconds * TICKS_PER_SECOND - element.trimStart);
		const clipEnd = element.startTime + element.duration;
		for (const span of spans) {
			// Inward to whole frames, never past the clip's own edges; a clip edge off the frame grid is not
			// left as a sliver shorter than a frame.
			let start = Math.max(element.startTime, Math.ceil(toTimeline(span.start) / frame - 1e-6) * frame);
			let end = Math.min(clipEnd, Math.floor(toTimeline(span.end) / frame + 1e-6) * frame);
			if (start - element.startTime < frame - 1e-6 && span.start <= from + 1e-6) start = element.startTime;
			if (clipEnd - end < frame - 1e-6 && span.end >= to - 1e-6) end = clipEnd;
			if (end - start >= frame - 1e-6) {
				cuts.push({ trackId: take.trackId, elementId: take.elementId, start: Math.round(start) as MediaTime, end: Math.round(end) as MediaTime });
			}
		}
	}
	cuts.sort((a, b) => b.start - a.start);
	const removed = cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0) / TICKS_PER_SECOND;
	return { cuts, removed: Math.round(removed * 1000) / 1000, levels, skipped };
}

/**
 * The tracks with the plan's cuts made: each on its take's own track, the latest first. A piece's new
 * agentId is none of `takenAgentIds` (those of the other scenes). A cut lies inside its take, which is
 * not locked (see planTightenPauses), and clips on one track never overlap, so a locked clip is never cut
 * or trimmed here: one after the take only moves up.
 */
export function applyTightenPauses(tracks: SceneTracks, plan: PausePlan, newId: () => string, takenAgentIds?: Iterable<string>): SceneTracks {
	const taken = [...(takenAgentIds ?? [])];
	let next = tracks;
	for (const cut of plan.cuts) {
		next = cutRange({ tracks: next, start: cut.start, end: cut.end, newId, trackIds: new Set([cut.trackId]), takenAgentIds: taken }).tracks;
	}
	return next;
}
