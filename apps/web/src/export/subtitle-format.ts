/** The subtitle files an export can come with (#1983). Kept apart, so the agent's command line reads it without the timeline code. */
export const SUBTITLE_FORMATS = ["srt", "vtt"] as const;
export type SubtitleFormat = (typeof SUBTITLE_FORMATS)[number];
