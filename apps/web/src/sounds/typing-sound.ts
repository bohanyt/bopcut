// The sound of typing, made here from noise: no recorded samples, so nothing to license.
import type { TypedKey } from "@/text/typing-times";

export const TYPING_RATE = 48_000;
/** A key rings this long, in seconds. */
export const KEY_SECONDS = 0.13;
/** The loudest a key gets (about -10 dB), so typing stays under a voice. */
const PEAK = 0.32;

/** The same row of numbers from 0 to 1 every time, so a text always sounds the same (mulberry32). */
function numbers(seed: number) {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const KINDS = {
	letter: { pitch: 1, body: 1, level: 0.8 },
	// A wide key: deeper and rounder.
	space: { pitch: 0.74, body: 1.5, level: 1 },
	back: { pitch: 1.1, body: 0.85, level: 0.75 },
} as const;

/** Noise rung through a resonance at `hertz`: `sharp` is how much it sings (a key's plastic: hardly). */
function resonance(hertz: number, sharp: number) {
	const turn = 2 * Math.PI * hertz / TYPING_RATE, alpha = Math.sin(turn) / (2 * sharp), whole = 1 + alpha;
	let [in1, in2, out1, out2] = [0, 0, 0, 0];
	return (value: number) => {
		const out = (alpha * (value - in2) + 2 * Math.cos(turn) * out1 - (1 - alpha) * out2) / whole;
		[in2, in1, out2, out1] = [in1, value, out1, out];
		return out;
	};
}

/**
 * One key at `from`: the key landing (a short knock with a low body under it), and the lighter tick as it comes up.
 * All of it is noise through broad resonances, never a tone: a tone in each key makes a tune of the typing.
 */
function addKey(samples: Float32Array, from: number, kind: TypedKey["kind"], next: () => number) {
	const { pitch, body, level } = KINDS[kind];
	// Fingers differ: each key has a place, a weight and a pace of its own.
	const tune = pitch * (0.8 + next() * 0.4);
	const loud = level * (0.45 + next() * 0.55);
	const weight = body * (0.7 + next() * 0.6);
	const [low, middle, high] = [resonance(150 * tune, 1.4), resonance(1100 * tune, 0.9), resonance(3200 * tune, 0.8)];
	const up = Math.round(TYPING_RATE * (0.06 + next() * 0.03)), release = 0.18 + next() * 0.16;
	const length = Math.min(Math.round(KEY_SECONDS * TYPING_RATE), samples.length - from);
	for (let i = 0; i < length; i++) {
		const noise = next() * 2 - 1;
		const at = i / TYPING_RATE, risen = (i - up) / TYPING_RATE;
		// Down, and up again: how hard the key knocks at this moment.
		const knock = Math.min(1, i / 20) * Math.exp(-at / 0.005) + (risen < 0 ? 0 : release * Math.exp(-risen / 0.003));
		const thump = Math.min(1, i / 40) * Math.exp(-at / 0.02);
		const end = Math.min(1, (length - i) / 240);
		samples[from + i] += loud * end * (middle(noise * knock) + 0.3 * high(noise * knock) + 5 * weight * low(noise * thump));
	}
}

/** The keys as one sound that starts `from` seconds from the clip's start; mono, `TYPING_RATE`. */
export function typingSound(keys: readonly TypedKey[], from = 0): Float32Array {
	const last = keys[keys.length - 1]?.at ?? from;
	const samples = new Float32Array(Math.ceil((last - from + KEY_SECONDS) * TYPING_RATE));
	const next = numbers(keys.length);
	for (const { at, kind } of keys) addKey(samples, Math.round((at - from) * TYPING_RATE), kind, next);
	let loudest = 0;
	for (const sample of samples) loudest = Math.max(loudest, Math.abs(sample));
	if (loudest > 0) for (let i = 0; i < samples.length; i++) samples[i] *= PEAK / loudest;
	return samples;
}
