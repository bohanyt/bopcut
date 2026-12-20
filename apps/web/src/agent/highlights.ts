// Highlight review on the timeline: candidate windows of a long recording become notes with spans over
// its clip, the person keeps, adjusts (moves the note or changes its duration) or deletes each, and the notes left
// become a rough cut of that recording (pure helpers; scripts/highlights.ts reads and writes).
import { speedCurve } from "@/retime/curve";
import { firstWords } from "@/media/find-moments/selection";
import type { SourceWord } from "@/media/words";
import type { RetimeConfig } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import type { FootageWindow } from "./footage-index";

/** A clip that plays a recording: timeline seconds and the seconds of the file it starts at. */
export type HighlightClip = { start: number; duration: number; trimStart: number; retime?: RetimeConfig };
export type HighlightNote = { text: string; start: number; end: number };
/** A note as stored (seconds): its start, its span, its text. */
export type StoredNote = { time: number; duration?: number; note?: string };

/** Notes made by `propose` start with this, so `cut` uses those and leaves the person's own notes alone. */
export const HIGHLIGHT_PREFIX = "Highlight ";

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
const speedOf = ({ trimStart, retime }: HighlightClip) => speedCurve({ retime, trimStart, unit: TICKS_PER_SECOND });
const sourceToTimeline = (clip: HighlightClip, source: number) => clip.start + speedOf(clip).clipAt(source - clip.trimStart);
const timelineToSource = (clip: HighlightClip, time: number) => clip.trimStart + speedOf(clip).sourceAt(time - clip.start);

const signalsOf = ({ signals }: FootageWindow) => signals.slice(0, 3).map(({ kind, detail }) => `${kind}${detail ? ` (${detail})` : ""}`).join(", ");

/** The same windows as moments of the recording itself (Find moments), no clip needed: never cutting a word, named by what is said. */
export function highlightMoments(windows: readonly FootageWindow[], words: readonly SourceWord[]): { title: string; start: number; end: number; why: string }[] {
	return windows.map((window) => {
		const cutAt = (time: number) => words.find((word) => word.start < time && word.end > time);
		const start = round(cutAt(window.start)?.start ?? window.start), end = round(cutAt(window.end)?.end ?? window.end);
		return { title: firstWords(words, { from: start, to: end }) || window.reasons.join(", "), start, end, why: signalsOf(window) };
	});
}

/**
 * One note per window over the part of the recording the clip plays (windows outside it are left out,
 * a window across its edge is cut to it), ranked as the windows are.
 */
export function highlightNotes(windows: readonly FootageWindow[], clip: HighlightClip): HighlightNote[] {
	const from = clip.trimStart, to = timelineToSource(clip, clip.start + clip.duration);
	const notes: HighlightNote[] = [];
	for (const window of windows) {
		const start = Math.max(window.start, from), end = Math.min(window.end, to);
		if (end - start < 0.5) continue;
		notes.push({
			text: `${HIGHLIGHT_PREFIX}${notes.length + 1} · score ${window.score} · ${signalsOf(window)}. Keep this note to use the window, move it or change its duration to adjust it, delete it to skip.`,
			start: round(sourceToTimeline(clip, start)), end: round(sourceToTimeline(clip, end)),
		});
	}
	return notes;
}

/**
 * The parts of the recording to cut, in timeline order: each highlight note left over the clip, back in
 * seconds of the file. Notes that overlap (or touch) after the person adjusted them become one part, so
 * no moment is used twice.
 */
export function highlightCuts(notes: readonly StoredNote[], clip: HighlightClip): { start: number; end: number }[] {
	const clipEnd = clip.start + clip.duration;
	const spans = notes
		.filter((note) => note.note?.startsWith(HIGHLIGHT_PREFIX) && (note.duration ?? 0) > 0)
		.map((note) => ({ start: Math.max(note.time, clip.start), end: Math.min(note.time + (note.duration ?? 0), clipEnd) }))
		.filter((span) => span.end - span.start >= 0.1)
		.sort((a, b) => a.start - b.start);
	const merged: { start: number; end: number }[] = [];
	for (const span of spans) {
		const last = merged[merged.length - 1];
		if (last && span.start <= last.end + 1e-6) last.end = Math.max(last.end, span.end);
		else merged.push({ ...span });
	}
	return merged.map((span) => ({ start: round(timelineToSource(clip, span.start)), end: round(timelineToSource(clip, span.end)) }));
}
