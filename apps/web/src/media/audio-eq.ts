// A parametric equalizer on a clip's sound, as sound editors have it: a low cut, a low shelf, three
// bells, a high shelf and a high cut, before the clip's audio effect (media/audio-effects). Each band
// is one or more second-order filters with the BiquadFilterNode formulas of the Web Audio
// specification: preview plays them as BiquadFilterNodes, whose settings can change while the sound
// plays, and the export runs the same coefficients sample by sample, so a clip sounds the same in both.
// A setting is stored on the clip only once it is changed; a clip without any has no equalizer.

import type { ParamDefinition } from "@/params";
import type { StaticMessageKey } from "@/i18n/translate";
import type { Biquad } from "./audio-effects";

export const EQ_HZ_MIN = 20;
export const EQ_HZ_MAX = 20_000;
export const EQ_DB_MAX = 24;
export const EQ_Q_MIN = 0.1;
export const EQ_Q_MAX = 18;
export const EQ_SLOPES = [12, 24, 48] as const;
export type EqSlope = (typeof EQ_SLOPES)[number];

export const EQ_BANDS = ["lowCut", "low", "mid1", "mid2", "mid3", "high", "highCut"] as const;
export type EqBand = (typeof EQ_BANDS)[number];
export type EqBandKind = "cut" | "shelf" | "bell";

/**
 * One band. `on` turns a cut on; a shelf or bell is on while its gain is not 0. `db` is for shelves
 * and bells, `q` for bells, `slope` (dB per octave) for cuts.
 */
export interface EqBandState {
	on: boolean;
	hz: number;
	db: number;
	q: number;
	slope: EqSlope;
}

export interface EqSettings {
	/** Off for a moment (to compare), the bands kept as they are. */
	bypass: boolean;
	bands: Record<EqBand, EqBandState>;
}

interface BandSpec {
	kind: EqBandKind;
	hz: number;
	/** The stored keys of its settings. */
	keys: { on?: string; hz: string; db?: string; q?: string; slope?: string };
	labelKey: StaticMessageKey;
}

export const EQ_BAND_SPECS: Record<EqBand, BandSpec> = {
	lowCut: { kind: "cut", hz: 80, keys: { on: "eqLowCut", hz: "eqLowCutHz", slope: "eqLowCutSlope" }, labelKey: "params.eqLowCut" },
	low: { kind: "shelf", hz: 100, keys: { hz: "eqLowHz", db: "eqLowDb" }, labelKey: "params.eqLow" },
	mid1: { kind: "bell", hz: 300, keys: { hz: "eqMid1Hz", db: "eqMid1Db", q: "eqMid1Q" }, labelKey: "params.eqMid1" },
	mid2: { kind: "bell", hz: 1000, keys: { hz: "eqMid2Hz", db: "eqMid2Db", q: "eqMid2Q" }, labelKey: "params.eqMid2" },
	mid3: { kind: "bell", hz: 3500, keys: { hz: "eqMid3Hz", db: "eqMid3Db", q: "eqMid3Q" }, labelKey: "params.eqMid3" },
	high: { kind: "shelf", hz: 8000, keys: { hz: "eqHighHz", db: "eqHighDb" }, labelKey: "params.eqHigh" },
	highCut: { kind: "cut", hz: 16_000, keys: { on: "eqHighCut", hz: "eqHighCutHz", slope: "eqHighCutSlope" }, labelKey: "params.eqHighCut" },
};

const DEFAULT_Q = 1;
const DEFAULT_SLOPE: EqSlope = 12;

/** The equalizer's settings as clip parameters: kept out of the parameter list, read here and by "paste attributes". */
export const EQ_PARAMS: readonly ParamDefinition[] = [
	{ key: "eqBypass", labelKey: "params.eqBypass", type: "boolean", default: false, keyframable: false },
	...EQ_BANDS.flatMap((band): ParamDefinition[] => {
		const { kind, hz, keys, labelKey } = EQ_BAND_SPECS[band];
		const list: ParamDefinition[] = [];
		if (keys.on) list.push({ key: keys.on, labelKey, type: "boolean", default: false, keyframable: false });
		list.push({
			key: keys.hz, labelKey: "params.eqFrequency", type: "number", default: hz, min: EQ_HZ_MIN, max: EQ_HZ_MAX, step: 1,
			keyframable: false, slider: { min: EQ_HZ_MIN, max: EQ_HZ_MAX, curve: "log" },
		});
		if (keys.db) {
			list.push({
				key: keys.db, labelKey: "params.eqGain", type: "number", default: 0, min: -EQ_DB_MAX, max: EQ_DB_MAX, step: 0.1,
				keyframable: false, scrubPerPixel: 0.1, slider: { detent: 0 },
			});
		}
		if (keys.q) {
			list.push({
				key: keys.q, labelKey: "params.eqWidth", type: "number", default: DEFAULT_Q, min: EQ_Q_MIN, max: EQ_Q_MAX, step: 0.01,
				keyframable: false, scrubPerPixel: 0.01, slider: { min: EQ_Q_MIN, max: 10, curve: "log" },
			});
		}
		if (keys.slope && kind === "cut") {
			list.push({
				key: keys.slope, labelKey: "params.eqSlope", type: "select", default: String(DEFAULT_SLOPE), keyframable: false,
				options: [
					{ value: "12", labelKey: "params.eqSlope12" },
					{ value: "24", labelKey: "params.eqSlope24" },
					{ value: "48", labelKey: "params.eqSlope48" },
				],
			});
		}
		return list;
	}),
];

const EQ_PARAM_BY_KEY = new Map(EQ_PARAMS.map((param) => [param.key, param]));
export const EQ_PARAM_KEYS: ReadonlySet<string> = new Set(EQ_PARAM_BY_KEY.keys());

export function eqParamDefinition(key: string): ParamDefinition | null {
	return EQ_PARAM_BY_KEY.get(key) ?? null;
}

function numberOf(value: unknown, fallback: number, min: number, max: number): number {
	const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
	return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function slopeOf(value: unknown): EqSlope {
	const number = numberOf(value, DEFAULT_SLOPE, 0, Number.POSITIVE_INFINITY);
	return number >= 36 ? 48 : number >= 18 ? 24 : 12;
}

/** The clip's equalizer, defaults where a setting is not stored and each value held to its range. */
export function readEq(params: Record<string, unknown>): EqSettings {
	const bands = {} as Record<EqBand, EqBandState>;
	for (const band of EQ_BANDS) {
		const { kind, hz, keys } = EQ_BAND_SPECS[band];
		const db = keys.db ? numberOf(params[keys.db], 0, -EQ_DB_MAX, EQ_DB_MAX) : 0;
		bands[band] = {
			on: kind === "cut" ? params[keys.on ?? ""] === true : db !== 0,
			hz: numberOf(params[keys.hz], hz, EQ_HZ_MIN, EQ_HZ_MAX),
			db,
			q: keys.q ? numberOf(params[keys.q], DEFAULT_Q, EQ_Q_MIN, EQ_Q_MAX) : DEFAULT_Q,
			slope: keys.slope ? slopeOf(params[keys.slope]) : DEFAULT_SLOPE,
		};
	}
	return { bypass: params.eqBypass === true, bands };
}

/** The stored settings for a band's new state; the default ones as their defaults, so "reset" stores them. */
export function writeEqBand(band: EqBand, state: Partial<EqBandState>): Record<string, boolean | number | string> {
	const { kind, keys } = EQ_BAND_SPECS[band];
	const out: Record<string, boolean | number | string> = {};
	if (state.on !== undefined && keys.on) out[keys.on] = state.on;
	if (state.hz !== undefined) out[keys.hz] = Math.round(numberOf(state.hz, EQ_BAND_SPECS[band].hz, EQ_HZ_MIN, EQ_HZ_MAX));
	if (state.db !== undefined && keys.db) out[keys.db] = Math.round(numberOf(state.db, 0, -EQ_DB_MAX, EQ_DB_MAX) * 10) / 10;
	if (state.q !== undefined && keys.q) out[keys.q] = Math.round(numberOf(state.q, DEFAULT_Q, EQ_Q_MIN, EQ_Q_MAX) * 100) / 100;
	if (state.slope !== undefined && keys.slope && kind === "cut") out[keys.slope] = String(slopeOf(state.slope));
	return out;
}

/** The stored settings for a whole equalizer (a preset, or flat): every band, so nothing of the old one stays. */
export function writeEq(settings: { bypass?: boolean; bands: Partial<Record<EqBand, Partial<EqBandState>>> }): Record<string, boolean | number | string> {
	const out: Record<string, boolean | number | string> = { eqBypass: settings.bypass ?? false };
	for (const band of EQ_BANDS) {
		const state = settings.bands[band] ?? {};
		Object.assign(out, writeEqBand(band, {
			on: state.on ?? false,
			hz: state.hz ?? EQ_BAND_SPECS[band].hz,
			db: state.db ?? 0,
			q: state.q ?? DEFAULT_Q,
			slope: state.slope ?? DEFAULT_SLOPE,
		}));
	}
	return out;
}

export type EqFilterType = "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf";

/** One BiquadFilterNode's settings, as Web Audio takes them: Q in dB for lowpass and highpass. */
export interface EqFilter {
	type: EqFilterType;
	frequency: number;
	Q: number;
	gain: number;
}

/** Filters each band can use, in order: a 48 dB per octave cut is four second-order filters. */
const STAGES: Record<EqBand, number> = { lowCut: 4, low: 1, mid1: 1, mid2: 1, mid3: 1, high: 1, highCut: 4 };
export const EQ_STAGE_COUNT = EQ_BANDS.reduce((sum, band) => sum + STAGES[band], 0);

/** Butterworth: each stage's Q (in dB, as lowpass and highpass take it) for a cut made of `stages` filters. */
function butterworthQs(stages: number): number[] {
	return Array.from({ length: stages }, (_, k) => 20 * Math.log10(1 / (2 * Math.cos(((2 * k + 1) * Math.PI) / (4 * stages)))));
}

/**
 * Every filter stage of the equalizer, EQ_STAGE_COUNT of them in band order, null where a stage leaves
 * the sound as it is (a band that is off or flat, a gentler slope, or the whole equalizer bypassed).
 */
export function eqStages(settings: EqSettings): (EqFilter | null)[] {
	const stages: (EqFilter | null)[] = [];
	for (const band of EQ_BANDS) {
		const state = settings.bands[band];
		const { kind } = EQ_BAND_SPECS[band];
		const count = STAGES[band];
		if (settings.bypass || !state.on) {
			for (let i = 0; i < count; i++) stages.push(null);
			continue;
		}
		if (kind === "cut") {
			const qs = butterworthQs(state.slope / 12);
			for (let i = 0; i < count; i++) {
				stages.push(i < qs.length ? { type: band === "lowCut" ? "highpass" : "lowpass", frequency: state.hz, Q: qs[i], gain: 0 } : null);
			}
			continue;
		}
		const type = kind === "bell" ? "peaking" : band === "low" ? "lowshelf" : "highshelf";
		stages.push({ type, frequency: state.hz, Q: kind === "bell" ? state.q : 1, gain: state.db });
	}
	return stages;
}

/**
 * The settings of each of the EQ_STAGE_COUNT BiquadFilterNodes preview keeps for a clip: its stages,
 * and where a stage is off one that passes the sound unchanged (a flat bell, or a flat shelf at its
 * band's frequency, so turning the band up later only moves its gain).
 */
export function eqNodeSettings(settings: EqSettings): EqFilter[] {
	const stages = eqStages(settings);
	let index = 0;
	const nodes: EqFilter[] = [];
	for (const band of EQ_BANDS) {
		const { kind } = EQ_BAND_SPECS[band];
		const { hz, q } = settings.bands[band];
		for (let i = 0; i < STAGES[band]; i++) {
			const flat: EqFilter = kind === "shelf"
				? { type: band === "low" ? "lowshelf" : "highshelf", frequency: hz, Q: 1, gain: 0 }
				: { type: "peaking", frequency: hz, Q: kind === "bell" ? q : 1, gain: 0 };
			nodes.push(stages[index] ?? flat);
			index += 1;
		}
	}
	return nodes;
}

/** Whether the equalizer changes the sound at all. */
export function eqIsActive(settings: EqSettings): boolean {
	return eqStages(settings).some((stage) => stage !== null);
}

const PASS: Biquad = { b: [1, 0, 0], a: [0, 0] };

function normalized(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Biquad {
	return { b: [b0 / a0, b1 / a0, b2 / a0], a: [a1 / a0, a2 / a0] };
}

/**
 * The filter's coefficients, with the Web Audio specification's formulas and the edges a browser
 * handles (a frequency at or past half the sample rate), so the export matches a BiquadFilterNode.
 */
export function eqBiquad({ type, frequency, Q, gain }: EqFilter, sampleRate: number): Biquad {
	const f = Math.min(1, Math.max(0, frequency / (sampleRate / 2)));
	const A = 10 ** (gain / 40);
	if (type === "lowpass" || type === "highpass") {
		if (f >= 1) return type === "lowpass" ? PASS : { b: [0, 0, 0], a: [0, 0] };
		if (f <= 0) return type === "lowpass" ? { b: [0, 0, 0], a: [0, 0] } : PASS;
		const w0 = Math.PI * f;
		const cos = Math.cos(w0);
		const alpha = Math.sin(w0) / (2 * 10 ** (Q / 20));
		return type === "lowpass"
			? normalized((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha)
			: normalized((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
	}
	if (type === "peaking") {
		if (f <= 0 || f >= 1) return PASS;
		if (!(Q > 0)) return { b: [A * A, 0, 0], a: [0, 0] };
		const w0 = Math.PI * f;
		const cos = Math.cos(w0);
		const alpha = Math.sin(w0) / (2 * Q);
		return normalized(1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A);
	}
	// Shelves, with the specification's slope S = 1.
	const whole = { b: [A * A, 0, 0], a: [0, 0] } as Biquad;
	if (f >= 1) return type === "lowshelf" ? whole : PASS;
	if (f <= 0) return type === "lowshelf" ? PASS : whole;
	const w0 = Math.PI * f;
	const cos = Math.cos(w0);
	const alpha = (Math.sin(w0) / 2) * Math.SQRT2;
	const k = 2 * Math.sqrt(A) * alpha;
	return type === "lowshelf"
		? normalized(
			A * (A + 1 - (A - 1) * cos + k), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - k),
			A + 1 + (A - 1) * cos + k, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - k,
		)
		: normalized(
			A * (A + 1 + (A - 1) * cos + k), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - k),
			A + 1 - (A - 1) * cos + k, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - k,
		);
}

/** The equalizer's filters for the export, in order (none when it changes nothing). */
export function designEqFilters(settings: EqSettings, sampleRate: number): Biquad[] {
	return eqStages(settings).flatMap((stage) => (stage ? [eqBiquad(stage, sampleRate)] : []));
}

/** How much a filter raises (positive) or lowers the sound at `frequency`, in dB. */
export function biquadGainDb({ b, a }: Biquad, frequency: number, sampleRate: number): number {
	const w = (2 * Math.PI * frequency) / sampleRate;
	const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
	const numRe = b[0] + b[1] * c1 + b[2] * c2;
	const numIm = -(b[1] * s1 + b[2] * s2);
	const denRe = 1 + a[0] * c1 + a[1] * c2;
	const denIm = -(a[0] * s1 + a[1] * s2);
	const power = (numRe * numRe + numIm * numIm) / (denRe * denRe + denIm * denIm);
	return 10 * Math.log10(Math.max(power, 1e-30));
}

/** The equalizer's curve: its gain in dB at each frequency (for the graph). */
export function eqCurveDb(settings: EqSettings, frequencies: readonly number[], sampleRate = 48_000): number[] {
	const filters = designEqFilters(settings, sampleRate);
	return frequencies.map((frequency) => filters.reduce((sum, filter) => sum + biquadGainDb(filter, frequency, sampleRate), 0));
}

export const EQ_PRESETS = [
	"flat", "clearVoice", "podcastVoice", "deMud", "warm", "speechRolloff", "rumble100",
	"bassBoost", "bassCut", "trebleBoost", "trebleCut", "telephone", "amRadio",
] as const;
export type EqPreset = (typeof EQ_PRESETS)[number];

/** Starting points; each sets every band (the others flat). */
export const EQ_PRESET_BANDS: Record<EqPreset, Partial<Record<EqBand, Partial<EqBandState>>>> = {
	flat: {},
	clearVoice: { lowCut: { on: true, hz: 80, slope: 24 }, mid1: { hz: 300, db: -3, q: 1 }, mid3: { hz: 3500, db: 3, q: 0.8 }, high: { hz: 10_000, db: 2 } },
	podcastVoice: {
		lowCut: { on: true, hz: 90, slope: 24 }, low: { hz: 150, db: 2 }, mid1: { hz: 350, db: -3, q: 1.2 },
		mid3: { hz: 4000, db: 2.5, q: 1 }, high: { hz: 12_000, db: 1.5 },
	},
	deMud: { mid1: { hz: 300, db: -5, q: 1.4 } },
	warm: { low: { hz: 180, db: 3 }, high: { hz: 9000, db: -2 } },
	speechRolloff: { lowCut: { on: true, hz: 80, slope: 24 } },
	rumble100: { lowCut: { on: true, hz: 100, slope: 48 } },
	bassBoost: { low: { hz: 150, db: 8 } },
	bassCut: { low: { hz: 250, db: -12 } },
	trebleBoost: { high: { hz: 4000, db: 8 } },
	trebleCut: { high: { hz: 4000, db: -12 } },
	telephone: { lowCut: { on: true, hz: 300, slope: 24 }, highCut: { on: true, hz: 3400, slope: 24 } },
	amRadio: { lowCut: { on: true, hz: 200, slope: 24 }, highCut: { on: true, hz: 4500, slope: 24 } },
};
