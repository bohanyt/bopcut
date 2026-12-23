// Seconds that were rounded put a clip a hair into the one beside it, or a hair past a frame: such a clip touches it, and
// starts and ends on that frame.
import type { FrameRate } from "opencut-wasm";
import { clipSourceEnd } from "@/retime/curve";
import type { TimelineElement } from "@/timeline";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";

const endOf = ({ startTime, duration }: TimelineElement) => startTime + duration;

/** How far three decimals put a time from the one meant, in ticks: half a millisecond. */
const ROUNDED = TICKS_PER_SECOND / 2000;

/** `ticks`, or the frame it was rounded from: 17.9667 s is frame 539 at 30 fps, and a hair later the clip would miss that frame. */
function onFrame(ticks: number, fps: FrameRate, off: number): number {
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator, nearest = Math.round(Math.round(ticks / frame) * frame);
	return Math.abs(nearest - ticks) <= Math.min(off, frame / 4) ? nearest : ticks;
}

/** A start given in seconds, on the frame it was rounded from. */
export const framedStart = (startTime: number, fps: FrameRate): MediaTime => mediaTime({ ticks: onFrame(startTime, fps, ROUNDED) });

/** The length, from `start` on, of a clip whose `startTime` and `duration` were given in seconds: it ends on the frame they stand for. */
export function framedLength({ start, startTime = start, duration }: { start: number; startTime?: number; duration: number }, fps: FrameRate): MediaTime {
	// Both were rounded, so the end can be twice as far off.
	const end = onFrame(startTime + duration, fps, 2 * ROUNDED);
	return mediaTime({ ticks: end > start ? end - start : duration });
}

/** What `clip` leaves of its footage after its end. */
const leftAfter = (clip: TimelineElement) => mediaTime({ ticks: Math.max(0, Math.round((clip.sourceDuration ?? 0) - clipSourceEnd(clip as Parameters<typeof clipSourceEnd>[0]))) });

/** `clip` on the frames its rounded seconds stand for. */
export function framed<T extends TimelineElement>(clip: T, fps: FrameRate): T {
	const startTime = framedStart(clip.startTime, fps), duration = framedLength({ ...clip, start: startTime }, fps);
	if (startTime === clip.startTime && duration === clip.duration) return clip;
	const placed = { ...clip, startTime, duration };
	if (duration !== clip.duration && placed.sourceDuration !== undefined) placed.trimEnd = leftAfter(placed);
	return placed;
}

/** `clip` placed beside the clips it runs into by less than half a frame: later by that much, or that much shorter. */
export function touching(clip: TimelineElement, others: readonly TimelineElement[], fps: FrameRate): TimelineElement {
	const half = (TICKS_PER_SECOND * fps.denominator) / fps.numerator / 2;
	const before = others.find((other) => other.startTime < clip.startTime && endOf(other) > clip.startTime && endOf(other) - clip.startTime < half);
	const start = before ? endOf(before) : clip.startTime, end = start + clip.duration;
	const after = others.find((other) => other.startTime > start && other.startTime < end && end - other.startTime < half + start - clip.startTime);
	if (!before && !after) return clip;
	const placed = { ...clip, startTime: mediaTime({ ticks: start }), duration: mediaTime({ ticks: after ? after.startTime - start : clip.duration }) };
	if (after && placed.sourceDuration !== undefined) placed.trimEnd = leftAfter(placed as TimelineElement);
	return placed as TimelineElement;
}

/** The clip of `others` that `clip` overlaps, as an error names it: which one, and where it is. */
export function overlapped(clip: TimelineElement, others: readonly TimelineElement[]): string {
	const other = others.find((each) => clip.startTime < endOf(each) && endOf(clip) > each.startTime);
	const seconds = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
	return other ? `${other.agentId || other.name || other.id} (${seconds(other.startTime)} to ${seconds(endOf(other))} s)` : "another clip";
}
