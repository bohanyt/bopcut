// The compressor section's graph, as plain numbers so it can be tested: the transfer curve (input level
// across, output level up, both in dBFS), its two dots, and the meters beside it.

import {
	COMP_KNEE_MAX,
	COMP_PRESET_SETTINGS,
	COMP_PRESETS,
	COMP_RATIO_MAX,
	COMP_THRESHOLD_MIN,
	DEFAULT_COMPRESSOR,
	compressorCurveDb,
	type CompressorPreset,
	type CompressorSettings,
} from "@/media/audio-compressor";

/** Both axes run from here up to 0 dBFS, so the 1:1 line is the diagonal. */
export const GRAPH_MIN_DB = COMP_THRESHOLD_MIN;
/** The reduction meter's depth, in dB. */
export const REDUCTION_METER_DB = 24;
/** Ratios the keys step through; the last is ∞. */
export const RATIO_STEPS = [1, 1.5, 2, 3, 4, 6, 8, 10, 20, COMP_RATIO_MAX] as const;
/** How fast a meter falls back, in dB per second; it rises at once. */
const METER_FALL_DB_PER_SECOND = 24;
/** Dragging the ratio dot this share of the graph's height doubles or halves the ratio. */
const RATIO_DOUBLING_SHARE = 0.15;

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/** Where a level (dBFS) sits across the graph, 0 at the left. */
export function levelToX(db: number): number {
	return clamp((db - GRAPH_MIN_DB) / -GRAPH_MIN_DB, 0, 1);
}

/** Where a level (dBFS) sits up the graph, 0 at the top; past the top or bottom stays outside 0–1. */
export function levelToY(db: number): number {
	return 1 - (db - GRAPH_MIN_DB) / -GRAPH_MIN_DB;
}

/** The ratio dot's output level: what a 0 dBFS input comes out at. */
export function ratioDotDb(settings: CompressorSettings): number {
	return compressorCurveDb({ ...settings, on: true }, 0);
}

/** The threshold dragged `dx` pixels on a graph `width` wide; `fine` (Shift) moves it a fifth as far. */
export function dragThreshold({ start, dx, width, fine }: { start: number; dx: number; width: number; fine: boolean }): number {
	const db = start + (dx / Math.max(1, width)) * -GRAPH_MIN_DB * (fine ? 0.2 : 1);
	return clamp(Math.round(db * 10) / 10, GRAPH_MIN_DB, 0);
}

/**
 * The ratio after the ratio dot is dragged `dy` pixels on a graph `height` high: down is stronger, up
 * gentler, the same distance always doubling or halving it (as the ear hears ratios), whatever the
 * threshold. `fine` (Shift) changes it a fifth as fast.
 */
export function dragRatio({ start, dy, height, fine }: { start: number; dy: number; height: number; fine: boolean }): number {
	const doublings = (dy / Math.max(1, height) / RATIO_DOUBLING_SHARE) * (fine ? 0.2 : 1);
	return clamp(Math.round(start * 2 ** doublings * 10) / 10, 1, COMP_RATIO_MAX);
}

/** The ratio `by` steps along RATIO_STEPS from `ratio` (from the nearest step when it is between). */
export function stepRatio(ratio: number, by: number): number {
	if (by === 0) return ratio;
	let index = 0;
	for (let i = 0; i < RATIO_STEPS.length; i++) if (Math.abs(RATIO_STEPS[i] - ratio) < Math.abs(RATIO_STEPS[index] - ratio)) index = i;
	// Between two steps, the first step goes to the neighbour in that direction, not past it.
	if (by > 0 && RATIO_STEPS[index] > ratio) index--;
	if (by < 0 && RATIO_STEPS[index] < ratio) index++;
	return RATIO_STEPS[clamp(index + by, 0, RATIO_STEPS.length - 1)];
}

/**
 * A key on a dot: on the threshold dot, Left and Right (or Up and Down) move it 1 dB, 3 dB with Shift;
 * on the ratio dot, Up gives a gentler ratio and Down a stronger one, as the dot moves. Null for any
 * other key.
 */
export function nudgeCompressor({ dot, settings, key, shift }: {
	dot: "threshold" | "ratio";
	settings: CompressorSettings;
	key: string;
	shift: boolean;
}): Partial<CompressorSettings> | null {
	if (dot === "threshold") {
		const by = key === "ArrowRight" || key === "ArrowUp" ? 1 : key === "ArrowLeft" || key === "ArrowDown" ? -1 : 0;
		if (by === 0) return null;
		return { on: true, threshold: clamp(Math.round((settings.threshold + by * (shift ? 3 : 1)) * 10) / 10, GRAPH_MIN_DB, 0) };
	}
	const by = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
	return by === 0 ? null : { on: true, ratio: stepRatio(settings.ratio, by) };
}

/** The knee `notches` wheel notches on from `knee`: each notch up 2 dB softer, down harder. */
export function wheelKnee(knee: number, notches: number): number {
	return clamp(Math.round((knee + notches * 2) * 10) / 10, 0, COMP_KNEE_MAX);
}

/** A dot reset to its usual place: the threshold or the ratio as a fresh compressor has it. */
export function resetDot(dot: "threshold" | "ratio"): Partial<CompressorSettings> {
	return dot === "threshold" ? { threshold: DEFAULT_COMPRESSOR.threshold } : { ratio: DEFAULT_COMPRESSOR.ratio };
}

export function formatRatio(ratio: number): string {
	return ratio >= COMP_RATIO_MAX ? "∞:1" : `${Number(ratio.toFixed(1))}:1`;
}

/** The preset the settings are exactly, if any. */
export function matchingCompPreset(settings: CompressorSettings): CompressorPreset | null {
	return COMP_PRESETS.find((preset) => {
		const values = COMP_PRESET_SETTINGS[preset];
		return (Object.keys(values) as (keyof typeof values)[]).every((field) => values[field] === settings[field]);
	}) ?? null;
}

/** The transfer curve as `[x, y]` pairs on the graph (0–1 each), `points` steps from the bottom left. */
export function transferCurve(settings: CompressorSettings, points: number): [number, number][] {
	return Array.from({ length: points + 1 }, (_, i) => {
		const input = GRAPH_MIN_DB + (i / points) * -GRAPH_MIN_DB;
		return [i / points, levelToY(compressorCurveDb(settings, input))];
	});
}

/** A meter's shown value after `ms`: it jumps up to a higher reading and falls slowly to a lower one. */
export function meterFall({ shown, reading, ms }: { shown: number; reading: number; ms: number }): number {
	return reading >= shown ? reading : Math.max(reading, shown - (METER_FALL_DB_PER_SECOND * ms) / 1000);
}
