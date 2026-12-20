// Seconds that were rounded put a clip a hair into the one beside it: such a clip touches it instead.
import type { FrameRate } from "opencut-wasm";
import { clipSourceEnd } from "@/retime/curve";
import type { TimelineElement } from "@/timeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

const endOf = ({ startTime, duration }: TimelineElement) => startTime + duration;

/** `clip` placed beside the clips it runs into by less than half a frame: later by that much, or that much shorter. */
export function touching(clip: TimelineElement, others: readonly TimelineElement[], fps: FrameRate): TimelineElement {
	const half = (TICKS_PER_SECOND * fps.denominator) / fps.numerator / 2;
	const before = others.find((other) => other.startTime < clip.startTime && endOf(other) > clip.startTime && endOf(other) - clip.startTime < half);
	const start = before ? endOf(before) : clip.startTime, end = start + clip.duration;
	const after = others.find((other) => other.startTime > start && other.startTime < end && end - other.startTime < half + start - clip.startTime);
	if (!before && !after) return clip;
	const placed = { ...clip, startTime: mediaTime({ ticks: start }), duration: mediaTime({ ticks: after ? after.startTime - start : clip.duration }) };
	if (after && placed.sourceDuration !== undefined) placed.trimEnd = mediaTime({ ticks: Math.max(0, Math.round(placed.sourceDuration - clipSourceEnd(placed as Parameters<typeof clipSourceEnd>[0]))) });
	return placed as TimelineElement;
}

/** The clip of `others` that `clip` overlaps, as an error names it: which one, and where it is. */
export function overlapped(clip: TimelineElement, others: readonly TimelineElement[]): string {
	const other = others.find((each) => clip.startTime < endOf(each) && endOf(clip) > each.startTime);
	const seconds = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
	return other ? `${other.agentId || other.name || other.id} (${seconds(other.startTime)} to ${seconds(endOf(other))} s)` : "another clip";
}
