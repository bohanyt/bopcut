import type { TrackType } from "@/timeline";
import {
	KEYFRAME_LANE_HEIGHT_PX,
	TIMELINE_TRACK_GAP_PX,
	TIMELINE_TRACK_HEIGHTS_PX,
} from "./layout";

/** Rows a finger can hit on a touch screen (a coarse pointer): the thin ones grow to 40 px. */
export const TOUCH_TRACK_HEIGHTS_PX: Record<TrackType, number> = { video: 52, text: 40, audio: 56, graphic: 40, effect: 40 };

let coarsePointer: MediaQueryList | null | undefined;
/** Whether the main pointer is a finger (the query follows changes, such as a tablet's keyboard detached). */
export function isCoarsePointer(): boolean {
	coarsePointer ??= typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)") : null;
	return coarsePointer?.matches ?? false;
}

/** For tests: ask the pointer query again on the next call. */
export function resetTrackPointerQuery(): void {
	coarsePointer = undefined;
}

function rowHeights(): Record<TrackType, number> {
	return isCoarsePointer() ? TOUCH_TRACK_HEIGHTS_PX : TIMELINE_TRACK_HEIGHTS_PX;
}

export function getTrackHeight({ type }: { type: TrackType }): number {
	return rowHeights()[type];
}

export function getExpandedTrackHeight({
	type,
	expandedLaneCount,
}: {
	type: TrackType;
	expandedLaneCount: number;
}): number {
	return (
		rowHeights()[type] +
		expandedLaneCount * KEYFRAME_LANE_HEIGHT_PX
	);
}

export function getCumulativeHeightBefore({
	tracks,
	trackIndex,
	getExtraHeight,
}: {
	tracks: Array<{ type: TrackType }>;
	trackIndex: number;
	getExtraHeight?: (trackIndex: number) => number;
}): number {
	return tracks
		.slice(0, trackIndex)
		.reduce(
			(sum, track, i) =>
				sum +
				getTrackHeight({ type: track.type }) +
				(getExtraHeight?.(i) ?? 0) +
				TIMELINE_TRACK_GAP_PX,
			0,
		);
}

export function getTotalTracksHeight({
	tracks,
	getExtraHeight,
}: {
	tracks: Array<{ type: TrackType }>;
	getExtraHeight?: (trackIndex: number) => number;
}): number {
	const tracksHeight = tracks.reduce(
		(sum, track, i) =>
			sum + getTrackHeight({ type: track.type }) + (getExtraHeight?.(i) ?? 0),
		0,
	);
	const gapsHeight = Math.max(0, tracks.length - 1) * TIMELINE_TRACK_GAP_PX;
	return tracksHeight + gapsHeight;
}
