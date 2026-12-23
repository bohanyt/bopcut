import type { TrackType } from "@/timeline";
import type { EditorStyle } from "@/editor/editor-style";

export const TIMELINE_AUDIO_WAVEFORM_COLOR = "rgba(255, 255, 255, 0.7)";

/** On a canvas, so not a CSS variable: the waveform in each editor style's own colour. */
const STYLE_WAVEFORM_COLORS: Partial<Record<EditorStyle, string>> = {
	premiere: "#60c0fb",
	// Dark: a chosen layer turns pale.
	"after-effects": "rgba(16, 30, 18, 0.6)",
	resolve: "#daf4e7",
	filmora: "#63c7e6",
	capcut: "#4a86b8",
};
export const waveformColor = (style: EditorStyle): string => STYLE_WAVEFORM_COLORS[style] ?? TIMELINE_AUDIO_WAVEFORM_COLOR;

/** A clip's colour: bopcut's own, or the editor style's where its look sets one (editor-looks.css). */
export const TIMELINE_TRACK_THEME: Record<
	TrackType,
	{
		elementClassName: string;
	}
> = {
	video: { elementClassName: "bg-(--clip-video)" },
	text: { elementClassName: "bg-[var(--clip-text,#5DBAA0)]" },
	audio: {
		elementClassName: "bg-[var(--clip-audio,#8F5DBA)]",
	},
	graphic: { elementClassName: "bg-[var(--clip-graphic,#BA5D7A)]" },
	effect: { elementClassName: "bg-[var(--clip-effect,#5d93ba)]" },
} as const;

/** Compound clips look the same on video and audio tracks: amber, with a layers icon. */
export const TIMELINE_COMPOUND_THEME = {
	elementClassName: "bg-[#6E5226]",
	accentColor: "#F0A830",
} as const;

/** Angles 1 to 9 of a multicam clip, on the timeline and beside the preview: black digits read on each. */
export const MULTICAM_ANGLE_COLORS = ["#4C9AFF", "#F2994A", "#56C271", "#C77DFF", "#F2C94C", "#2DC7C4", "#FF7AA8", "#A3B18A", "#B0B7C3"] as const;
export const angleColor = (number: number): string => MULTICAM_ANGLE_COLORS[(number - 1) % MULTICAM_ANGLE_COLORS.length];

export const SELECTED_TRACK_ROW_CLASS = "bg-accent/50";
export const DEFAULT_TIMELINE_BOOKMARK_COLOR = "#009dff";

export function getTimelineElementClassName({
	type,
}: {
	type: TrackType;
}): string {
	return TIMELINE_TRACK_THEME[type].elementClassName.trim();
}
