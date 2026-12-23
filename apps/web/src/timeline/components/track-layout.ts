import type { TrackType } from "@/timeline";
import { type EditorStyle, pageEditorStyle } from "@/editor/editor-style";
import {
	KEYFRAME_LANE_HEIGHT_PX,
	PHONE_LAYOUT_QUERY,
	TIMELINE_TRACK_GAP_PX,
	TIMELINE_TRACK_HEIGHTS_PX,
} from "./layout";

/** Rows a finger can hit on a touch screen (a coarse pointer): the thin ones grow to 40 px. */
export const TOUCH_TRACK_HEIGHTS_PX: Record<TrackType, number> = { video: 52, text: 40, audio: 56, graphic: 40, effect: 40 };

/** Rows as high as the style's app has them: a name bar above the picture, or After Effects' thin layers. A phone keeps bopcut's. */
export const STYLE_TRACK_HEIGHTS_PX: Record<Exclude<EditorStyle, "bopcut">, Record<TrackType, number>> = {
	premiere: { video: 56, text: 26, audio: 46, graphic: 26, effect: 26 },
	"after-effects": { video: 24, text: 24, audio: 32, graphic: 24, effect: 24 },
	resolve: { video: 64, text: 28, audio: 44, graphic: 28, effect: 28 },
	filmora: { video: 60, text: 26, audio: 48, graphic: 26, effect: 26 },
	capcut: { video: 60, text: 22, audio: 46, graphic: 22, effect: 22 },
};

let phoneLayout: MediaQueryList | null | undefined;
/** As isPhoneLayout, with its query kept: asked for every row on every scroll. */
function onPhone(): boolean {
	phoneLayout ??= typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(PHONE_LAYOUT_QUERY) : null;
	return phoneLayout?.matches ?? false;
}

let coarsePointer: MediaQueryList | null | undefined;
/** Whether the main pointer is a finger (the query follows changes, such as a tablet's keyboard detached). */
export function isCoarsePointer(): boolean {
	coarsePointer ??= typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)") : null;
	return coarsePointer?.matches ?? false;
}

/** For tests: ask the pointer query again on the next call. */
export function resetTrackPointerQuery(): void {
	coarsePointer = undefined;
	phoneLayout = undefined;
}

/** The style the timeline is drawn in, for what CSS cannot reach: a phone keeps bopcut's look in every style. */
export const drawnStyle = (): EditorStyle => (onPhone() ? "bopcut" : pageEditorStyle());

function rowHeights(): Record<TrackType, number> {
	if (isCoarsePointer()) return TOUCH_TRACK_HEIGHTS_PX;
	const style = drawnStyle();
	return style === "bopcut" ? TIMELINE_TRACK_HEIGHTS_PX : STYLE_TRACK_HEIGHTS_PX[style];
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
