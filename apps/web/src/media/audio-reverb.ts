// Reverb on a clip's sound, a part of its chain (media/audio-chain): the sound of a place around it. Written from
// the method (a feedback delay network, after Jot and Chaigne, 1991), not from any code:
// - the sound goes through a low cut, a wait (Pre-delay) and a few allpass filters, which smear it;
// - its first reflections are a handful of single copies, close together in a room, later and softer in a hall; a
//   plate has none;
// - eight delays feed each other through an orthogonal matrix, so the echoes get denser and denser. Each has a
//   gain that brings it down 60 dB in Decay seconds, whatever its length, and loses its highs faster (Tone);
// - half of the delays breathe by a fraction of a millisecond, so no ringing note stands out.
// The dry sound is not delayed. Up to 50 % of Mix it stays as loud as it was and the reverb joins it; above that it
// goes down. The reverb rings on after the clip's end (reverbTailSeconds), in preview and export alike: two parts of
// a split clip sound as one, since each part's tail lies under the next.
// One kernel does the work for both paths, as for the compressor: the export calls it sample by sample, and preview
// runs its source text inside an AudioWorklet. A level glides when it changes while the sound plays; another place
// (its type, size or wait) comes in after a short dip. A setting is stored on the clip only once it is changed; a
// clip without `revOn` has none.

import type { ParamDefinition } from "@/params";

export const REV_TYPES = ["room", "hall", "plate"] as const;
export type ReverbType = (typeof REV_TYPES)[number];

export interface ReverbSettings {
	on: boolean;
	type: ReverbType;
	/** How far its walls are, in %. */
	size: number;
	/** How long it takes to fall by 60 dB, in seconds. */
	decay: number;
	/** The wait before it starts, in ms: a little keeps a voice in front. */
	preDelay: number;
	/** -100 (dark, as with curtains) to 100 (bright, as with tiles). */
	tone: number;
	/** How much of it, in %: up to 50 the dry sound stays as it is, 100 is the reverb alone. */
	mix: number;
}

export type ReverbField = "size" | "decay" | "preDelay" | "tone" | "mix";

interface Range { key: string; min: number; max: number; fallback: number; step: number }

const RANGES: Record<ReverbField, Range> = {
	size: { key: "revSize", min: 0, max: 100, fallback: 50, step: 1 },
	decay: { key: "revDecay", min: 0.2, max: 10, fallback: 1, step: 0.1 },
	preDelay: { key: "revPreDelay", min: 0, max: 200, fallback: 10, step: 1 },
	tone: { key: "revTone", min: -100, max: 100, fallback: 0, step: 1 },
	mix: { key: "revMix", min: 0, max: 100, fallback: 25, step: 1 },
};
export const REV_FIELDS: readonly ReverbField[] = ["mix", "decay", "size", "tone", "preDelay"];

export const DEFAULT_REVERB: ReverbSettings = {
	on: false, type: "room",
	size: RANGES.size.fallback, decay: RANGES.decay.fallback, preDelay: RANGES.preDelay.fallback, tone: RANGES.tone.fallback, mix: RANGES.mix.fallback,
};

const numberParam = (field: ReverbField, slider: { detent?: number } = {}): ParamDefinition => {
	const { key, min, max, fallback, step } = RANGES[field];
	return { key, labelKey: `params.${key}` as ParamDefinition["labelKey"], type: "number", default: fallback, min, max, step, keyframable: false, scrubPerPixel: step, slider } as ParamDefinition;
};
/** The reverb's settings as clip parameters: kept out of the parameter list, read here and by "paste attributes". */
export const REV_PARAMS: readonly ParamDefinition[] = [
	{ key: "revOn", labelKey: "params.revOn", type: "boolean", default: false, keyframable: false },
	{
		key: "revType", labelKey: "params.revType", type: "select", default: "room", keyframable: false,
		options: [
			{ value: "room", labelKey: "properties.revTypeRoom" },
			{ value: "hall", labelKey: "properties.revTypeHall" },
			{ value: "plate", labelKey: "properties.revTypePlate" },
		],
	},
	numberParam("size"), numberParam("decay"), numberParam("preDelay"), numberParam("tone", { detent: 0 }), numberParam("mix"),
];
const REV_PARAM_BY_KEY = new Map(REV_PARAMS.map((param) => [param.key, param]));
export const REV_PARAM_KEYS: ReadonlySet<string> = new Set(REV_PARAM_BY_KEY.keys());
export const revParamDefinition = (key: string): ParamDefinition | null => REV_PARAM_BY_KEY.get(key) ?? null;
export const revFieldKey = (field: ReverbField): string => RANGES[field].key;

function numberOf(value: unknown, { min, max, fallback }: Range): number {
	const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
	return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}
const isType = (value: unknown): value is ReverbType => REV_TYPES.some((type) => type === value);

/** The clip's reverb: defaults where a setting is not stored, each held to its range. */
export function readReverb(params: Record<string, unknown>): ReverbSettings {
	return {
		on: params.revOn === true,
		type: isType(params.revType) ? params.revType : DEFAULT_REVERB.type,
		size: numberOf(params.revSize, RANGES.size),
		decay: numberOf(params.revDecay, RANGES.decay),
		preDelay: numberOf(params.revPreDelay, RANGES.preDelay),
		tone: numberOf(params.revTone, RANGES.tone),
		mix: numberOf(params.revMix, RANGES.mix),
	};
}

/** The stored settings for a change, each rounded to its step. */
export function writeReverb(change: Partial<ReverbSettings>): Record<string, boolean | number | string> {
	const out: Record<string, boolean | number | string> = {};
	if (change.on !== undefined) out.revOn = change.on;
	if (change.type !== undefined) out.revType = isType(change.type) ? change.type : DEFAULT_REVERB.type;
	for (const field of REV_FIELDS) {
		const value = change[field];
		if (value === undefined) continue;
		const range = RANGES[field];
		// 0.1 steps: no 0.30000000000000004 in a project file.
		out[range.key] = Number((Math.round(numberOf(value, range) / range.step) * range.step).toFixed(range.step < 1 ? 1 : 0));
	}
	return out;
}

/** Whether it changes the sound. */
export const reverbIsActive = (settings: ReverbSettings): boolean => settings.on && settings.mix > 0;

/** How long it rings on after the sound stops: until it is 60 dB down. 0 when it does nothing. */
export const reverbTailSeconds = (settings: ReverbSettings): number => (reverbIsActive(settings) ? settings.decay + settings.preDelay / 1000 + 0.15 : 0);

export const REV_PRESETS = ["smallRoom", "bathroom", "vocalPlate", "concertHall", "cathedral"] as const;
export type ReverbPreset = (typeof REV_PRESETS)[number];
export const REV_PRESET_SETTINGS: Record<ReverbPreset, Omit<ReverbSettings, "on">> = {
	smallRoom: { type: "room", size: 35, decay: 0.5, preDelay: 0, tone: -10, mix: 20 },
	bathroom: { type: "room", size: 20, decay: 1.1, preDelay: 0, tone: 80, mix: 35 },
	vocalPlate: { type: "plate", size: 50, decay: 1.4, preDelay: 25, tone: 10, mix: 18 },
	concertHall: { type: "hall", size: 60, decay: 2.4, preDelay: 25, tone: 0, mix: 30 },
	cathedral: { type: "hall", size: 100, decay: 5.5, preDelay: 45, tone: -20, mix: 40 },
};

/** The preset the settings are exactly, if any. */
export function matchingRevPreset(settings: ReverbSettings): ReverbPreset | null {
	return REV_PRESETS.find((preset) => {
		const values = REV_PRESET_SETTINGS[preset];
		return values.type === settings.type && REV_FIELDS.every((field) => Math.abs(values[field] - settings[field]) < RANGES[field].step / 2);
	}) ?? null;
}

/** The kernel's per-sample work, the same in export and preview. */
export interface ReverbKernel {
	/** type: 0 Room, 1 Hall, 2 Plate; size 0 to 100; decay in seconds; preDelay in ms; tone -100 to 100; mix 0 to 100. */
	set: (type: number, size: number, decay: number, preDelay: number, tone: number, mix: number) => void;
	/** One stereo frame, processed in place. */
	run: (frame: Float64Array) => void;
}

/**
 * The reverb itself. Self-contained, with plain syntax and no outside names: preview builds its worklet from this
 * source. The first settings are there from the first sample; later ones glide, or come in after a short dip.
 */
export function reverbKernel(sampleRate: number): ReverbKernel {
	// For Room, Hall and Plate: the shortest of the eight delays at size 0 and at size 100 (ms), the low cut (Hz), how
	// much faster the highs go at Tone 0 (their share of the decay), and the level of the first reflections.
	var SHORTEST = [[8, 26], [20, 46], [13, 32]];
	var LOW_CUT = [110, 70, 140];
	var HIGHS = [0.5, 0.42, 0.72];
	var EARLY = [0.75, 0.45, 0];
	// The first reflections, in shortest delays and as gains: left, then right.
	var TAPS = [[0.31, 0.83, 1.27, 1.96, 2.71, 3.67], [0.47, 0.71, 1.43, 1.81, 2.93, 3.41]];
	var TAP_GAINS = [0.8, -0.62, 0.55, 0.43, -0.36, 0.28];
	// The eight delays, in shortest delays: no two in a simple ratio.
	var LINES = [1, 1.1371, 1.2893, 1.4519, 1.6427, 1.8571, 2.0987, 2.3713];
	var SMEAR_MS = [[2.9, 4.6, 7.7, 11.4], [3.3, 4.2, 8.4, 10.7]];
	var SMEAR_GAINS = [0.7, 0.7, 0.62, 0.62];
	// Above this the highs' share counts in full.
	var CROSSOVER = 3500;
	// The delays that breathe, by this much (ms), so often a second.
	var BREATH_MS = 0.22;
	var BREATHS = [0.31, 0.47, 0.67, 0.89];

	var samples = function (ms: number): number { return Math.max(1, Math.round((ms / 1000) * sampleRate)); };
	// Every delay lies in one ring, each at its own place, and all move on together: what was written at a place some
	// samples ago is that far behind it now.
	var WAIT_MS = 320;
	var waits = new Int32Array(2), smears = new Int32Array(8), lines = new Int32Array(8);
	var total = 0;
	function place(longest: number): number {
		total += longest + 8;
		return total - 4;
	}
	for (var w = 0; w < 2; w++) waits[w] = place(samples(WAIT_MS));
	for (var s = 0; s < 8; s++) smears[s] = place(samples(SMEAR_MS[s >> 2][s & 3]));
	for (var l = 0; l < 8; l++) lines[l] = place(samples(LINES[l] * SHORTEST[1][1] + 2));
	var size = 1;
	while (size < total) size *= 2;
	var ring = new Float32Array(size);
	var mask = size - 1;
	var at = 0;

	// How far behind each is read.
	var lengths = new Int32Array(8), smearLengths = new Int32Array(8), taps = new Int32Array(12);
	var smearGains = new Float64Array(8);
	for (var g = 0; g < 8; g++) {
		smearLengths[g] = samples(SMEAR_MS[g >> 2][g & 3]);
		smearGains[g] = SMEAR_GAINS[g & 3];
	}
	var tapGains = new Float64Array(TAP_GAINS);
	var lows = new Float64Array(8), highs = new Float64Array(8), toLows = new Float64Array(8), toHighs = new Float64Array(8), kept = new Float64Array(8), out = new Float64Array(8);
	var wait = 0;
	var damp = 1 - Math.exp((-2 * Math.PI * CROSSOVER) / sampleRate);
	// Two first-order low cuts in a row, left and right: last in, last out.
	var cut = 0;
	var cuts = new Float64Array(8);
	// How far into its breath each breathing delay is, its place between two samples now, and how often that is worked out.
	var breath = new Float64Array(4), whole = new Int32Array(4), part = new Float64Array(4), partStep = new Float64Array(4);
	var EVERY = 32;
	var untilBreath = 0;
	var depth = (BREATH_MS / 1000) * sampleRate;

	var glide = 1 - Math.exp(-1 / (0.01 * sampleRate));
	var dry = 1, toDry = 1, wet = 0, toWet = 0, level = 1, toLevel = 1, early = 0;
	// While the place changes: down to 0, change, and back up. What goes around in the delays dips too, or its jump
	// would come back as a click.
	var dip = 1;
	var dipStep = 1 / (0.015 * sampleRate);
	// The next change of place waits until this one has been heard for a moment: a slider that is dragged changes it
	// many times a second, and dip after dip would leave no reverb at all.
	var settled = 0;
	// The delays' gains glide for this many samples more.
	var gliding = 0;
	var shape: number[] = [];
	var next: number[] | null = null;
	var started = false;

	// The delays for a place.
	function build(to: number[]): void {
		shape = to;
		var type = to[0];
		var shortest = SHORTEST[type][0] * Math.pow(SHORTEST[type][1] / SHORTEST[type][0], to[1] / 100);
		for (var i = 0; i < 8; i++) lengths[i] = samples(LINES[i] * shortest);
		wait = Math.round((to[2] / 1000) * sampleRate);
		// Reflections that come much later would be heard one by one.
		for (var k = 0; k < 12; k++) taps[k] = wait + samples(TAPS[k < 6 ? 0 : 1][k % 6] * Math.min(shortest, 28));
		cut = Math.exp((-2 * Math.PI * LOW_CUT[type]) / sampleRate);
		early = 0.6 * EARLY[type];
		breathe(0);
		fade(to[3], to[4]);
		lows.set(toLows);
		highs.set(toHighs);
		gliding = 0;
	}
	// Where the breathing delays are read for the next EVERY samples: from where they are, straight to where they go.
	function breathe(by: number): void {
		for (var i = 0; i < 4; i++) {
			breath[i] = (breath[i] + (2 * Math.PI * BREATHS[i] * by) / sampleRate) % (2 * Math.PI);
			var now = lengths[2 * i] + depth * Math.sin(breath[i] + i);
			var then = lengths[2 * i] + depth * Math.sin(breath[i] + i + (2 * Math.PI * BREATHS[i] * EVERY) / sampleRate);
			whole[i] = Math.floor(now);
			part[i] = now - whole[i];
			partStep[i] = (then - now) / EVERY;
		}
		untilBreath = EVERY;
	}
	// Each delay's gain for the low and the high end, and the level that keeps every place about as loud.
	function fade(decay: number, tone: number): void {
		var base = HIGHS[shape[0]];
		var share = tone >= 0 ? base + (0.97 - base) * (tone / 100) : base * Math.pow(0.25, -tone / 100);
		var power = 0;
		for (var i = 0; i < 8; i++) {
			var seconds = lengths[i] / sampleRate;
			toLows[i] = Math.pow(10, (-3 * seconds) / decay);
			toHighs[i] = Math.pow(10, (-3 * seconds) / (decay * share));
			power += (toLows[i] * toLows[i]) / 8;
		}
		gliding = Math.round(0.08 * sampleRate);
		// A long one builds up for longer than a word lasts: it counts for what is there after 0.4 s.
		var built = 1 - Math.pow(10, (-6 * 0.4) / decay);
		toLevel = Math.sqrt((1 - power) / (2 * built));
	}
	function lowCut(s: number, x: number): number {
		var y = cut * (cuts[s + 1] + x - cuts[s]);
		cuts[s] = x;
		cuts[s + 1] = y;
		var z = cut * (cuts[s + 3] + y - cuts[s + 2]);
		cuts[s + 2] = y;
		cuts[s + 3] = z;
		// Tiny numbers are slow to count with: far below hearing, this keeps the delays off them.
		return z + 1e-15;
	}
	// Through the four allpass filters of a side, the first at `s`.
	function smear(s: number, x: number): number {
		for (var k = s; k < s + 4; k++) {
			var place = at + smears[k];
			var behind = ring[(place - smearLengths[k]) & mask];
			var into = x - smearGains[k] * behind;
			ring[place & mask] = into;
			x = behind + smearGains[k] * into;
		}
		return x;
	}

	function process(frame: Float64Array): void {
		ring[(at + waits[0]) & mask] = lowCut(0, frame[0]);
		ring[(at + waits[1]) & mask] = lowCut(4, frame[1]);
		if (untilBreath === 0) breathe(EVERY);
		untilBreath--;
		for (var i = 0; i < 8; i++) {
			var heard: number;
			if ((i & 1) === 0) {
				// Between its samples (third-order Hermite), so the highs stay.
				var b = i >> 1;
				var t = part[b];
				var from = at + lines[i] - whole[b];
				var p0 = ring[(from + 1) & mask], p1 = ring[from & mask], p2 = ring[(from - 1) & mask], p3 = ring[(from - 2) & mask];
				heard = (((0.5 * (p3 - p0) + 1.5 * (p1 - p2)) * t + p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3) * t + 0.5 * (p2 - p0)) * t + p1;
				part[b] = t + partStep[b];
			} else heard = ring[(at + lines[i] - lengths[i]) & mask];
			heard *= dip;
			// All of it at the gain of the highs, and the lows up to theirs.
			var low = kept[i] + damp * (heard - kept[i]);
			kept[i] = low;
			out[i] = highs[i] * heard + (lows[i] - highs[i]) * low;
		}
		var o0 = out[0], o1 = out[1], o2 = out[2], o3 = out[3], o4 = out[4], o5 = out[5], o6 = out[6], o7 = out[7];
		// The first four come from the left and the others from the right, and they meet in the matrix.
		var left = (o0 - o1 + o2 - o3) * level, right = (o4 - o5 + o6 - o7) * level;
		// The matrix: every delay into every other one, as loud together as they were (Hadamard, over the root of 8).
		var a0 = o0 + o1, a1 = o0 - o1, a2 = o2 + o3, a3 = o2 - o3, a4 = o4 + o5, a5 = o4 - o5, a6 = o6 + o7, a7 = o6 - o7;
		var b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
		var N = 0.35355339059327373;
		var one = smear(0, dip * ring[(at + waits[0] - wait) & mask]), other = smear(4, dip * ring[(at + waits[1] - wait) & mask]);
		ring[(at + lines[0]) & mask] = one + (b0 + b4) * N;
		ring[(at + lines[1]) & mask] = one + (b1 + b5) * N;
		ring[(at + lines[2]) & mask] = one + (b2 + b6) * N;
		ring[(at + lines[3]) & mask] = one + (b3 + b7) * N;
		ring[(at + lines[4]) & mask] = other + (b0 - b4) * N;
		ring[(at + lines[5]) & mask] = other + (b1 - b5) * N;
		ring[(at + lines[6]) & mask] = other + (b2 - b6) * N;
		ring[(at + lines[7]) & mask] = other + (b3 - b7) * N;
		if (early > 0) {
			var first = 0, second = 0;
			for (var k = 0; k < 6; k++) {
				first += tapGains[k] * ring[(at + waits[0] - taps[k]) & mask];
				second += tapGains[k] * ring[(at + waits[1] - taps[k + 6]) & mask];
			}
			left += early * first;
			right += early * second;
		}
		at = (at + 1) & mask;
		var amount = wet * dip;
		frame[0] = dry * frame[0] + amount * left;
		frame[1] = dry * frame[1] + amount * right;
	}

	return {
		set: function (type: number, size: number, decay: number, preDelay: number, tone: number, mix: number) {
			var to = [type === 1 || type === 2 ? type : 0, Math.min(100, Math.max(0, size)), Math.min(200, Math.max(0, preDelay)), Math.min(10, Math.max(0.2, decay)), Math.min(100, Math.max(-100, tone))];
			var share = Math.min(100, Math.max(0, mix)) / 100;
			toDry = Math.min(1, 2 - 2 * share);
			toWet = Math.min(1, 2 * share);
			if (!started) {
				started = true;
				build(to);
				dry = toDry;
				wet = toWet;
				level = toLevel;
				return;
			}
			if (to[0] !== shape[0] || to[1] !== shape[1] || to[2] !== shape[2]) next = to;
			else {
				next = null;
				shape = to;
				fade(to[3], to[4]);
			}
		},
		run: function (frame: Float64Array) {
			dry += glide * (toDry - dry);
			wet += glide * (toWet - wet);
			level += glide * (toLevel - level);
			if (gliding > 0) {
				gliding--;
				for (var i = 0; i < 8; i++) {
					lows[i] = gliding > 0 ? lows[i] + glide * (toLows[i] - lows[i]) : toLows[i];
					highs[i] = gliding > 0 ? highs[i] + glide * (toHighs[i] - highs[i]) : toHighs[i];
				}
			}
			if (settled > 0) settled--;
			if (next && settled === 0) {
				dip -= dipStep;
				if (dip <= 0) {
					dip = 0;
					build(next);
					level = toLevel;
					next = null;
					settled = Math.round(0.15 * sampleRate);
				}
			} else if (dip < 1) dip = Math.min(1, dip + dipStep / 2);
			process(frame);
		},
	};
}

const TYPE_CODES: Record<ReverbType, number> = { room: 0, hall: 1, plate: 2 };
/** The kernel's settings for the clip's. */
export const reverbKernelValues = (settings: ReverbSettings): [number, number, number, number, number, number] =>
	[TYPE_CODES[settings.type], settings.size, settings.decay, settings.preDelay, settings.tone, settings.mix];

/** A kernel set to the settings, for the export. */
export function createReverbKernel(settings: ReverbSettings, sampleRate: number): ReverbKernel {
	const kernel = reverbKernel(sampleRate);
	kernel.set(...reverbKernelValues(settings));
	return kernel;
}

export const REVERB_PROCESSOR = "bopcut-reverb";

/** What the worklet takes as its settings: whether it is on, its kernel's values and how long it rings on (s). */
export interface ReverbWorkletSettings {
	active: boolean;
	values: number[];
	tail: number;
}

export const reverbWorkletSettings = (settings: ReverbSettings): ReverbWorkletSettings =>
	({ active: settings.on, values: reverbKernelValues(settings), tail: reverbTailSeconds({ ...settings, on: true, mix: 100 }) });

/**
 * The AudioWorklet processor: the kernel above on the clip's stereo sound. Its first settings come in
 * `processorOptions.settings`, later ones as `{ settings }` messages, both ReverbWorkletSettings; `{ stop: true }`
 * lets it end. Turned off, it fades first. Once the clip is silent for as long as its tail lasts, it rests, so clips
 * that are over cost nothing.
 */
export function reverbWorkletSource(): string {
	return `{
const createKernel = (${reverbKernel.toString()});
class ReverbProcessor extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this.kernel = null;
		this.frame = new Float64Array(2);
		this.on = false;
		this.alive = true;
		this.tail = 0;
		// Frames of silence so far, and frames left before it is off.
		this.quiet = Infinity;
		this.leaving = 0;
		const first = options && options.processorOptions && options.processorOptions.settings;
		if (first) this.apply(first);
		this.port.onmessage = ({ data }) => {
			if (data.settings) this.apply(data.settings);
			if (data.stop) this.alive = false;
		};
	}
	apply(s) {
		const v = s.values;
		if (!s.active && !this.on) return;
		// What still rings gets the time of its new settings from here on.
		if (this.quiet <= this.tail) this.quiet = 0;
		this.tail = s.tail * sampleRate;
		// Turned on, it starts fresh, as a clip's export does at its start.
		if (!this.on) this.kernel = createKernel(sampleRate);
		this.on = true;
		this.leaving = s.active ? 0 : Math.round(0.08 * sampleRate);
		this.kernel.set(v[0], v[1], v[2], v[3], v[4], s.active ? v[5] : 0);
	}
	process(inputs, outputs) {
		const input = inputs[0];
		const output = outputs[0];
		const left = input[0];
		const right = input[1] || left;
		if (!left && (!this.on || this.quiet > this.tail)) return this.alive;
		const frame = this.frame;
		for (let i = 0; i < output[0].length; i++) {
			frame[0] = left ? left[i] : 0;
			frame[1] = left ? right[i] : 0;
			if (frame[0] === 0 && frame[1] === 0) this.quiet++;
			else this.quiet = 0;
			if (this.on && this.quiet <= this.tail) this.kernel.run(frame);
			output[0][i] = frame[0];
			output[1][i] = frame[1];
			if (this.leaving > 0 && --this.leaving === 0) this.on = false;
		}
		return this.alive;
	}
}
registerProcessor(${JSON.stringify(REVERB_PROCESSOR)}, ReverbProcessor);
}
`;
}
