import type { TrackType } from "@/timeline";

// Thin rows as in other editors, so a project with many layers fits on screen. Audio stays taller
// for its waveform; a video clip with sound draws its waveform in a strip at the bottom of its row.
export const TIMELINE_TRACK_HEIGHTS_PX: Record<TrackType, number> = {
	video: 44,
	text: 25,
	audio: 50,
	graphic: 25,
	effect: 25,
} as const;

/** Height of the waveform strip at the bottom of a video clip that has sound. */
export const VIDEO_WAVEFORM_STRIP_PX = 14;

export const KEYFRAME_LANE_HEIGHT_PX = 20;
export const KEYFRAME_DIAMOND_SIZE_PX = 14;
export const EXPANDED_GROUP_HEADER_HEIGHT_PX = 18;

export const TIMELINE_TRACK_GAP_PX = 6;
// Wide enough for a track's name (VO, Captions, Music) beside its icons.
export const TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX = 160;
/** On a phone the labels column is narrower, so the clips keep most of the width. */
export const PHONE_TRACK_LABELS_COLUMN_WIDTH_PX = 96;
/** The editor's phone layout starts below this width (as `useIsMobile`). */
export const PHONE_MAX_WIDTH_PX = 767;

export function trackLabelsColumnWidth(): number {
	return typeof window !== "undefined" && window.innerWidth <= PHONE_MAX_WIDTH_PX
		? PHONE_TRACK_LABELS_COLUMN_WIDTH_PX
		: TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX;
}
export const TIMELINE_RULER_HEIGHT_PX = 22;
export const TIMELINE_BOOKMARK_ROW_HEIGHT_PX = 16;
export const TIMELINE_SCROLLBAR_SIZE_PX = 12;
export const TIMELINE_CONTENT_TOP_PADDING_PX = 2;
