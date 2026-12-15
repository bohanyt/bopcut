// A compressor on a clip's sound, after its equalizer and before its audio effect: above the threshold,
// the sound rises `ratio` times less, with a soft knee, attack and release, then make-up gain. It is a
// feed-forward compressor that reads the louder of the two channels, so both are turned down
// together. One kernel does the work for both paths: the export calls it sample by sample, and
// preview runs the same source text inside an AudioWorklet, so a clip sounds the same in both.
// A setting is stored on the clip only once it is changed; a clip without `compOn` has no compressor.
// A threshold, ratio, knee or make-up change while the sound plays glides there over about 10 ms, so
// dragging one does not click; attack and release apply at once.
// Its style gives it the feel of a kind of hardware compressor (written from published descriptions of
// how they behave, not from any code): Clean does what is set; Punchy, like a FET compressor, is very
// fast, lets go faster after short peaks and colours the sound a little when it works hard; Smooth, like
// an optical leveller, is slower, with a ratio around 3:1 and a release that is quick at first, then slow,
// and slower the longer it has been working.

import type { ParamDefinition } from "@/params";

export const COMP_THRESHOLD_MIN = -60;
/** The highest ratio, which counts as ∞: nothing over the threshold gets through (a limiter). */
export const COMP_RATIO_MAX = 100;
export const COMP_KNEE_MAX = 24;
export const COMP_MAKEUP_MIN = -12;
export const COMP_MAKEUP_MAX = 24;

/** Clean: every setting as set. Punchy: fast, FET-like. Smooth: slow and even, like an optical leveller. */
export const COMP_STYLES = ["clean", "punchy", "smooth"] as const;
export type CompressorStyle = (typeof COMP_STYLES)[number];
/** The ratios Punchy offers; `all` runs the highest of them with a hard knee and more grit. */
export const PUNCHY_RATIOS = [4, 8, 12, 20] as const;
/** Punchy's attack and release ranges (ms), those of the classic FET compressors. */
export const PUNCHY_ATTACK = { min: 0.02, max: 0.8 } as const;
export const PUNCHY_RELEASE = { min: 50, max: 1100 } as const;
/** What Smooth always uses: its ratio, knee (dB) and attack (ms). */
export const SMOOTH_FIXED = { ratio: 3, knee: 10, attack: 10 } as const;
/** Punchy's knee (dB), and with `all` a hard one. */
const PUNCHY_KNEE = 2;

export interface CompressorSettings {
	on: boolean;
	style: CompressorStyle;
	/** Punchy only: every ratio at once, very hard and gritty (the ratio setting is then unused). */
	all: boolean;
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

const RANGES: Record<Exclude<keyof CompressorSettings, "on" | "autoMakeup" | "style" | "all">, Range> = {
	threshold: { key: "compThreshold", min: COMP_THRESHOLD_MIN, max: 0, fallback: -18, step: 0.1 },
	ratio: { key: "compRatio", min: 1, max: COMP_RATIO_MAX, fallback: 4, step: 0.1 },
	attack: { key: "compAttack", min: 0, max: 300, fallback: 10, step: 0.01 },
	release: { key: "compRelease", min: 5, max: 3000, fallback: 150, step: 1 },
	knee: { key: "compKnee", min: 0, max: COMP_KNEE_MAX, fallback: 6, step: 0.1 },
	makeup: { key: "compMakeup", min: COMP_MAKEUP_MIN, max: COMP_MAKEUP_MAX, fallback: 0, step: 0.1 },
};
export const COMP_FIELDS = ["threshold", "ratio", "attack", "release", "knee", "makeup"] as const;
export type CompressorField = (typeof COMP_FIELDS)[number];

export const DEFAULT_COMPRESSOR: CompressorSettings = {
	on: false,
	style: "clean",
	all: false,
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
		key: "compStyle", labelKey: "params.compStyle", type: "select", default: "clean", keyframable: false,
		options: [
			{ value: "clean", labelKey: "properties.compStyleClean" },
			{ value: "punchy", labelKey: "properties.compStylePunchy" },
			{ value: "smooth", labelKey: "properties.compStyleSmooth" },
		],
	},
	{ key: "compAll", labelKey: "params.compAll", type: "boolean", default: false, keyframable: false },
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
		min: 0, max: RANGES.attack.max, step: 0.01, keyframable: false, scrubPerPixel: 0.2, slider: { min: 0, max: 100, curve: "quadratic" },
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

const isStyle = (value: unknown): value is CompressorStyle => COMP_STYLES.some((style) => style === value);

/** The clip's compressor, defaults where a setting is not stored and each value held to its range. */
export function readCompressor(params: Record<string, unknown>): CompressorSettings {
	const settings = {
		on: params.compOn === true,
		style: isStyle(params.compStyle) ? params.compStyle : "clean",
		all: params.compAll === true,
		autoMakeup: params.compAutoMakeup === true,
	} as CompressorSettings;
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

/** The Punchy ratio nearest a setting. */
export function punchyRatio(ratio: number): number {
	// Nearest as heard: ratios count by how many times over, so 6 is nearer 8 than 4.
	const far = (option: number) => Math.abs(Math.log(option / Math.max(ratio, 1)));
	return PUNCHY_RATIOS.reduce((best, option) => (far(option) < far(best) ? option : best), PUNCHY_RATIOS[0]);
}

/**
 * The settings its style runs: Clean as set; Punchy at its nearest ratio (20 with `all`), its attack and
 * release ranges and a near-hard knee; Smooth at 3:1, a 10 dB knee and a 10 ms attack (its release is its
 * own, see compressorKernel). Threshold and make-up are always as set.
 */
export function styledCompressor(settings: CompressorSettings): CompressorSettings {
	if (settings.style === "punchy") {
		return {
			...settings,
			ratio: settings.all ? PUNCHY_RATIOS[PUNCHY_RATIOS.length - 1] : punchyRatio(settings.ratio),
			attack: Math.min(PUNCHY_ATTACK.max, Math.max(PUNCHY_ATTACK.min, settings.attack)),
			release: Math.min(PUNCHY_RELEASE.max, Math.max(PUNCHY_RELEASE.min, settings.release)),
			knee: settings.all ? 0 : PUNCHY_KNEE,
		};
	}
	if (settings.style === "smooth") return { ...settings, ...SMOOTH_FIXED, all: false };
	return { ...settings, all: false };
}

/**
 * The make-up gain it applies (dB): the setting, or with auto make-up what brings 0 dBFS back to
 * 0 dBFS, held to the setting's range.
 */
export function compressorMakeupDb(settings: CompressorSettings): number {
	return settings.autoMakeup ? Math.min(COMP_MAKEUP_MAX, -reductionAt(styledCompressor(settings), 0)) : settings.makeup;
}

/** The settings as the processor runs them: its style's, with auto make-up turned into its gain. */
export function resolveCompressor(settings: CompressorSettings): CompressorSettings {
	const styled = styledCompressor(settings);
	return settings.autoMakeup ? { ...styled, makeup: compressorMakeupDb(settings), autoMakeup: false } : styled;
}

/** Whether the compressor changes the sound at all. */
export function compressorIsActive(settings: CompressorSettings): boolean {
	return settings.on && (styledCompressor(settings).ratio > 1 || compressorMakeupDb(settings) !== 0);
}

/** The stored settings for a change, each rounded to its step. */
export function writeCompressor(settings: Partial<CompressorSettings>): Record<string, boolean | number | string> {
	const out: Record<string, boolean | number | string> = {};
	if (settings.on !== undefined) out.compOn = settings.on;
	if (settings.style !== undefined) out.compStyle = isStyle(settings.style) ? settings.style : "clean";
	if (settings.all !== undefined) out.compAll = settings.all;
	if (settings.autoMakeup !== undefined) out.compAutoMakeup = settings.autoMakeup;
	for (const field of COMP_FIELDS) {
		const value = settings[field];
		if (value === undefined) continue;
		const range = RANGES[field];
		out[range.key] = Math.round(numberOf(value, range) / range.step) * range.step;
		// 0.1 and 0.01 steps: no 0.30000000000000004 in a project file.
		out[range.key] = Number((out[range.key] as number).toFixed(range.step < 0.1 ? 2 : range.step < 1 ? 1 : 0));
	}
	return out;
}

/**
 * The output level for a steady input level (both dBFS), make-up gain included: the curve the
 * section draws. The soft knee follows Giannoulis, Massberg and Reiss (2012).
 */
export function compressorCurveDb(settings: CompressorSettings, inputDb: number): number {
	if (!settings.on) return inputDb;
	return inputDb + reductionAt(styledCompressor(settings), inputDb) + compressorMakeupDb(settings);
}

export interface CompressorKernel {
	/** `style`: 0 Clean, 1 Punchy, 2 Smooth (see styledCompressor for the settings each runs); `all`: 1 for Punchy's All. */
	set: (threshold: number, ratio: number, attack: number, release: number, knee: number, makeup: number, style?: number, all?: number) => void;
	/** One stereo frame: the gain (linear) for both channels. */
	gain: (left: number, right: number) => number;
	/** A sample after the gain, with the colour Punchy adds as it works harder; as it is for the other styles. */
	color: (sample: number) => number;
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
	// 0 Clean, 1 Punchy, 2 Smooth.
	var style = 0;
	// Punchy and Smooth let go at more than one speed: Punchy between `fastCoef` (after a short peak) and
	// its release (once it has held the sound down a while); Smooth at `fastCoef` for the first half of
	// the way, then between `slowCoef` and `slowestCoef`, the longer it has worked.
	var fastCoef = 0;
	var slowCoef = 0;
	var slowestCoef = 0;
	// Punchy: how long the sound has asked it to turn down by over 1 dB, rising over ~300 ms of that and
	// falling over ~1 s without (0 to 1).
	var dwell = 0;
	var dwellRiseCoef = Math.exp(-1 / (0.3 * sampleRate));
	var dwellFallCoef = Math.exp(-1 / (1 * sampleRate));
	// Smooth: how long the sound has asked it to work (over 1 dB), rising over ~3 s of that, falling over ~10 s without (0 to 1).
	var memory = 0;
	var chargeCoef = Math.exp(-1 / (3 * sampleRate));
	var dischargeCoef = Math.exp(-1 / (10 * sampleRate));
	// Smooth: the reduction it let go from.
	var hold = 0;
	// Punchy: the most colour (at 20 dB of reduction), gliding to a change; the colour of this sample.
	var colorMax = 0;
	var toColorMax = 0;
	var colorAmount = 0;
	function coefficient(ms: number): number {
		return ms > 0 ? Math.exp(-1 / ((ms / 1000) * sampleRate)) : 0;
	}
	function glide(): void {
		threshold = glideCoef * threshold + (1 - glideCoef) * toThreshold;
		slope = glideCoef * slope + (1 - glideCoef) * toSlope;
		knee = glideCoef * knee + (1 - glideCoef) * toKnee;
		makeupDb = glideCoef * makeupDb + (1 - glideCoef) * toMakeupDb;
		colorMax = glideCoef * colorMax + (1 - glideCoef) * toColorMax;
		if (Math.abs(threshold - toThreshold) < 1e-4 && Math.abs(slope - toSlope) < 1e-6 && Math.abs(knee - toKnee) < 1e-4 && Math.abs(makeupDb - toMakeupDb) < 1e-4 && Math.abs(colorMax - toColorMax) < 1e-5) {
			threshold = toThreshold;
			slope = toSlope;
			knee = toKnee;
			makeupDb = toMakeupDb;
			colorMax = toColorMax;
			gliding = false;
		}
		makeup = Math.pow(10, makeupDb / 20);
	}
	return {
		set: function (nextThreshold: number, nextRatio: number, attack: number, release: number, nextKnee: number, nextMakeupDb: number, nextStyle?: number, nextAll?: number) {
			toThreshold = nextThreshold;
			// 100 (the highest ratio) is ∞.
			toSlope = nextRatio >= 100 ? -1 : nextRatio <= 1 ? 0 : 1 / nextRatio - 1;
			toKnee = nextKnee < 0 ? 0 : nextKnee;
			toMakeupDb = nextMakeupDb;
			attackCoef = coefficient(attack);
			releaseCoef = coefficient(release);
			var nextCode = nextStyle === 1 || nextStyle === 2 ? nextStyle : 0;
			// What one style remembers of how long it has worked means nothing to another.
			if (nextCode !== style) {
				dwell = 0;
				memory = 0;
				hold = 0;
			}
			style = nextCode;
			// A touch of odd harmonics when it works hard; much more with All.
			toColorMax = style === 1 ? (nextAll === 1 ? 0.6 : 0.25) : 0;
			if (style === 1) fastCoef = coefficient(release * 0.3);
			if (style === 2) {
				fastCoef = coefficient(60);
				slowCoef = coefficient(500);
				slowestCoef = coefficient(5000);
			}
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
			colorMax = toColorMax;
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
			var coef = releaseCoef;
			if (target < smoothed) coef = attackCoef;
			else if (style === 1) coef = fastCoef + (releaseCoef - fastCoef) * dwell;
			else if (style === 2) coef = smoothed < 0.5 * hold ? fastCoef : slowCoef + (slowestCoef - slowCoef) * memory;
			smoothed = coef * smoothed + (1 - coef) * target;
			// Both fall towards 0 for ever: they stop there, so long quiet stretches do not crawl into tiny numbers.
			if (style === 1) dwell = target < -1 ? dwellRiseCoef * dwell + (1 - dwellRiseCoef) : dwell < 1e-6 ? 0 : dwellFallCoef * dwell;
			if (style === 2) {
				memory = target < -1 ? chargeCoef * memory + (1 - chargeCoef) : memory < 1e-6 ? 0 : dischargeCoef * memory;
				// While it turns down, the release to come starts from here.
				if (target < smoothed || smoothed < hold) hold = smoothed;
			}
			colorAmount = colorMax > 0 && smoothed < 0 ? colorMax * Math.min(1, -smoothed / 20) : 0;
			// Let go all the way once it is too little to hear, so quiet stretches cost no work.
			if (smoothed > -1e-6) {
				smoothed = 0;
				hold = 0;
				return makeup;
			}
			return Math.pow(10, smoothed / 20) * makeup;
		},
		color: function (sample: number) {
			if (colorAmount <= 0 || !(sample < 1e9 && sample > -1e9)) return sample;
			// Rounds the peaks off (tanh), more the harder it works: odd harmonics, never louder than the sample.
			return sample + colorAmount * (Math.tanh(sample) - sample);
		},
		reduction: function () {
			return smoothed;
		},
	};
}

const STYLE_CODES: Record<CompressorStyle, number> = { clean: 0, punchy: 1, smooth: 2 };

/** Gives the kernel the settings it runs (resolveCompressor): its style's, with auto make-up as a gain. */
export function setKernel(kernel: CompressorKernel, settings: CompressorSettings): void {
	const run = resolveCompressor(settings);
	kernel.set(run.threshold, run.ratio, run.attack, run.release, run.knee, run.makeup, STYLE_CODES[run.style], run.all ? 1 : 0);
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
		this.kernel.set(s.threshold, s.ratio, s.attack, s.release, s.knee, s.makeup, s.style === "punchy" ? 1 : s.style === "smooth" ? 2 : 0, s.all ? 1 : 0);
		this.on = active;
	}
	process(inputs, outputs) {
		const input = inputs[0];
		const output = outputs[0];
		const left = input[0];
		const right = input[1] || left;
		if (!left) return this.alive;
		for (let i = 0; i < left.length; i++) {
			if (this.on) {
				const gain = this.kernel.gain(left[i], right[i]);
				output[0][i] = this.kernel.color(left[i] * gain);
				output[1][i] = this.kernel.color(right[i] * gain);
			} else {
				output[0][i] = left[i];
				output[1][i] = right[i];
			}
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

export const COMP_PRESETS = ["gentleVoice", "podcastVoice", "strongVoice", "voiceOverLeveler", "tameShouts", "musicGlue", "punch", "limitPeaks", "catchShouts", "evenVoiceOver"] as const;
export type CompressorPreset = (typeof COMP_PRESETS)[number];

/** Starting points; each turns the compressor on and sets every setting. */
export const COMP_PRESET_SETTINGS: Record<CompressorPreset, Omit<CompressorSettings, "on">> = {
	gentleVoice: { threshold: -18, ratio: 2, attack: 15, release: 150, knee: 6, makeup: 3, autoMakeup: false, style: "clean", all: false },
	podcastVoice: { threshold: -20, ratio: 3, attack: 5, release: 100, knee: 6, makeup: 5, autoMakeup: false, style: "clean", all: false },
	strongVoice: { threshold: -24, ratio: 6, attack: 3, release: 80, knee: 4, makeup: 8, autoMakeup: false, style: "clean", all: false },
	// Evens out a whole voice-over: low threshold, high ratio, slow attack and release so words keep their shape.
	voiceOverLeveler: { threshold: -30, ratio: 8, attack: 40, release: 500, knee: 10, makeup: 10, autoMakeup: false, style: "clean", all: false },
	// Leaves talk alone and only squashes shouts and laughs.
	tameShouts: { threshold: -10, ratio: 10, attack: 1, release: 200, knee: 2, makeup: 0, autoMakeup: false, style: "clean", all: false },
	musicGlue: { threshold: -12, ratio: 2, attack: 30, release: 300, knee: 10, makeup: 2, autoMakeup: false, style: "clean", all: false },
	punch: { threshold: -15, ratio: 4, attack: 30, release: 120, knee: 4, makeup: 4, autoMakeup: false, style: "clean", all: false },
	limitPeaks: { threshold: -3, ratio: 100, attack: 0.5, release: 50, knee: 0, makeup: 0, autoMakeup: false, style: "clean", all: false },
	// Punchy: grabs shouts and laughs at once and lets go quickly after them.
	catchShouts: { threshold: -14, ratio: 8, attack: 0.1, release: 120, knee: 2, makeup: 2, autoMakeup: false, style: "punchy", all: false },
	// Smooth: evens a whole voice-over out without pumping; how far it turns down follows the threshold.
	evenVoiceOver: { threshold: -26, ratio: 3, attack: 10, release: 150, knee: 10, makeup: 6, autoMakeup: false, style: "smooth", all: false },
};
