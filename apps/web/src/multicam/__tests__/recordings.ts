// Recordings of the same talk for tests: what several microphones hear of one sound.
import { PRINT_SAMPLE_RATE, type SoundPrint, soundPrinter } from "../sound-print";

const random = (seed: number) => () => {
	seed = (seed * 1664525 + 1013904223) >>> 0;
	return seed / 2 ** 32;
};

/** Something like talk: syllables of noise and tone at moments that follow no beat, with pauses in between. */
export function talk(seconds: number, seed: number): Float32Array {
	const next = random(seed);
	const out = new Float32Array(Math.round(seconds * PRINT_SAMPLE_RATE));
	for (let at = 0; at < out.length; ) {
		const length = Math.round((0.06 + 0.2 * next()) * PRINT_SAMPLE_RATE);
		const [pitch, color, loud] = [100 + 120 * next(), 300 + 2500 * next(), 0.1 + 0.4 * next()];
		for (let i = 0; i < length && at + i < out.length; i++) {
			const time = i / PRINT_SAMPLE_RATE;
			const swell = Math.sin((Math.PI * i) / length);
			out[at + i] = loud * swell * (0.5 * Math.sin(2 * Math.PI * pitch * time) + 0.4 * Math.sin(2 * Math.PI * color * time) + 0.2 * (next() - 0.5));
		}
		at += length + Math.round((next() < 0.15 ? 0.3 + next() : 0.02 + 0.08 * next()) * PRINT_SAMPLE_RATE);
	}
	return out;
}

export type Microphone = { from?: number; seconds?: number; noise?: number; level?: number; dull?: number; echo?: number; clock?: number; seed?: number };

/** What a microphone that starts `from` seconds in hears of it: its own noise, level, dullness, echo and clock. */
export function heard(sound: Float32Array, { from = 0, seconds = sound.length / PRINT_SAMPLE_RATE - from, noise = 0.002, level = 1, dull = 0, echo = 0, clock = 1, seed = 9 }: Microphone = {}): Int16Array {
	const next = random(seed);
	const out = new Int16Array(Math.round(seconds * PRINT_SAMPLE_RATE));
	const delay = Math.round(0.07 * PRINT_SAMPLE_RATE);
	let smooth = 0;
	for (let i = 0; i < out.length; i++) {
		const at = from * PRINT_SAMPLE_RATE + i * clock;
		const low = Math.floor(at);
		const value = (sound[low] ?? 0) * (1 - (at - low)) + (sound[low + 1] ?? 0) * (at - low) + echo * (sound[low - delay] ?? 0);
		smooth = dull * smooth + (1 - dull) * value;
		out[i] = Math.max(-32768, Math.min(32767, Math.round(32767 * (level * smooth + noise * (next() - 0.5)))));
	}
	return out;
}

export const print = (samples: Int16Array, piece = 65536): SoundPrint => {
	const printer = soundPrinter();
	for (let at = 0; at < samples.length; at += piece) printer.push(samples.subarray(at, at + piece));
	return printer.finish();
};
