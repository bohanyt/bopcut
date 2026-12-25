// The editors a timeline can go on to, and what may stay behind (plain names: the page, the server and the agent's tools share them).
export const EDITOR_TARGETS = ["premiere", "resolve"] as const;
export type EditorTarget = (typeof EDITOR_TARGETS)[number];
export const isEditorTarget = (value: unknown): value is EditorTarget => (EDITOR_TARGETS as readonly unknown[]).includes(value);

/** Why something did not go along, or went along changed; each in words an agent can pass on. */
export const LEFT_REASONS = {
	text: "texts: a marker stands where each one was",
	captions: "captions: save them as a subtitle file (.srt) and import that",
	graphics: "shapes and stickers: a marker stands where each one was",
	"effect-layer": "effect layers",
	"scene-3d": "3D models, 3D scenes and Lottie animations: export those parts as a video",
	transition: "transitions that become a plain cut",
	effects: "effects and looks on clips (the clip is there without them)",
	mask: "masks (the clip is there whole)",
	blend: "blend modes the other editor has no name for (the clip is there as normal)",
	background: "the blur or color behind the clips (it is black there)",
	stretch: "clips stretched or mirrored (their size is there, evenly)",
	attached: "clips that follow another clip (they stand at their own place)",
	"speed-ramp": "speed ramps (the clip is there at one average speed)",
	"sound-effects": "sound effects such as an EQ or a compressor, and a changed pitch (the sound is there without them)",
	loud: "volumes above +12 dB (they are at +12 dB)",
	"audio-track": "a recording's second or later sound track: check that the right one is heard",
	"library-sound": "sounds from the online library that are not a file in the project",
	format: "files the other editor may not open (WebM, MKV, Ogg, Opus, SVG)",
	missing: "clips whose file or scene is missing",
	"frame-rate": "a frame rate the format cannot say exactly",
} as const;
export type LeftReason = keyof typeof LEFT_REASONS;
export type HandoffLeft = { reason: LeftReason; count: number; names: string[] };
