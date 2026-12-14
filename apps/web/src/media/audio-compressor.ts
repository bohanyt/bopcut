// A compressor on a clip's sound, after its equalizer and before its audio effect: above the threshold,
// the sound rises `ratio` times less, with a soft knee, attack and release, then make-up gain. It is a
// feed-forward compressor that reads the louder of the two channels, so both are turned down
// together. One kernel does the work for both paths: the export calls it sample by sample, and
// preview runs the same source text inside an AudioWorklet, so a clip sounds the same in both.
// A setting is stored on the clip only once it is changed; a clip without `compOn` has no compressor.
// A threshold, ratio, knee or make-up change while the sound plays glides there over about 10 ms, so
// dragging one does not click; attack and release apply at once.

import type { ParamDefinition } from "@/params";

export const COMP_THRESHOLD_MIN = -60;
/** The highest ratio, which counts as ∞: nothing over the threshold gets through (a limiter). */
export const COMP_RATIO_MAX = 100;
export const COMP_KNEE_MAX = 24;
export const COMP_MAKEUP_MIN = -12;
export const COMP_MAKEUP_MAX = 24;

export interface CompressorSettings {
	on: boolean;
	/** dBFS where it starts to turn the sound down. */
	threshold: number;
	/** 4 means 4 dB over the threshold comes out as 1 dB over. 1 does nothing. */
	ratio: number;
	/** How fast it turns down once the sound is over, in ms. */
	attack: number;
	/** How fast it lets go once the sound falls back, in ms. */
	release: number;
	/** The width of the soft bend around the threshold, in dB; 0 is a hard knee. */
	knee: number;
	/** Gain after it, in dB, to bring the level back up. */
	makeup: number;
	/** Make-up gain chosen by itself, so a 0 dBFS sound comes out at 0 dBFS; `makeup` is then unused. */
	autoMakeup: boolean;
}

interface Range { key: string; min: number; max: number; fallback: number; step: number }

const RANGES: Record<Exclude<keyof CompressorSettings, "on" | "autoMakeup">, Range> = {
	threshold: { key: "compThreshold", min: COMP_THRESHOLD_MIN, max: 0, fallback: -18, step: 0.1 },
	ratio: { key: "compRatio", min: 1, max: COMP_RATIO_MAX, fallback: 4, step: 0.1 },
	attack: { key: "compAttack", min: 0, max: 300, fallback: 10, step: 0.1 },
	release: { key: "compRelease", min: 5, max: 3000, fallback: 150, step: 1 },
	knee: { key: "compKnee", min: 0, max: COMP_KNEE_MAX, fallback: 6, step: 0.1 },
	makeup: { key: "compMakeup", min: COMP_MAKEUP_MIN, max: COMP_MAKEUP_MAX, fallback: 0, step: 0.1 },
};
export const COMP_FIELDS = ["threshold", "ratio", "attack", "release", "knee", "makeup"] as const;
export type CompressorField = (typeof COMP_FIELDS)[number];

export const DEFAULT_COMPRESSOR: CompressorSettings = {
	on: false,
	threshold: RANGES.threshold.fallback,
	ratio: RANGES.ratio.fallback,
	attack: RANGES.attack.fallback,
	release: RANGES.release.fallback,
	knee: RANGES.knee.fallback,
	makeup: RANGES.makeup.fallback,
	autoMakeup: false,
};

/** The compressor's settings as clip parameters: kept out of the parameter list, read here and by "paste attributes". */
export const COMP_PARAMS: readonly ParamDefinition[] = [
	{ key: "compOn", labelKey: "params.compOn", type: "boolean", default: false, keyframable: false },
	{
		key: "compThreshold", labelKey: "params.compThreshold", type: "number", default: RANGES.threshold.fallback,
		min: RANGES.threshold.min, max: 0, step: 0.1, keyframable: false, scrubPerPixel: 0.1, slider: {},
	},
	{
		key: "compRatio", labelKey: "params.compRatio", type: "number", default: RANGES.ratio.fallback,
		min: 1, max: COMP_RATIO_MAX, step: 0.1, keyframable: false, scrubPerPixel: 0.05, slider: { curve: "log" },
	},
	{
		key: "compAttack", labelKey: "params.compAttack", type: "number", default: RANGES.attack.fallback,
		min: 0, max: RANGES.attack.max, step: 0.1, keyframable: false, scrubPerPixel: 0.2, slider: { min: 0, max: 100, curve: "quadratic" },
	},
	{
		key: "compRelease", labelKey: "params.compRelease", type: "number", default: RANGES.release.fallback,
		min: RANGES.release.min, max: RANGES.release.max, step: 1, keyframable: false, scrubPerPixel: 2, slider: { min: 5, max: 1000, curve: "log" },
	},
	{
		key: "compKnee", labelKey: "params.compKnee", type: "number", default: RANGES.knee.fallback,
		min: 0, max: COMP_KNEE_MAX, step: 0.1, keyframable: false, scrubPerPixel: 0.1, slider: {},
	},
	{
		key: "compMakeup", labelKey: "params.compMakeup", type: "number", default: RANGES.makeup.fallback,
		min: COMP_MAKEUP_MIN, max: COMP_MAKEUP_MAX, step: 0.1, keyframable: false, scrubPerPixel: 0.1, slider: { detent: 0 },
	},
	{ key: "compAutoMakeup", labelKey: "params.compAutoMakeup", type: "boolean", default: false, keyframable: false },
];

const COMP_PARAM_BY_KEY = new Map(COMP_PARAMS.map((param) => [param.key, param]));
export const COMP_PARAM_KEYS: ReadonlySet<string> = new Set(COMP_PARAM_BY_KEY.keys());

export function compParamDefinition(key: string): ParamDefinition | null {
	return COMP_PARAM_BY_KEY.get(key) ?? null;
}

export function compFieldKey(field: CompressorField): string {
	return RANGES[field].key;
}

function numberOf(value: unknown, { min, max, fallback }: Range): number {
	const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
	return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/** The clip's compressor, defaults where a setting is not stored and each value held to its range. */
export function readCompressor(params: Record<string, unknown>): CompressorSettings {
	const settings = { on: params.compOn === true, autoMakeup: params.compAutoMakeup === true } as CompressorSettings;
	for (const field of COMP_FIELDS) settings[field] = numberOf(params[RANGES[field].key], RANGES[field]);
	return settings;
}

/** How far over the threshold a level still rises per dB: 1 at 1:1, 0 at ∞. */
function riseOf(ratio: number): number {
	return ratio >= COMP_RATIO_MAX ? 0 : 1 / ratio;
}

/** The static reduction at a steady input level (dB, 0 or less), soft knee included. */
function reductionAt({ threshold, ratio, knee }: CompressorSettings, inputDb: number): number {
	const over = inputDb - threshold;
	const slope = riseOf(ratio) - 1;
	if (2 * over < -knee) return 0;
	if (knee > 0 && 2 * Math.abs(over) <= knee) return (slope * (over + knee / 2) ** 2) / (2 * knee);
	return slope * over;
}

/**
 * The make-up gain it applies (dB): the setting, or with auto make-up what brings 0 dBFS back to
 * 0 dBFS, held to the setting's range.
 */
export function compressorMakeupDb(settings: CompressorSettings): number {
	return settings.autoMakeup ? Math.min(COMP_MAKEUP_MAX, -reductionAt(settings, 0)) : settings.makeup;
}

/** The settings as the processor runs them: auto make-up turned into its gain. */
export function resolveCompressor(settings: CompressorSettings): CompressorSettings {
	return settings.autoMakeup ? { ...settings, makeup: compressorMakeupDb(settings), autoMakeup: false } : settings;
}

/** Whether the compressor changes the sound at all. */
export function compressorIsActive(settings: CompressorSettings): boolean {
	return settings.on && (settings.ratio > 1 || compressorMakeupDb(settings) !== 0);
}

/** The stored settings for a change, each rounded to its step. */
export function writeCompressor(settings: Partial<CompressorSettings>): Record<string, boolean | number> {
	const out: Record<string, boolean | number> = {};
	if (settings.on !== undefined) out.compOn = settings.on;
	if (settings.autoMakeup !== undefined) out.compAutoMakeup = settings.autoMakeup;
	for (const field of COMP_FIELDS) {
		const value = settings[field];
		if (value === undefined) continue;
		const range = RANGES[field];
		out[range.key] = Math.round(numberOf(value, range) / range.step) * range.step;
		// 0.1 steps: no 0.30000000000000004 in a project file.
		out[range.key] = Number((out[range.key] as number).toFixed(range.step < 1 ? 1 : 0));
	}
	return out;
}

/**
 * The output level for a steady input level (both dBFS), make-up gain included: the curve the
 * section draws. The soft knee follows Giannoulis, Massberg and Reiss (2012).
 */
export function compressorCurveDb(settings: CompressorSettings, inputDb: number): number {
	if (!settings.on) return inputDb;
	return inputDb + reductionAt(settings, inputDb) + compressorMakeupDb(settings);
}

export interface CompressorKernel {
	set: (threshold: number, ratio: number, attack: number, release: number, knee: number, makeup: number) => void;
	/** One stereo frame: the gain (linear) for both channels. */
	gain: (left: number, right: number) => number;
	/** How far it turns the sound down right now, in dB (0 or less; make-up not counted). */
	reduction: () => number;
}

/**
 * The compressor's per-sample work. It must stay self-contained, with plain syntax and no outside
 * names: preview builds its AudioWorklet from this function's source text.
 */
export function compressorKernel(sampleRate: number): CompressorKernel {
	// What it runs with now and, while a change glides, where it is going: threshold and knee in dB,
	// slope the dB lost per dB over (0 at 1:1, -1 at ∞), make-up in dB.
	var threshold = -18;
	var slope = -0.75;
	var knee = 6;
	var makeupDb = 0;
	var toThreshold = threshold;
	var toSlope = slope;
	var toKnee = knee;
	var toMakeupDb = makeupDb;
	var gliding = false;
	var started = false;
	var makeup = 1;
	var attackCoef = 0;
	var releaseCoef = 0;
	// About 10 ms to reach a changed setting.
	var glideCoef = Math.exp(-1 / (0.01 * sampleRate));
	// The smoothed reduction, in dB.
	var smoothed = 0;
	function coefficient(ms: number): number {
		return ms > 0 ? Math.exp(-1 / ((ms / 1000) * sampleRate)) : 0;
	}
	function glide(): void {
		threshold = glideCoef * threshold + (1 - glideCoef) * toThreshold;
		slope = glideCoef * slope + (1 - glideCoef) * toSlope;
		knee = glideCoef * knee + (1 - glideCoef) * toKnee;
		makeupDb = glideCoef * makeupDb + (1 - glideCoef) * toMakeupDb;
		if (Math.abs(threshold - toThreshold) < 1e-4 && Math.abs(slope - toSlope) < 1e-6 && Math.abs(knee - toKnee) < 1e-4 && Math.abs(makeupDb - toMakeupDb) < 1e-4) {
			threshold = toThreshold;
			slope = toSlope;
			knee = toKnee;
			makeupDb = toMakeupDb;
			gliding = false;
		}
		makeup = Math.pow(10, makeupDb / 20);
	}
	return {
		set: function (nextThreshold: number, nextRatio: number, attack: number, release: number, nextKnee: number, nextMakeupDb: number) {
			toThreshold = nextThreshold;
			// 100 (the highest ratio) is ∞.
			toSlope = nextRatio >= 100 ? -1 : nextRatio <= 1 ? 0 : 1 / nextRatio - 1;
			toKnee = nextKnee < 0 ? 0 : nextKnee;
			toMakeupDb = nextMakeupDb;
			attackCoef = coefficient(attack);
			releaseCoef = coefficient(release);
			// Its first settings are there from the first sample; later ones glide.
			if (started) {
				gliding = true;
				return;
			}
			started = true;
			threshold = toThreshold;
			slope = toSlope;
			knee = toKnee;
			makeupDb = toMakeupDb;
			makeup = Math.pow(10, makeupDb / 20);
		},
		gain: function (left: number, right: number) {
			if (gliding) glide();
			var peak = Math.max(Math.abs(left), Math.abs(right));
			var level = peak > 1e-6 ? 20 * Math.log10(peak) : -120;
			// A broken sample (Infinity) must not leave it stuck at no sound.
			if (level > 120) level = 120;
			var over = level - threshold;
			var target = 0;
			if (2 * over < -knee) target = 0;
			else if (knee > 0 && 2 * Math.abs(over) <= knee) target = (slope * (over + knee / 2) * (over + knee / 2)) / (2 * knee);
			else target = slope * over;
			var coef = target < smoothed ? attackCoef : releaseCoef;
			smoothed = coef * smoothed + (1 - coef) * target;
			// Let go all the way once it is too little to hear, so quiet stretches cost no work.
			if (smoothed > -1e-6) {
				smoothed = 0;
				return makeup;
			}
			return Math.pow(10, smoothed / 20) * makeup;
		},
		reduction: function () {
			return smoothed;
		},
	};
}

export function setKernel(kernel: CompressorKernel, settings: CompressorSettings): void {
	kernel.set(settings.threshold, settings.ratio, settings.attack, settings.release, settings.knee, compressorMakeupDb(settings));
}

/** The AudioWorklet processor preview registers, named so. */
export const COMPRESSOR_PROCESSOR = "bopcut-compressor";
/** Messages per second the processor sends for the meter, once asked. */
const METER_RATE = 30;

/**
 * The AudioWorklet module: the kernel above, run on the clip's stereo sound. Its first settings come in
 * `processorOptions.settings`, later ones as `{ settings }` messages, both resolved (resolveCompressor); `{ meter: true }` asks for
 * `{ reduction, level }` (dB) about METER_RATE times a second until `{ meter: false }`, and
 * `{ stop: true }` lets it end.
 */
export function compressorWorkletSource(): string {
	return `const createKernel = (${compressorKernel.toString()});
class CompressorProcessor extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this.kernel = createKernel(sampleRate);
		this.on = false;
		this.meter = false;
		this.alive = true;
		this.frames = 0;
		this.peak = 0;
		this.least = 0;
		const first = options && options.processorOptions && options.processorOptions.settings;
		if (first) this.apply(first);
		this.port.onmessage = ({ data }) => {
			if (data.settings) this.apply(data.settings);
			if (data.meter !== undefined) {
				this.meter = data.meter;
				this.frames = 0;
				this.peak = 0;
				this.least = 0;
			}
			if (data.stop) this.alive = false;
		};
	}
	apply(s) {
		// As the export: at 1:1 with no make-up gain it does nothing at all.
		const active = s.on && (s.ratio > 1 || s.makeup !== 0);
		// Turned on, it starts from no reduction, as a clip's export does at its start.
		if (active && !this.on) this.kernel = createKernel(sampleRate);
		this.kernel.set(s.threshold, s.ratio, s.attack, s.release, s.knee, s.makeup);
		this.on = active;
	}
	process(inputs, outputs) {
		const input = inputs[0];
		const output = outputs[0];
		const left = input[0];
		const right = input[1] || left;
		if (!left) return this.alive;
		for (let i = 0; i < left.length; i++) {
			const gain = this.on ? this.kernel.gain(left[i], right[i]) : 1;
			output[0][i] = left[i] * gain;
			output[1][i] = right[i] * gain;
			if (this.meter) {
				const peak = Math.max(Math.abs(left[i]), Math.abs(right[i]));
				if (peak > this.peak) this.peak = peak;
				const reduction = this.on ? this.kernel.reduction() : 0;
				if (reduction < this.least) this.least = reduction;
			}
		}
		if (this.meter) {
			this.frames += left.length;
			if (this.frames >= sampleRate / ${METER_RATE}) {
				this.port.postMessage({ reduction: this.least, level: this.peak > 1e-6 ? 20 * Math.log10(this.peak) : -120 });
				this.frames = 0;
				this.peak = 0;
				this.least = 0;
			}
		}
		return this.alive;
	}
}
registerProcessor(${JSON.stringify(COMPRESSOR_PROCESSOR)}, CompressorProcessor);
`;
}

export const COMP_PRESETS = ["gentleVoice", "podcastVoice", "strongVoice", "voiceOverLeveler", "tameShouts", "musicGlue", "punch", "limitPeaks"] as const;
export type CompressorPreset = (typeof COMP_PRESETS)[number];

/** Starting points; each turns the compressor on and sets every setting. */
export const COMP_PRESET_SETTINGS: Record<CompressorPreset, Omit<CompressorSettings, "on">> = {
	gentleVoice: { threshold: -18, ratio: 2, attack: 15, release: 150, knee: 6, makeup: 3, autoMakeup: false },
	podcastVoice: { threshold: -20, ratio: 3, attack: 5, release: 100, knee: 6, makeup: 5, autoMakeup: false },
	strongVoice: { threshold: -24, ratio: 6, attack: 3, release: 80, knee: 4, makeup: 8, autoMakeup: false },
	// Evens out a whole voice-over: low threshold, high ratio, slow attack and release so words keep their shape.
	voiceOverLeveler: { threshold: -30, ratio: 8, attack: 40, release: 500, knee: 10, makeup: 10, autoMakeup: false },
	// Leaves talk alone and only squashes shouts and laughs.
	tameShouts: { threshold: -10, ratio: 10, attack: 1, release: 200, knee: 2, makeup: 0, autoMakeup: false },
	musicGlue: { threshold: -12, ratio: 2, attack: 30, release: 300, knee: 10, makeup: 2, autoMakeup: false },
	punch: { threshold: -15, ratio: 4, attack: 30, release: 120, knee: 4, makeup: 4, autoMakeup: false },
	limitPeaks: { threshold: -3, ratio: 100, attack: 0.5, release: 50, knee: 0, makeup: 0, autoMakeup: false },
};
