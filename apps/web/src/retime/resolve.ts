import type { RetimeConfig } from "@/timeline";
import { speedCurve } from "@/retime/curve";

/**
 * A clip's times and its media's times, in ticks. Clip times are from the clip's start; source times and
 * spans are from its trim start, which a speed ramp needs: its points sit on moments of the media.
 */
interface SpeedOfClip {
	trimStart: number;
	retime?: RetimeConfig;
}

export function getSourceTimeAtClipTime({ clipTime, trimStart, retime }: SpeedOfClip & { clipTime: number }): number {
	return speedCurve({ retime, trimStart }).sourceAt(clipTime);
}

export function getClipTimeAtSourceTime({ sourceTime, trimStart, retime }: SpeedOfClip & { sourceTime: number }): number {
	return speedCurve({ retime, trimStart }).clipAt(sourceTime);
}

/** The speed at `clipTime`. */
export function getEffectiveRateAt({ clipTime, trimStart, retime }: SpeedOfClip & { clipTime: number }): number {
	return speedCurve({ retime, trimStart }).rateAt(clipTime);
}

/** How long the next `sourceSpan` of the media from `trimStart` plays. */
export function getTimelineDurationForSourceSpan({ sourceSpan, trimStart, retime }: SpeedOfClip & { sourceSpan: number }): number {
	return sourceSpan <= 0 ? 0 : speedCurve({ retime, trimStart }).clipAt(sourceSpan);
}

/** How much of the media the first `clipTime` of the clip plays. */
export function getSourceSpanAtClipTime({ clipTime, trimStart, retime }: SpeedOfClip & { clipTime: number }): number {
	return Math.max(0, speedCurve({ retime, trimStart }).sourceAt(clipTime));
}
