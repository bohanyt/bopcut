// Saturation on a clip's sound, a part of its chain (media/audio-chain): it pushes the sound into a
// curve that bends near full level, for warmth and density on a voice or grit on music. Written from the
// method (static waveshaping curves), not from any code:
// - Tape is tanh: soft and even, it rounds off peaks;
// - Tube is tanh with its middle moved off centre, so its two sides bend differently and it adds mostly
//   even harmonics (the offset this leaves is taken out after);
// - Hard clip is straight up to 0.9, then bends flat by 1.1 within a short, smooth knee: gritty.
// Drive pushes the sound into the curve (it gets louder and denser), Output sets the level after, and
// Mix blends with the dry sound, delayed to line up. Tone makes what the curve adds brighter or darker
// with an emphasis pair: a second-order high shelf one way before the curve and its exact inverse
// after, so sound that stays under the bend passes unchanged, and harmonics the curve adds above about
// 2 kHz come out up to 9 dB louder (brighter) or quieter (darker), while the low end is driven as before.
// A curve adds harmonics above half the sample rate, which would fold back into what is heard. So the
// curve runs at 8 times the sample rate (three halfband stages up and three down), each curve applied in
// its antiderivative form (first-order antiderivative anti-aliasing, after Parker, Zavalishin and Le
// Bivic, 2016), which damps what is left near the oversampled rate. This delays the sound by
// SATURATION_LATENCY samples, in preview and export alike.
// One kernel does the work for both paths, as for the compressor: the export calls it sample by sample,
// and preview runs its source text inside an AudioWorklet, so a clip sounds the same in both. A setting
// change while the sound plays glides there over about 10 ms, and a style change crossfades, so neither
// clicks. A setting is stored on the clip only once it is changed; a clip without `satOn` has none.

import type { ParamDefinition } from "@/params";

export const SAT_STYLES = ["tape", "tube", "hard"] as const;
export type SaturationStyle = (typeof SAT_STYLES)[number];

export interface SaturationSettings {
	on: boolean;
	style: SaturationStyle;
	/** How hard the sound is pushed into the curve, in dB. */
	drive: number;
	/** -100 (darker) to 100 (brighter): how bright what the curve adds is; 0 leaves it as it comes. */
	tone: number;
	/** How much of the saturated sound, in %; the rest is the dry sound. */
	mix: number;
	/** The level after, in dB. */
	output: number;
}

export type SaturationField = "drive" | "tone" | "mix" | "output";

interface Range { key: string; min: number; max: number; fallback: number; step: number }

const RANGES: Record<SaturationField, Range> = {
	drive: { key: "satDrive", min: 0, max: 24, fallback: 6, step: 0.1 },
	tone: { key: "satTone", min: -100, max: 100, fallback: 0, step: 1 },
	mix: { key: "satMix", min: 0, max: 100, fallback: 100, step: 1 },
	output: { key: "satOutput", min: -24, max: 12, fallback: 0, step: 0.1 },
};
export const SAT_FIELDS: readonly SaturationField[] = ["drive", "tone", "mix", "output"];

export const DEFAULT_SATURATION: SaturationSettings = {
	on: false,
	style: "tape",
	drive: RANGES.drive.fallback,
	tone: RANGES.tone.fallback,
	mix: RANGES.mix.fallback,
	output: RANGES.output.fallback,
};

/** The saturation's settings as clip parameters: kept out of the parameter list, read here and by "paste attributes". */
export const SAT_PARAMS: readonly ParamDefinition[] = [
	{ key: "satOn", labelKey: "params.satOn", type: "boolean", default: false, keyframable: false },
	{
		key: "satStyle", labelKey: "params.satStyle", type: "select", default: "tape", keyframable: false,
		options: [
			{ value: "tape", labelKey: "properties.satStyleTape" },
			{ value: "tube", labelKey: "properties.satStyleTube" },
			{ value: "hard", labelKey: "properties.satStyleHard" },
		],
	},
	{
		key: "satDrive", labelKey: "params.satDrive", type: "number", default: RANGES.drive.fallback,
		min: RANGES.drive.min, max: RANGES.drive.max, step: 0.1, keyframable: false, scrubPerPixel: 0.1, slider: {},
	},
	{
		key: "satTone", labelKey: "params.satTone", type: "number", default: RANGES.tone.fallback,
		min: RANGES.tone.min, max: RANGES.tone.max, step: 1, keyframable: false, scrubPerPixel: 1, slider: { detent: 0 },
	},
	{
		key: "satMix", labelKey: "params.satMix", type: "number", default: RANGES.mix.fallback,
		min: RANGES.mix.min, max: RANGES.mix.max, step: 1, keyframable: false, scrubPerPixel: 1, slider: {},
	},
	{
		key: "satOutput", labelKey: "params.satOutput", type: "number", default: RANGES.output.fallback,
		min: RANGES.output.min, max: RANGES.output.max, step: 0.1, keyframable: false, scrubPerPixel: 0.1, slider: { detent: 0 },
	},
];

const SAT_PARAM_BY_KEY = new Map(SAT_PARAMS.map((param) => [param.key, param]));
export const SAT_PARAM_KEYS: ReadonlySet<string> = new Set(SAT_PARAM_BY_KEY.keys());

export function satParamDefinition(key: string): ParamDefinition | null {
	return SAT_PARAM_BY_KEY.get(key) ?? null;
}

export function satFieldKey(field: SaturationField): string {
	return RANGES[field].key;
}

function numberOf(value: unknown, { min, max, fallback }: Range): number {
	const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
	return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

const isStyle = (value: unknown): value is SaturationStyle => SAT_STYLES.some((style) => style === value);

/** The clip's saturation: defaults where a setting is not stored, each held to its range. */
export function readSaturation(params: Record<string, unknown>): SaturationSettings {
	return {
		on: params.satOn === true,
		style: isStyle(params.satStyle) ? params.satStyle : DEFAULT_SATURATION.style,
		drive: numberOf(params.satDrive, RANGES.drive),
		tone: numberOf(params.satTone, RANGES.tone),
		mix: numberOf(params.satMix, RANGES.mix),
		output: numberOf(params.satOutput, RANGES.output),
	};
}

/** The stored settings for a change, each rounded to its step. */
export function writeSaturation(change: Partial<SaturationSettings>): Record<string, boolean | number | string> {
	const out: Record<string, boolean | number | string> = {};
	if (change.on !== undefined) out.satOn = change.on;
	if (change.style !== undefined) out.satStyle = isStyle(change.style) ? change.style : DEFAULT_SATURATION.style;
	for (const field of SAT_FIELDS) {
		const value = change[field];
		if (value === undefined) continue;
		const range = RANGES[field];
		// 0.1 steps: no 0.30000000000000004 in a project file.
		out[range.key] = Number((Math.round(numberOf(value, range) / range.step) * range.step).toFixed(range.step < 1 ? 1 : 0));
	}
	return out;
}

/** Whether it changes the sound: on, it always does (its curve, its delay, its level). */
export function saturationIsActive(settings: SaturationSettings): boolean {
	return settings.on;
}

export const SAT_PRESETS = ["warmVoice", "tapeGlue", "crunchy", "loFi"] as const;
export type SaturationPreset = (typeof SAT_PRESETS)[number];

/** Each preset's Output is about what keeps a voice at the same loudness. */
export const SAT_PRESET_SETTINGS: Record<SaturationPreset, Omit<SaturationSettings, "on">> = {
	warmVoice: { style: "tape", drive: 4, tone: -20, mix: 100, output: -2 },
	tapeGlue: { style: "tape", drive: 9, tone: 0, mix: 100, output: -5 },
	crunchy: { style: "tube", drive: 15, tone: 30, mix: 70, output: -8 },
	loFi: { style: "hard", drive: 18, tone: -70, mix: 100, output: -12 },
};

/** The preset the settings are exactly, if any. */
export function matchingSatPreset(settings: SaturationSettings): SaturationPreset | null {
	for (const preset of SAT_PRESETS) {
		const values = SAT_PRESET_SETTINGS[preset];
		if (values.style === settings.style && SAT_FIELDS.every((field) => Math.abs(values[field] - settings[field]) < RANGES[field].step / 2)) return preset;
	}
	return null;
}

const STYLE_CODES: Record<SaturationStyle, number> = { tape: 0, tube: 1, hard: 2 };

/** Where Tube's curve is centred, and the scale that brings its low side to just under full level (its slope at silence is then 0.7, about 3 dB below Tape's). */
const TUBE_BIAS = 0.3;
const TUBE_SCALE = 0.7 / (1 - Math.tanh(TUBE_BIAS) ** 2);
/** Hard clip: straight up to here, then a knee this wide to flat at 1. */
const HARD_KNEE_START = 0.9;
const HARD_KNEE_WIDTH = 0.2;

/** A style's curve (no drive, mix or level), as the kernel bends the sound; for drawing it. */
export function saturationCurve(style: SaturationStyle, x: number): number {
	if (style === "tape") return Math.tanh(x);
	if (style === "tube") return (Math.tanh(x + TUBE_BIAS) - Math.tanh(TUBE_BIAS)) * TUBE_SCALE;
	const a = Math.abs(x);
	if (a <= HARD_KNEE_START) return x;
	if (a >= HARD_KNEE_START + HARD_KNEE_WIDTH) return Math.sign(x);
	const t = (a - HARD_KNEE_START) / HARD_KNEE_WIDTH;
	return Math.sign(x) * (HARD_KNEE_START + HARD_KNEE_WIDTH * (t - t * t * t + 0.5 * t * t * t * t));
}

/** The sound in (linear, -1 to 1 is full level) to the sound out, with drive, mix and output: the curve the section draws. */
export function saturationTransfer(settings: SaturationSettings, x: number): number {
	const drive = Math.pow(10, settings.drive / 20);
	const mix = settings.mix / 100;
	return Math.pow(10, settings.output / 20) * ((1 - mix) * x + mix * saturationCurve(settings.style, drive * x));
}

/** The kernel's per-sample work, the same in export and preview. */
export interface SaturationKernel {
	/** style: 0 Tape, 1 Tube, 2 Hard clip; drive and output in dB; tone -100 to 100; mix 0 to 100. */
	set: (style: number, drive: number, tone: number, mix: number, output: number) => void;
	/** One stereo frame, processed in place (SATURATION_LATENCY samples late). */
	run: (frame: Float64Array) => void;
}

/**
 * The saturation itself. Self-contained, with plain syntax and no outside names: preview builds its
 * worklet from this source. The first settings are there from the first sample; later ones glide.
 */
export function saturationKernel(sampleRate: number): SaturationKernel {
	var BIAS = 0.3;
	var BIAS_TANH = Math.tanh(BIAS);
	var TUBE = 0.7 / (1 - BIAS_TANH * BIAS_TANH);
	var KNEE = 0.9;
	var WIDTH = 0.2;
	// Where Hard clip's integral reaches the flat part.
	var HARD_END = KNEE * KNEE / 2 + KNEE * WIDTH + WIDTH * WIDTH * 0.35;
	// The emphasis shelf's corner (Hz) and its most (dB), for Tone at ±100.
	var CORNER = 2000;
	var SHELF_DB = 9;

	function bessel0(x: number): number {
		var sum = 1;
		var term = 1;
		for (var k = 1; k < 40; k++) {
			term *= (x / (2 * k)) * (x / (2 * k));
			sum += term;
		}
		return sum;
	}
	// A halfband lowpass `taps` long (4k + 3), Kaiser-windowed: its taps two apart from the middle, the
	// rest being 0 but the middle, 0.5. They add up to 0.5, so it passes a steady sound unchanged.
	function halfband(taps: number, beta: number): Float64Array {
		var mid = (taps - 1) / 2;
		var side = new Float64Array((taps + 1) / 2);
		var sum = 0;
		for (var j = 0; j < side.length; j++) {
			var n = 2 * j - mid;
			var r = n / mid;
			side[j] = (Math.sin((Math.PI * n) / 2) / (Math.PI * n)) * (bessel0(beta * Math.sqrt(1 - r * r)) / bessel0(beta));
			sum += side[j];
		}
		for (var i = 0; i < side.length; i++) side[i] *= 0.5 / sum;
		return side;
	}
	// The three stages, from the clip's rate up: the first sharp (all it lets through up to 20 kHz at
	// 48 kHz, nothing from 28 kHz), the others with room to spare.
	var TAPS = [63, 19, 15];
	var sides = [halfband(TAPS[0], 8), halfband(TAPS[1], 8), halfband(TAPS[2], 8)];
	var mids = [(TAPS[0] - 1) / 2, (TAPS[1] - 1) / 2, (TAPS[2] - 1) / 2];
	// Up, each stage delays by its middle (at its output's rate); down, by its middle less one (at its
	// input's rate). A short delay at 8x makes the whole a whole number of samples at the clip's rate.
	var oversampledDelay = 8 * mids[0] + 4 * mids[1] + 2 * mids[2] - 7;
	var pad = (8 - (oversampledDelay % 8)) % 8;
	var latency = (oversampledDelay + pad) / 8;

	var side0 = sides[0];
	var side1 = sides[1];
	var side2 = sides[2];
	// How far back each stage's middle sample sits in its history of every other sample.
	var back0 = (mids[0] - 1) / 2;
	var back1 = (mids[1] - 1) / 2;
	var back2 = (mids[2] - 1) / 2;
	// Each channel keeps its histories in one array, each twice its length so a history reads as one run:
	// `mem[start + j]` is the sample pushed j pushes ago, `start` being what `push` returns. In order: the
	// three stages up; down, each stage's odd and even samples; the short delay; the dry sound.
	var lengths = [side0.length, side1.length, side2.length, side2.length, back2 + 1, side1.length, back1 + 1, side0.length, back0 + 1, pad + 1, latency + 1];
	var UP0 = 0, UP1 = 1, UP2 = 2, ODD2 = 3, EVEN2 = 4, ODD1 = 5, EVEN1 = 6, ODD0 = 7, EVEN0 = 8, PAD = 9, DRY = 10;
	var bases = new Int32Array(lengths.length);
	var total = 0;
	for (var r = 0; r < lengths.length; r++) {
		bases[r] = total;
		total += 2 * lengths[r];
	}
	function push(mem: Float64Array, at: Int32Array, ring: number, x: number): number {
		var length = lengths[ring];
		var pos = at[ring] === 0 ? length - 1 : at[ring] - 1;
		at[ring] = pos;
		var start = bases[ring] + pos;
		mem[start] = x;
		mem[start + length] = x;
		return start;
	}
	function dot(mem: Float64Array, start: number, side: Float64Array): number {
		var sum = 0;
		for (var j = 0; j < side.length; j++) sum += side[j] * mem[start + j];
		return sum;
	}
	function channel() {
		return {
			mem: new Float64Array(total),
			at: new Int32Array(lengths.length),
			// The shelf before the curve and after it (x1, x2, y1, y2 each), and the offset taken out after.
			pre: new Float64Array(4), post: new Float64Array(4), dcX: 0, dcY: 0,
			// The antiderivative's last input and its integral, for the style now and the one it fades from.
			lastU: 0, lastF: 0, fromF: 0,
		};
	}
	var channels = [channel(), channel()];
	var os = new Float64Array(8);
	var four = new Float64Array(4);
	var two = new Float64Array(2);

	function lnCosh(x: number): number {
		var a = Math.abs(x);
		return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2;
	}
	var BIAS_LN_COSH = lnCosh(BIAS);
	function curve(style: number, x: number): number {
		if (style === 0) return Math.tanh(x);
		if (style === 1) return (Math.tanh(x + BIAS) - BIAS_TANH) * TUBE;
		var a = Math.abs(x);
		if (a <= KNEE) return x;
		var s = x < 0 ? -1 : 1;
		if (a >= KNEE + WIDTH) return s;
		var t = (a - KNEE) / WIDTH;
		return s * (KNEE + WIDTH * (t - t * t * t + 0.5 * t * t * t * t));
	}
	// Each curve's integral from 0.
	function integral(style: number, x: number): number {
		if (style === 0) return lnCosh(x);
		if (style === 1) return (lnCosh(x + BIAS) - BIAS_LN_COSH - BIAS_TANH * x) * TUBE;
		var a = Math.abs(x);
		if (a <= KNEE) return (a * a) / 2;
		if (a >= KNEE + WIDTH) return HARD_END + (a - KNEE - WIDTH);
		var t = (a - KNEE) / WIDTH;
		return (KNEE * KNEE) / 2 + KNEE * WIDTH * t + WIDTH * WIDTH * (t * t / 2 - (t * t * t * t) / 4 + (t * t * t * t * t) / 10);
	}
	// The curve's mean between the last input and this one: its integral's change over the step.
	function smoothed(style: number, u: number, last: number, f: number, lastF: number): number {
		var step = u - last;
		return Math.abs(step) < 1e-6 ? curve(style, 0.5 * (u + last)) : (f - lastF) / step;
	}

	var style = 0;
	var fromStyle = 0;
	// 1 once a style change has crossfaded (over about 10 ms at the oversampled rate).
	var fade = 1;
	var fadeStep = 1 / (0.01 * sampleRate * 8);
	// A style asked for while a crossfade runs, started when it ends (-1 for none).
	var pendingStyle = -1;
	var drive = 1;
	var toDrive = 1;
	var mix = 1;
	var toMix = 1;
	var output = 1;
	var toOutput = 1;
	// The shelf's gain as the cookbook's A: 10^(dB/40).
	var shelf = 1;
	var toShelf = 1;
	var glideCoef = Math.exp(-1 / (0.003 * sampleRate));
	var gliding = false;
	var started = false;
	var dcCoef = Math.exp((-2 * Math.PI * 5) / sampleRate);
	// The emphasis pair: after the curve the Audio EQ Cookbook's high shelf (slope 1), before it the
	// same filter upside down, its exact inverse (the shelf has its zeros inside the unit circle too).
	var cornerCos = Math.cos((2 * Math.PI * CORNER) / sampleRate);
	var cornerAlpha = Math.sin((2 * Math.PI * CORNER) / sampleRate) / Math.SQRT2;
	// Each as b0, b1, b2, a1, a2 over a0.
	var postCoefs = new Float64Array([1, 0, 0, 0, 0]);
	var preCoefs = new Float64Array([1, 0, 0, 0, 0]);
	function shelfCoefficients(): void {
		var a = shelf;
		var root = 2 * Math.sqrt(a) * cornerAlpha;
		var b0 = a * (a + 1 + (a - 1) * cornerCos + root);
		var b1 = -2 * a * (a - 1 + (a + 1) * cornerCos);
		var b2 = a * (a + 1 + (a - 1) * cornerCos - root);
		var a0 = a + 1 - (a - 1) * cornerCos + root;
		var a1 = 2 * (a - 1 - (a + 1) * cornerCos);
		var a2 = a + 1 - (a - 1) * cornerCos - root;
		postCoefs[0] = b0 / a0; postCoefs[1] = b1 / a0; postCoefs[2] = b2 / a0; postCoefs[3] = a1 / a0; postCoefs[4] = a2 / a0;
		preCoefs[0] = a0 / b0; preCoefs[1] = a1 / b0; preCoefs[2] = a2 / b0; preCoefs[3] = b1 / b0; preCoefs[4] = b2 / b0;
	}
	function biquad(k: Float64Array, s: Float64Array, x: number): number {
		var y = flush(k[0] * x + k[1] * s[0] + k[2] * s[1] - k[3] * s[2] - k[4] * s[3]);
		s[1] = s[0];
		s[0] = x;
		s[3] = s[2];
		s[2] = y;
		return y;
	}
	function glide(): void {
		drive = glideCoef * drive + (1 - glideCoef) * toDrive;
		mix = glideCoef * mix + (1 - glideCoef) * toMix;
		output = glideCoef * output + (1 - glideCoef) * toOutput;
		shelf = glideCoef * shelf + (1 - glideCoef) * toShelf;
		if (Math.abs(drive - toDrive) < 1e-6 && Math.abs(mix - toMix) < 1e-6 && Math.abs(output - toOutput) < 1e-6 && Math.abs(shelf - toShelf) < 1e-6) {
			drive = toDrive;
			mix = toMix;
			output = toOutput;
			shelf = toShelf;
			gliding = false;
		}
		shelfCoefficients();
	}
	// Too small to hear: 0, so a long quiet stretch does not crawl into tiny numbers.
	function flush(x: number): number {
		return x > 1e-20 || x < -1e-20 ? x : 0;
	}

	function runChannel(c: ReturnType<typeof channel>, x: number): number {
		var mem = c.mem;
		var at = c.at;
		var dry = mem[push(mem, at, DRY, x) + latency];
		// Shelved the other way and pushed in.
		var input = biquad(preCoefs, c.pre, x) * drive;
		// Up: each stage's output pair is its filtered sum, then the sample its middle ago.
		var start = push(mem, at, UP0, input);
		two[0] = 2 * dot(mem, start, side0);
		two[1] = mem[start + back0];
		for (var i = 0; i < 2; i++) {
			start = push(mem, at, UP1, two[i]);
			four[2 * i] = 2 * dot(mem, start, side1);
			four[2 * i + 1] = mem[start + back1];
		}
		for (var k = 0; k < 4; k++) {
			start = push(mem, at, UP2, four[k]);
			os[2 * k] = 2 * dot(mem, start, side2);
			os[2 * k + 1] = mem[start + back2];
		}
		// The curve, as the mean of the curve over each step.
		var lastU = c.lastU;
		var lastF = c.lastF;
		for (var n = 0; n < 8; n++) {
			var u = os[n];
			var f = integral(style, u);
			var bent = smoothed(style, u, lastU, f, lastF);
			if (fade < 1) {
				var fromF = integral(fromStyle, u);
				bent = fade * bent + (1 - fade) * smoothed(fromStyle, u, lastU, fromF, c.fromF);
				c.fromF = fromF;
			}
			lastU = u;
			lastF = f;
			os[n] = mem[push(mem, at, PAD, bent) + pad];
		}
		c.lastU = lastU;
		c.lastF = lastF;
		// Down: each pair's even sample at its middle, the odd ones through the filter.
		for (var m = 0; m < 4; m++) {
			var even2 = push(mem, at, EVEN2, os[2 * m]);
			four[m] = dot(mem, push(mem, at, ODD2, os[2 * m + 1]), side2) + 0.5 * mem[even2 + back2];
		}
		for (var q = 0; q < 2; q++) {
			var even1 = push(mem, at, EVEN1, four[2 * q]);
			two[q] = dot(mem, push(mem, at, ODD1, four[2 * q + 1]), side1) + 0.5 * mem[even1 + back1];
		}
		var even0 = push(mem, at, EVEN0, two[0]);
		var shaped = dot(mem, push(mem, at, ODD0, two[1]), side0) + 0.5 * mem[even0 + back0];
		// Shelved back: what passed the curve unbent is as it came in.
		var post = biquad(postCoefs, c.post, shaped);
		// The offset a lopsided curve leaves, taken out of what it added (the sound's own lows stay).
		var linear = dry * drive;
		var added = post - linear;
		var steady = flush(added - c.dcX + dcCoef * c.dcY);
		c.dcX = added;
		c.dcY = steady;
		var wet = linear + steady;
		return output * (dry + mix * (wet - dry));
	}

	// Crossfades from the style now to code; each channel's integral for the new style from its last input.
	function startFade(code: number): void {
		fromStyle = style;
		style = code;
		fade = 0;
		for (var c = 0; c < 2; c++) {
			channels[c].fromF = channels[c].lastF;
			channels[c].lastF = integral(style, channels[c].lastU);
		}
	}

	return {
		set: function (nextStyle: number, nextDrive: number, nextTone: number, nextMix: number, nextOutput: number) {
			var code = nextStyle === 1 || nextStyle === 2 ? nextStyle : 0;
			toDrive = Math.pow(10, Math.min(24, Math.max(0, nextDrive)) / 20);
			toMix = Math.min(100, Math.max(0, nextMix)) / 100;
			toOutput = Math.pow(10, Math.min(12, Math.max(-24, nextOutput)) / 20);
			toShelf = Math.pow(10, ((Math.min(100, Math.max(-100, nextTone)) / 100) * SHELF_DB) / 40);
			if (!started) {
				started = true;
				style = code;
				drive = toDrive;
				mix = toMix;
				output = toOutput;
				shelf = toShelf;
				shelfCoefficients();
				return;
			}
			// A change mid-crossfade waits for it to end, so the sound never jumps from a blend.
			if (fade < 1) pendingStyle = code === style ? -1 : code;
			else if (code !== style) startFade(code);
			gliding = true;
		},
		run: function (frame: Float64Array) {
			if (gliding) glide();
			frame[0] = runChannel(channels[0], frame[0]);
			frame[1] = runChannel(channels[1], frame[1]);
			if (fade < 1) {
				fade = Math.min(1, fade + 8 * fadeStep);
				if (fade === 1 && pendingStyle >= 0) {
					startFade(pendingStyle);
					pendingStyle = -1;
				}
			}
		},
	};
}

/** How many samples late the saturated sound comes out (about 0.8 ms at 48 kHz), from its filters. */
export const SATURATION_LATENCY = (8 * 31 + 4 * 9 + 2 * 7 - 7 + 5) / 8;

/** The kernel's settings for the clip's. */
export function saturationKernelValues(settings: SaturationSettings): [number, number, number, number, number] {
	return [STYLE_CODES[settings.style], settings.drive, settings.tone, settings.mix, settings.output];
}

/** A kernel set to the settings, for the export. */
export function createSaturationKernel(settings: SaturationSettings, sampleRate: number): SaturationKernel {
	const kernel = saturationKernel(sampleRate);
	kernel.set(...saturationKernelValues(settings));
	return kernel;
}

export const SATURATION_PROCESSOR = "bopcut-saturation";
/** Messages per second the processor sends for its meter, once asked. */
const METER_RATE = 30;

/** What the worklet takes as its settings: whether it is on and its kernel's values. */
export interface SaturationWorkletSettings {
	active: boolean;
	values: number[];
}

export function saturationWorkletSettings(settings: SaturationSettings): SaturationWorkletSettings {
	return { active: saturationIsActive(settings), values: saturationKernelValues(settings) };
}

/**
 * The AudioWorklet processor: the kernel above on the clip's stereo sound. Its first settings come in
 * `processorOptions.settings`, later ones as `{ settings }` messages, both SaturationWorkletSettings;
 * `{ meter: true }` asks for `{ input, output }` (dB: the loudest in and out) about METER_RATE times a
 * second until `{ meter: false }`, and `{ stop: true }` lets it end.
 */
export function saturationWorkletSource(): string {
	return `{
const createKernel = (${saturationKernel.toString()});
class SaturationProcessor extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this.kernel = createKernel(sampleRate);
		this.frame = new Float64Array(2);
		this.on = false;
		this.meter = false;
		this.alive = true;
		this.frames = 0;
		this.loudestIn = 0;
		this.loudestOut = 0;
		const first = options && options.processorOptions && options.processorOptions.settings;
		if (first) this.apply(first);
		this.port.onmessage = ({ data }) => {
			if (data.settings) this.apply(data.settings);
			if (data.meter !== undefined) {
				this.meter = data.meter;
				this.frames = 0;
				this.loudestIn = 0;
				this.loudestOut = 0;
			}
			if (data.stop) this.alive = false;
		};
	}
	apply(s) {
		// Turned on, it starts fresh, as a clip's export does at its start.
		if (s.active && !this.on) this.kernel = createKernel(sampleRate);
		this.kernel.set(s.values[0], s.values[1], s.values[2], s.values[3], s.values[4]);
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
				if (this.meter) this.loudestIn = Math.max(this.loudestIn, Math.abs(frame[0]), Math.abs(frame[1]));
				this.kernel.run(frame);
				if (this.meter) this.loudestOut = Math.max(this.loudestOut, Math.abs(frame[0]), Math.abs(frame[1]));
			}
			output[0][i] = frame[0];
			output[1][i] = frame[1];
		}
		if (this.meter) {
			this.frames += left.length;
			if (this.frames >= sampleRate / ${METER_RATE}) {
				const db = (level) => (level > 1e-6 ? 20 * Math.log10(level) : -120);
				this.port.postMessage({ input: db(this.loudestIn), output: db(this.loudestOut) });
				this.frames = 0;
				this.loudestIn = 0;
				this.loudestOut = 0;
			}
		}
		return this.alive;
	}
}
registerProcessor(${JSON.stringify(SATURATION_PROCESSOR)}, SaturationProcessor);
}
`;
}
