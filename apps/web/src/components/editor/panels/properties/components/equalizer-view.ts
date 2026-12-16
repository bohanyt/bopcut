// How the equalizer section draws and moves the bands: frequency on a log scale from 20 Hz to 20 kHz,
// gain from +24 dB at the top to -24 dB at the bottom.

import {
	EQ_BAND_SPECS,
	EQ_DB_MAX,
	EQ_HZ_MAX,
	EQ_HZ_MIN,
	EQ_PRESET_BANDS,
	EQ_PRESETS,
	EQ_Q_MAX,
	EQ_Q_MIN,
	EQ_SLOPES,
	eqStages,
	readEq,
	writeEq,
	type EqBand,
	type EqBandState,
	type EqPreset,
	type EqSettings,
	type EqSlope,
} from "@/media/audio-eq";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const DECADES = Math.log(EQ_HZ_MAX / EQ_HZ_MIN);

/** Across the graph, 0 (20 Hz) to 1 (20 kHz). */
export function hzToX(hz: number): number {
	return clamp(Math.log(hz / EQ_HZ_MIN) / DECADES, 0, 1);
}

export function xToHz(x: number): number {
	return EQ_HZ_MIN * (EQ_HZ_MAX / EQ_HZ_MIN) ** clamp(x, 0, 1);
}

/** Down the graph, 0 (+24 dB) to 1 (-24 dB). */
export function dbToY(db: number): number {
	return clamp((EQ_DB_MAX - db) / (2 * EQ_DB_MAX), 0, 1);
}

export function formatHz(hz: number): string {
	if (hz < 1000) return `${Math.round(hz)} Hz`;
	const khz = hz / 1000;
	return `${Number(khz.toFixed(khz >= 10 ? 1 : 2))} kHz`;
}

export function formatDb(db: number): string {
	const rounded = Math.round(db * 10) / 10;
	return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded).toFixed(1)} dB`;
}

/**
 * A band dragged `dx`, `dy` pixels on a graph `width` by `height` from where it was (`start`): sideways
 * moves its frequency, up and down its gain. `fine` (Shift) moves it a fifth as far. Dragging a cut
 * turns it on; a cut has no gain.
 */
export function dragBand({ band, start, dx, dy, width, height, fine }: {
	band: EqBand;
	start: EqBandState;
	dx: number;
	dy: number;
	width: number;
	height: number;
	fine: boolean;
}): Partial<EqBandState> {
	const scale = fine ? 0.2 : 1;
	const hz = clamp(start.hz * (EQ_HZ_MAX / EQ_HZ_MIN) ** ((dx / Math.max(1, width)) * scale), EQ_HZ_MIN, EQ_HZ_MAX);
	if (EQ_BAND_SPECS[band].kind === "cut") return { on: true, hz };
	const db = clamp(start.db - (dy / Math.max(1, height)) * 2 * EQ_DB_MAX * scale, -EQ_DB_MAX, EQ_DB_MAX);
	return { hz, db: Math.round(db * 10) / 10 };
}

/**
 * The band after a key on its dot: left and right move it a twelfth of an octave (Shift with them stays
 * the editor's jump), up and down change its gain (Shift farther) or a cut's slope. Null for other keys.
 */
export function nudgeBand({ band, state, key, shift }: { band: EqBand; state: EqBandState; key: string; shift: boolean }): Partial<EqBandState> | null {
	const kind = EQ_BAND_SPECS[band].kind;
	if (key === "ArrowLeft" || key === "ArrowRight") {
		const octaves = (key === "ArrowLeft" ? -1 : 1) / 12;
		return { ...(kind === "cut" && { on: true }), hz: clamp(state.hz * 2 ** octaves, EQ_HZ_MIN, EQ_HZ_MAX) };
	}
	if (key === "ArrowUp" || key === "ArrowDown") {
		const up = key === "ArrowUp";
		if (kind === "cut") return { on: true, slope: stepSlope(state.slope, up ? 1 : -1) };
		return { db: clamp(state.db + (shift ? 3 : 0.5) * (up ? 1 : -1), -EQ_DB_MAX, EQ_DB_MAX) };
	}
	return null;
}

export function stepSlope(slope: EqSlope, by: number): EqSlope {
	const index = EQ_SLOPES.indexOf(slope);
	return EQ_SLOPES[clamp(index + Math.trunc(by), 0, EQ_SLOPES.length - 1)];
}

/**
 * How many mouse-wheel notches a wheel event is, up positive: a notch is about 100 pixels, 3 lines or
 * a page. A trackpad sends many small ones; one event counts as at most 3 notches.
 */
export function wheelNotches({ deltaY, deltaMode }: { deltaY: number; deltaMode: number }): number {
	const notches = deltaMode === 1 ? deltaY / 3 : deltaMode === 2 ? deltaY : deltaY / 100;
	return clamp(-notches, -3, 3);
}

/** A bell's width `notches` wheel notches on from `q`: each notch up 15% narrower, down wider. */
export function wheelQ(q: number, notches: number): number {
	return clamp(Math.round(q * 1.15 ** notches * 100) / 100, EQ_Q_MIN, EQ_Q_MAX);
}

/** The band reset: a cut off, a shelf or bell flat (a bell at its usual width). */
export function resetBand(band: EqBand): Partial<EqBandState> {
	return EQ_BAND_SPECS[band].kind === "cut" ? { on: false } : { db: 0, ...(EQ_BAND_SPECS[band].kind === "bell" && { q: 1 }) };
}

/** Only this band of the equalizer (to draw its own part of the curve). */
export function bandOnly(settings: EqSettings, band: EqBand): EqSettings {
	const bands = { ...settings.bands };
	for (const other of Object.keys(bands) as EqBand[]) {
		if (other !== band) bands[other] = { ...bands[other], on: false };
	}
	return { bypass: false, bands };
}

const soundOf = (settings: EqSettings) => JSON.stringify(eqStages({ ...settings, bypass: false }));
const PRESET_SOUNDS = new Map<string, EqPreset>(
	EQ_PRESETS.map((preset) => [soundOf(readEq(writeEq({ bands: EQ_PRESET_BANDS[preset] }))), preset]),
);

/** The preset that sounds like these settings (a band that does nothing is not compared), or null. */
export function matchingPreset(settings: EqSettings): EqPreset | null {
	return PRESET_SOUNDS.get(soundOf(settings)) ?? null;
}

/** Spectrum points across the graph; the analyser's bins are combined between two points. */
const SPECTRUM_POINTS = 120;
/** The spectrum's range in dBFS, bottom to top, after its tilt. */
const SPECTRUM_FLOOR = -96;
const SPECTRUM_TOP = -12;
/** Tilt: dB per octave above 1 kHz added, so speech and music look level rather than falling off. */
const SPECTRUM_TILT = 3;

/** The spectrum as an SVG path in a 1000 by `height` box (empty when silent). */
export function spectrumPath({ bins, sampleRate, fftSize, height }: { bins: Float32Array; sampleRate: number; fftSize: number; height: number }): string {
	const binHz = sampleRate / fftSize;
	let path = `M0 ${height}`;
	let heard = false;
	for (let i = 0; i <= SPECTRUM_POINTS; i++) {
		const low = xToHz((i - 0.5) / SPECTRUM_POINTS);
		const high = xToHz((i + 0.5) / SPECTRUM_POINTS);
		const center = xToHz(i / SPECTRUM_POINTS);
		const first = clamp(Math.floor(low / binHz), 1, bins.length - 1);
		const last = clamp(Math.ceil(high / binHz), first, bins.length - 1);
		let db = Number.NEGATIVE_INFINITY;
		for (let bin = first; bin <= last; bin++) db = Math.max(db, bins[bin]);
		const level = Number.isFinite(db) ? db + SPECTRUM_TILT * Math.log2(center / 1000) : SPECTRUM_FLOOR;
		if (level > SPECTRUM_FLOOR) heard = true;
		const y = height * (1 - clamp((level - SPECTRUM_FLOOR) / (SPECTRUM_TOP - SPECTRUM_FLOOR), 0, 1));
		path += ` L${((i / SPECTRUM_POINTS) * 1000).toFixed(1)} ${y.toFixed(1)}`;
	}
	return heard ? `${path} L1000 ${height} Z` : "";
}
