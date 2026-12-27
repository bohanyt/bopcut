// The sound of typing, made here from noise and a few falling tones: no recorded samples, so nothing to license.
import type { TypedKey } from "@/text/typing-times";

export const TYPING_RATE = 48_000;
/** A key rings this long, in seconds. */
export const KEY_SECONDS = 0.09;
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
	letter: { pitch: 1, body: 0.55, level: 0.85 },
	// A wide key: deeper and rounder.
	space: { pitch: 0.68, body: 0.85, level: 0.95 },
	back: { pitch: 1.12, body: 0.45, level: 0.75 },
} as const;

/** One key at `from`: the tick of the key going down, its low body, and the lighter tick as it comes up. */
function addKey(samples: Float32Array, from: number, kind: TypedKey["kind"], next: () => number) {
	const { pitch, body, level } = KINDS[kind];
	const tune = pitch * (0.9 + next() * 0.2);
	const loud = level * (0.75 + next() * 0.25);
	const low = 2 * Math.PI * 210 * tune / TYPING_RATE;
	const mid = 2 * Math.PI * 1150 * tune / TYPING_RATE;
	const up = Math.round(TYPING_RATE * (0.045 + next() * 0.012));
	const length = Math.min(Math.round(KEY_SECONDS * TYPING_RATE), samples.length - from);
	let before = 0;
	let smooth = 0;
	for (let i = 0; i < length; i++) {
		const noise = next() * 2 - 1;
		// Noise without its lowest and highest parts: a tick, not a hiss.
		smooth += (noise - smooth) * 0.55;
		const tick = smooth - before;
		before = smooth;
		const at = i / TYPING_RATE;
		const attack = Math.min(1, i / 24);
		const released = i < up ? 0 : Math.exp(-(i - up) / (TYPING_RATE * 0.0025)) * 0.28;
		const end = Math.min(1, (length - i) / 240);
		samples[from + i] += loud * end * (
			tick * (Math.exp(-at / 0.0035) * attack + released) * 0.9
			+ Math.sin(low * i) * Math.exp(-at / 0.016) * body * attack
			+ Math.sin(mid * i) * Math.exp(-at / 0.006) * 0.3 * attack
		);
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
