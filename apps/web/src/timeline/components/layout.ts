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

/** Height of the bar with a clip's name above its picture, in the editor styles that have one. */
export const CLIP_NAME_BAR_PX = 14;

export const KEYFRAME_LANE_HEIGHT_PX = 20;
export const KEYFRAME_DIAMOND_SIZE_PX = 14;
export const EXPANDED_GROUP_HEADER_HEIGHT_PX = 18;

export const TIMELINE_TRACK_GAP_PX = 6;
// Wide enough for a track's name (VO, Captions, Music) beside its icons.
export const TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX = 160;
/** On a phone the labels column is narrower, so the clips keep most of the width. */
export const PHONE_TRACK_LABELS_COLUMN_WIDTH_PX = 96;
/** The editor's phone layout starts below this width. */
export const PHONE_MAX_WIDTH_PX = 767;
/** A touch screen shorter than this is a phone on its side: the desktop panels do not fit its height. */
export const PHONE_MAX_HEIGHT_PX = 499;
export const PHONE_LAYOUT_QUERY = `(max-width: ${PHONE_MAX_WIDTH_PX}px), (pointer: coarse) and (max-height: ${PHONE_MAX_HEIGHT_PX}px)`;

/** The editor uses its phone layout: a narrow window, or a phone held sideways. */
export function isPhoneLayout(): boolean {
	if (typeof window === "undefined") return false;
	if (typeof window.matchMedia === "function") return window.matchMedia(PHONE_LAYOUT_QUERY).matches;
	return window.innerWidth <= PHONE_MAX_WIDTH_PX;
}

export function trackLabelsColumnWidth(): number {
	return isPhoneLayout() ? PHONE_TRACK_LABELS_COLUMN_WIDTH_PX : TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX;
}
export const TIMELINE_RULER_HEIGHT_PX = 22;
export const TIMELINE_BOOKMARK_ROW_HEIGHT_PX = 16;
export const TIMELINE_SCROLLBAR_SIZE_PX = 12;
export const TIMELINE_CONTENT_TOP_PADDING_PX = 2;
