// Three processors that turn a clip's sound down by its level, each a part of the clip's chain
// (media/audio-chain): a noise gate quiets the room between words, a de-esser turns down only sharp
// S sounds, and a limiter keeps the clip under a ceiling. As with the compressor
// (media/audio-compressor), each kernel is one self-contained function: the export calls it sample by
// sample, and preview runs its source text inside an AudioWorklet, so preview and export match.
// A setting is stored on the clip only once it is changed; a clip without `gateOn` (`deessOn`,
// `limitOn`) has no gate (de-esser, limiter).

import type { ParamDefinition } from "@/params";
import type { StaticMessageKey } from "@/i18n/translate";

export const DYNAMICS_FX = ["gate", "deess", "limit"] as const;
export type DynamicsFx = (typeof DYNAMICS_FX)[number];

export interface DynamicsField {
	/** The setting's name in `DynamicsSettings.values`. */
	name: string;
	/** The clip parameter it is stored as. */
	key: string;
	labelKey: StaticMessageKey;
	min: number;
	max: number;
	fallback: number;
	step: number;
	suffix: string;
	scrubPerPixel: number;
	slider: NonNullable<Extract<ParamDefinition, { type: "number" }>["slider"]>;
}

export interface DynamicsSettings {
	on: boolean;
	/** Each field's value by its name, held to its range. */
	values: Readonly<Record<string, number>>;
}

/** A processor's per-sample work, the same in export and preview. */
export interface DynamicsKernel {
	/** Its settings, the fields' values in the spec's order. */
	set: (values: readonly number[]) => void;
	/** One stereo frame, processed in place. */
	run: (frame: Float64Array) => void;
	/** What it hears right now (linear): the level it compares with its threshold or ceiling. */
	level: () => number;
	/** The gain it applies right now (linear, 1 or less); the de-esser's on the sound above its frequency. */
	gain: () => number;
}

/**
 * A noise gate: below the threshold, after `hold` ms, it turns the sound down by `reduction` dB over
 * `release` ms, and opens again over `attack` ms once the sound is back. It listens to the louder
 * channel, letting go over about 5 ms so the dips of one wave do not close it.
 * Values: threshold (dB), reduction (dB, 0 or less), attack, hold, release (ms).
 * Self-contained, with plain syntax and no outside names: preview builds its worklet from this source.
 */
export function gateKernel(sampleRate: number): DynamicsKernel {
	var threshold = 1;
	var floor = 1;
	var attackCoef = 0;
	var releaseCoef = 0;
	var holdSamples = 0;
	var detectCoef = Math.exp(-1 / (0.005 * sampleRate));
	var envelope = 0;
	var held = 0;
	var gain = 1;
	var started = false;
	function coefficient(ms: number): number {
		return ms > 0 ? Math.exp(-1 / ((ms / 1000) * sampleRate)) : 0;
	}
	return {
		set: function (values: readonly number[]) {
			threshold = Math.pow(10, values[0] / 20);
			floor = Math.pow(10, Math.min(0, values[1]) / 20);
			attackCoef = coefficient(values[2]);
			holdSamples = Math.round((values[3] / 1000) * sampleRate);
			releaseCoef = coefficient(values[4]);
			// It starts closed: a quiet start is already down at the clip's first sample.
			if (!started) {
				started = true;
				gain = floor;
			}
		},
		run: function (frame: Float64Array) {
			var peak = Math.max(Math.abs(frame[0]), Math.abs(frame[1]));
			// A broken sample (Infinity, NaN) is not heard: it must not open the gate.
			if (!(peak < Infinity)) peak = 0;
			envelope = peak > envelope ? peak : envelope * detectCoef;
			var target = floor;
			if (envelope >= threshold) {
				held = holdSamples;
				target = 1;
			} else if (held > 0) {
				held--;
				target = 1;
			}
			var coef = target > gain ? attackCoef : releaseCoef;
			gain = coef * gain + (1 - coef) * target;
			// Settled exactly, so an open gate leaves the sound untouched.
			if (Math.abs(gain - target) < 1e-7) gain = target;
			if (gain !== 1) {
				frame[0] *= gain;
				frame[1] *= gain;
			}
		},
		level: function () {
			return envelope;
		},
		gain: function () {
			return gain;
		},
	};
}

/**
 * A de-esser: it listens above `frequency` (a Butterworth highpass) and, while that is over the
 * threshold, turns down the part of the sound above the frequency (what a Butterworth lowpass leaves),
 * down to the threshold but by at most `amount` dB. It catches an S in about half a millisecond and lets
 * go over about 60 ms. Below the threshold the sound passes untouched; the turned-down sound is never
 * louder than the original at any frequency (the low part plus a share of the rest).
 * Values: frequency (Hz), threshold (dB), amount (dB, 0 or more).
 * Self-contained, with plain syntax and no outside names: preview builds its worklet from this source.
 */
export function deesserKernel(sampleRate: number): DynamicsKernel {
	// One state-variable filter in Simper's trapezoidal form (steady when its frequency moves) gives the
	// lowpass and the highpass: its coefficients and, per channel, its two states.
	var a1 = 0;
	var a2 = 0;
	var a3 = 0;
	var leftState1 = 0;
	var leftState2 = 0;
	var rightState1 = 0;
	var rightState2 = 0;
	var threshold = 1;
	var thresholdDb = 0;
	var amount = 0;
	var attackCoef = Math.exp(-1 / (0.0005 * sampleRate));
	var releaseCoef = Math.exp(-1 / (0.06 * sampleRate));
	// The high part's reduction now, in dB, and its gain.
	var smoothed = 0;
	var gain = 1;
	var band = 0;
	return {
		set: function (values: readonly number[]) {
			var frequency = Math.min(Math.max(values[0], 20), sampleRate * 0.45);
			var g = Math.tan((Math.PI * frequency) / sampleRate);
			a1 = 1 / (1 + g * (g + Math.SQRT2));
			a2 = g * a1;
			a3 = g * a2;
			thresholdDb = values[1];
			threshold = Math.pow(10, thresholdDb / 20);
			amount = values[2] > 0 ? values[2] : 0;
		},
		run: function (frame: Float64Array) {
			var left = frame[0];
			var v3 = left - leftState2;
			var v1 = a1 * leftState1 + a2 * v3;
			var v2 = leftState2 + a2 * leftState1 + a3 * v3;
			leftState1 = 2 * v1 - leftState1;
			leftState2 = 2 * v2 - leftState2;
			var leftLow = v2;
			var leftHigh = left - Math.SQRT2 * v1 - v2;
			var right = frame[1];
			v3 = right - rightState2;
			v1 = a1 * rightState1 + a2 * v3;
			v2 = rightState2 + a2 * rightState1 + a3 * v3;
			rightState1 = 2 * v1 - rightState1;
			rightState2 = 2 * v2 - rightState2;
			var rightLow = v2;
			var rightHigh = right - Math.SQRT2 * v1 - v2;
			// A broken sample must not leave the filter stuck.
			if (!(Math.abs(leftState1) + Math.abs(leftState2) + Math.abs(rightState1) + Math.abs(rightState2) < 1e9)) {
				leftState1 = 0;
				leftState2 = 0;
				rightState1 = 0;
				rightState2 = 0;
			}
			var peak = Math.max(Math.abs(leftHigh), Math.abs(rightHigh));
			if (!(peak <= 10)) peak = 10;
			band = peak;
			var target = 0;
			if (peak > threshold) {
				var over = 20 * Math.log10(peak) - thresholdDb;
				target = over < amount ? -over : -amount;
			}
			var coef = target < smoothed ? attackCoef : releaseCoef;
			smoothed = coef * smoothed + (1 - coef) * target;
			// Let go all the way once it is too little to hear: the sound passes untouched.
			if (smoothed > -1e-6) {
				smoothed = 0;
				gain = 1;
				return;
			}
			gain = Math.pow(10, smoothed / 20);
			frame[0] = leftLow + gain * (left - leftLow);
			frame[1] = rightLow + gain * (right - rightLow);
		},
		level: function () {
			return band;
		},
		gain: function () {
			return gain;
		},
	};
}

/**
 * A limiter: no sample comes out over the ceiling. A peak over it is turned down at once, from that
 * very sample (no look-ahead, so the clip keeps its timing), and the gain comes back over `release` ms.
 * A broken sample (Infinity, NaN) comes out silent and leaves the gain as it was.
 * Values: ceiling (dB), release (ms).
 * Self-contained, with plain syntax and no outside names: preview builds its worklet from this source.
 */
export function limiterKernel(sampleRate: number): DynamicsKernel {
	var ceiling = 1;
	var releaseCoef = 0;
	var gain = 1;
	var peak = 0;
	return {
		set: function (values: readonly number[]) {
			ceiling = Math.pow(10, Math.min(0, values[0]) / 20);
			releaseCoef = values[1] > 0 ? Math.exp(-1 / ((values[1] / 1000) * sampleRate)) : 0;
		},
		run: function (frame: Float64Array) {
			var loudest = Math.max(Math.abs(frame[0]), Math.abs(frame[1]));
			if (!(loudest < Infinity)) {
				frame[0] = 0;
				frame[1] = 0;
				return;
			}
			peak = loudest;
			// Back toward no reduction at the release's pace, but never more than keeps this sample under the ceiling.
			var free = releaseCoef * gain + (1 - releaseCoef);
			var need = peak > ceiling ? ceiling / peak : 1;
			gain = free < need ? free : need;
			// All the way back once too little is left to hear, only while this sample is under the ceiling anyway.
			if (need === 1 && gain > 1 - 1e-6) gain = 1;
			if (gain !== 1) {
				frame[0] *= gain;
				frame[1] *= gain;
			}
		},
		level: function () {
			return peak;
		},
		gain: function () {
			return gain;
		},
	};
}

interface DynamicsSpec {
	onKey: string;
	onLabelKey: StaticMessageKey;
	fields: readonly DynamicsField[];
	processor: string;
	kernel: (sampleRate: number) => DynamicsKernel;
	/** Whether, switched on, the settings change the sound at all. */
	works: (values: Readonly<Record<string, number>>) => boolean;
	presets: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

const ms = "ms";

export const DYNAMICS_SPECS: Record<DynamicsFx, DynamicsSpec> = {
	gate: {
		onKey: "gateOn",
		onLabelKey: "params.gateOn",
		fields: [
			{ name: "threshold", key: "gateThreshold", labelKey: "params.gateThreshold", min: -80, max: 0, fallback: -45, step: 0.1, suffix: "dB", scrubPerPixel: 0.1, slider: {} },
			{ name: "reduction", key: "gateReduction", labelKey: "params.gateReduction", min: -100, max: 0, fallback: -24, step: 0.1, suffix: "dB", scrubPerPixel: 0.2, slider: { detent: -24 } },
			{ name: "attack", key: "gateAttack", labelKey: "params.gateAttack", min: 0, max: 100, fallback: 1, step: 0.1, suffix: ms, scrubPerPixel: 0.1, slider: { min: 0, max: 50, curve: "quadratic" } },
			{ name: "hold", key: "gateHold", labelKey: "params.gateHold", min: 0, max: 1000, fallback: 60, step: 1, suffix: ms, scrubPerPixel: 1, slider: { min: 0, max: 500, curve: "quadratic" } },
			{ name: "release", key: "gateRelease", labelKey: "params.gateRelease", min: 5, max: 3000, fallback: 150, step: 1, suffix: ms, scrubPerPixel: 2, slider: { min: 5, max: 1000, curve: "log" } },
		],
		processor: "bopcut-gate",
		kernel: gateKernel,
		works: (values) => values.reduction < 0,
		presets: {
			softenRoom: { threshold: -50, reduction: -12, attack: 1, hold: 80, release: 200 },
			quietRoom: { threshold: -45, reduction: -24, attack: 1, hold: 60, release: 150 },
			silenceGaps: { threshold: -40, reduction: -100, attack: 0.5, hold: 50, release: 100 },
		},
	},
	deess: {
		onKey: "deessOn",
		onLabelKey: "params.deessOn",
		fields: [
			{ name: "frequency", key: "deessFrequency", labelKey: "params.deessFrequency", min: 4000, max: 10000, fallback: 6000, step: 10, suffix: "Hz", scrubPerPixel: 10, slider: { curve: "log" } },
			{ name: "threshold", key: "deessThreshold", labelKey: "params.deessThreshold", min: -60, max: 0, fallback: -30, step: 0.1, suffix: "dB", scrubPerPixel: 0.1, slider: {} },
			{ name: "amount", key: "deessAmount", labelKey: "params.deessAmount", min: 0, max: 24, fallback: 6, step: 0.1, suffix: "dB", scrubPerPixel: 0.1, slider: {} },
		],
		processor: "bopcut-deesser",
		kernel: deesserKernel,
		works: (values) => values.amount > 0,
		presets: {
			deeperVoice: { frequency: 5000, threshold: -30, amount: 6 },
			higherVoice: { frequency: 7500, threshold: -30, amount: 6 },
			gentle: { frequency: 6000, threshold: -26, amount: 3 },
			strong: { frequency: 6000, threshold: -36, amount: 12 },
		},
	},
	limit: {
		onKey: "limitOn",
		onLabelKey: "params.limitOn",
		fields: [
			{ name: "ceiling", key: "limitCeiling", labelKey: "params.limitCeiling", min: -24, max: 0, fallback: -1, step: 0.1, suffix: "dB", scrubPerPixel: 0.05, slider: { detent: -1 } },
			{ name: "release", key: "limitRelease", labelKey: "params.limitRelease", min: 1, max: 1000, fallback: 50, step: 1, suffix: ms, scrubPerPixel: 1, slider: { curve: "log" } },
		],
		processor: "bopcut-limiter",
		kernel: limiterKernel,
		works: () => true,
		presets: {
			catchPeaks: { ceiling: -1, release: 50 },
			headroom: { ceiling: -3, release: 80 },
			smooth: { ceiling: -1, release: 300 },
		},
	},
};

function paramsOf(fx: DynamicsFx): ParamDefinition[] {
	const spec = DYNAMICS_SPECS[fx];
	return [
		{ key: spec.onKey, labelKey: spec.onLabelKey, type: "boolean", default: false, keyframable: false },
		...spec.fields.map((field): ParamDefinition => ({
			key: field.key,
			labelKey: field.labelKey,
			type: "number",
			default: field.fallback,
			min: field.min,
			max: field.max,
			step: field.step,
			keyframable: false,
			scrubPerPixel: field.scrubPerPixel,
			slider: field.slider,
		})),
	];
}

/** Each processor's settings as clip parameters: kept out of the parameter list, read here and by "paste attributes". */
export const DYNAMICS_PARAMS: Record<DynamicsFx, readonly ParamDefinition[]> = {
	gate: paramsOf("gate"),
	deess: paramsOf("deess"),
	limit: paramsOf("limit"),
};

const PARAM_BY_KEY = new Map(DYNAMICS_FX.flatMap((fx) => DYNAMICS_PARAMS[fx].map((param) => [param.key, param] as const)));
/** Every gate, de-esser and limiter setting's key. */
export const DYNAMICS_PARAM_KEYS: ReadonlySet<string> = new Set(PARAM_BY_KEY.keys());
const keysOf = (fx: DynamicsFx): ReadonlySet<string> => new Set(DYNAMICS_PARAMS[fx].map((param) => param.key));
const KEYS_BY_FX: Record<DynamicsFx, ReadonlySet<string>> = { gate: keysOf("gate"), deess: keysOf("deess"), limit: keysOf("limit") };

export function dynamicsParamKeys(fx: DynamicsFx): ReadonlySet<string> {
	return KEYS_BY_FX[fx];
}

export function dynamicsParamDefinition(key: string): ParamDefinition | null {
	return PARAM_BY_KEY.get(key) ?? null;
}

export function isDynamicsFx(fx: string): fx is DynamicsFx {
	return (DYNAMICS_FX as readonly string[]).includes(fx);
}

function numberOf(value: unknown, { min, max, fallback }: DynamicsField): number {
	const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
	return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

export function defaultDynamics(fx: DynamicsFx): DynamicsSettings {
	return { on: false, values: Object.fromEntries(DYNAMICS_SPECS[fx].fields.map((field) => [field.name, field.fallback])) };
}

/** The clip's gate (de-esser, limiter): defaults where a setting is not stored, each value held to its range. */
export function readDynamics(fx: DynamicsFx, params: Record<string, unknown>): DynamicsSettings {
	const spec = DYNAMICS_SPECS[fx];
	return {
		on: params[spec.onKey] === true,
		values: Object.fromEntries(spec.fields.map((field) => [field.name, numberOf(params[field.key], field)])),
	};
}

/** The stored settings for a change, each rounded to its step. */
export function writeDynamics(fx: DynamicsFx, change: { on?: boolean; values?: Readonly<Record<string, number>> }): Record<string, boolean | number> {
	const spec = DYNAMICS_SPECS[fx];
	const out: Record<string, boolean | number> = {};
	if (change.on !== undefined) out[spec.onKey] = change.on;
	for (const field of spec.fields) {
		const value = change.values?.[field.name];
		if (value === undefined) continue;
		const rounded = Math.round(numberOf(value, field) / field.step) * field.step;
		// 0.1 steps: no 0.30000000000000004 in a project file.
		out[field.key] = Number(rounded.toFixed(field.step < 1 ? 1 : 0));
	}
	return out;
}

/** Whether it changes the sound at all. */
export function dynamicsIsActive(fx: DynamicsFx, settings: DynamicsSettings): boolean {
	return settings.on && DYNAMICS_SPECS[fx].works(settings.values);
}

/** The values as its kernel takes them, in the spec's order. */
export function dynamicsKernelValues(fx: DynamicsFx, settings: DynamicsSettings): number[] {
	return DYNAMICS_SPECS[fx].fields.map((field) => settings.values[field.name] ?? field.fallback);
}

/** A kernel set to the settings, for the export. */
export function createDynamicsKernel(fx: DynamicsFx, settings: DynamicsSettings, sampleRate: number): DynamicsKernel {
	const kernel = DYNAMICS_SPECS[fx].kernel(sampleRate);
	kernel.set(dynamicsKernelValues(fx, settings));
	return kernel;
}

/** The preset the settings match, or null when they are the person's own. */
export function matchingDynamicsPreset(fx: DynamicsFx, settings: DynamicsSettings): string | null {
	const { presets, fields } = DYNAMICS_SPECS[fx];
	for (const [name, values] of Object.entries(presets)) {
		if (fields.every((field) => Math.abs((settings.values[field.name] ?? field.fallback) - values[field.name]) < field.step / 2)) return name;
	}
	return null;
}

/** What the worklet takes as its settings: whether it works and its kernel's values. */
export interface DynamicsWorkletSettings {
	active: boolean;
	values: number[];
}

export function dynamicsWorkletSettings(fx: DynamicsFx, settings: DynamicsSettings): DynamicsWorkletSettings {
	return { active: dynamicsIsActive(fx, settings), values: dynamicsKernelValues(fx, settings) };
}

/** Messages per second a processor sends for its meter, once asked. */
const METER_RATE = 30;

function processorSource(name: string, kernel: (sampleRate: number) => DynamicsKernel): string {
	return `{
const createKernel = (${kernel.toString()});
class DynamicsProcessor extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this.kernel = createKernel(sampleRate);
		this.frame = new Float64Array(2);
		this.on = false;
		this.meter = false;
		this.alive = true;
		this.frames = 0;
		this.loudest = 0;
		this.least = 1;
		const first = options && options.processorOptions && options.processorOptions.settings;
		if (first) this.apply(first);
		this.port.onmessage = ({ data }) => {
			if (data.settings) this.apply(data.settings);
			if (data.meter !== undefined) {
				this.meter = data.meter;
				this.frames = 0;
				this.loudest = 0;
				this.least = 1;
			}
			if (data.stop) this.alive = false;
		};
	}
	apply(s) {
		// Turned on, it starts fresh, as a clip's export does at its start.
		if (s.active && !this.on) this.kernel = createKernel(sampleRate);
		this.kernel.set(s.values);
		this.on = s.active;
	}
	process(inputs, outputs) {
		const input = inputs[0];
		const output = outputs[0];
		const left = input[0];
		const right = input[1] || left;
		if (!left) return this.alive;
		const frame = this.frame;
		for (let i = 0; i < left.length; i++) {
			frame[0] = left[i];
			frame[1] = right[i];
			if (this.on) {
				this.kernel.run(frame);
				if (this.meter) {
					const level = this.kernel.level();
					if (level > this.loudest) this.loudest = level;
					const gain = this.kernel.gain();
					if (gain < this.least) this.least = gain;
				}
			}
			output[0][i] = frame[0];
			output[1][i] = frame[1];
		}
		if (this.meter) {
			this.frames += left.length;
			if (this.frames >= sampleRate / ${METER_RATE}) {
				this.port.postMessage({
					reduction: this.least < 1 ? 20 * Math.log10(Math.max(this.least, 1e-6)) : 0,
					level: this.loudest > 1e-6 ? 20 * Math.log10(this.loudest) : -120,
				});
				this.frames = 0;
				this.loudest = 0;
				this.least = 1;
			}
		}
		return this.alive;
	}
}
registerProcessor(${JSON.stringify(name)}, DynamicsProcessor);
}
`;
}

/**
 * The AudioWorklet module with the three processors, each its kernel above run on the clip's stereo
 * sound. Its first settings come in `processorOptions.settings`, later ones as `{ settings }` messages,
 * both DynamicsWorkletSettings; `{ meter: true }` asks for `{ reduction, level }` (dB: its deepest
 * reduction and the loudest it heard) about METER_RATE times a second until `{ meter: false }`, and
 * `{ stop: true }` lets it end.
 */
export function dynamicsWorkletSource(): string {
	return DYNAMICS_FX.map((fx) => processorSource(DYNAMICS_SPECS[fx].processor, DYNAMICS_SPECS[fx].kernel)).join("");
}
