// A clip's pitch shift in semitones, stored as `pitch` in its settings once it is changed. How it is heard: audio-pitch.ts.

/** An octave either way, in semitones. */
export const MAX_PITCH_SHIFT = 12;

/** Ready-made voices, in semitones. */
export const PITCH_PRESETS = { chipmunk: 9, higher: 3, deeper: -3, monster: -8 } as const;
export type PitchPreset = keyof typeof PITCH_PRESETS;

/** The clip's pitch shift in semitones, held to its range; 0 without one. */
export function pitchShift(params: Record<string, unknown> | undefined): number {
	const value = params?.pitch;
	return typeof value === "number" && Number.isFinite(value) ? Math.min(MAX_PITCH_SHIFT, Math.max(-MAX_PITCH_SHIFT, value)) : 0;
}

/** How many times higher it sounds: 2 is an octave up. */
export const pitchRatio = (params: Record<string, unknown> | undefined): number => 2 ** (pitchShift(params) / 12);
