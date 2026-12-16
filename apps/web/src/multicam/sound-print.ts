// A small print of a recording's sound, to find where another recording of the same moment lines up with it:
// how the loudness of each of a few bands rises and falls, a hundred times a second. It looks alike from
// microphones that sound nothing alike, and two hours of it take six megabytes.
import { makeFft } from "./fft";

/** The sound is read at this rate, as mono 16-bit samples. */
export const PRINT_SAMPLE_RATE = 8000;
/** Frames of a print in a second. */
export const PRINT_RATE = 100;
const HOP = PRINT_SAMPLE_RATE / PRINT_RATE;
const WINDOW = 256;
/** Edges of the bands in Hz: what speech and claps have most of, below what a cheap microphone or codec cuts off. */
const EDGES = [150, 250, 400, 600, 900, 1300, 1900, 2700, 3800];
export const PRINT_BANDS = EDGES.length - 1;
/** Only what changes faster than about this many seconds counts: not a fan, a hum or the recording's level. */
const SLOW = 0.5;
/** What a band changes by at most, in its own usual changes: one clap does not outweigh a minute of speech. */
const MOST = 3;
/** Quieter than this (about -70 dB) is silence: its tiny changes are the recorder's own noise. */
const SILENCE = 10 ** -7;

export type SoundPrint = {
	/** How long the sound is. */
	seconds: number;
	frames: number;
	/** How far its loud moments are above its quiet ones, in dB: more for a microphone close to who speaks. */
	range: number;
	/** For each band its changes, frame by frame: -127 to 127 stands for `MOST` usual changes; 0 where it is silent. */
	bands: Int8Array[];
};

/** Reads a sound piece by piece into its print. */
export function soundPrinter(): { push: (samples: Int16Array) => void; finish: () => SoundPrint } {
	const fft = makeFft(WINDOW);
	const shape = Float64Array.from({ length: WINDOW }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / WINDOW)) / 32768);
	const bandOf = Int8Array.from({ length: WINDOW / 2 }, (_, bin) => {
		const hz = (bin * PRINT_SAMPLE_RATE) / WINDOW;
		return hz < EDGES[0] ? -1 : EDGES.findIndex((_, band) => band < PRINT_BANDS && hz < EDGES[band + 1]);
	});
	const [re, im] = [new Float64Array(WINDOW), new Float64Array(WINDOW)];
	/** The loudness of each band in each frame, in natural logarithms; NaN where it is silent. */
	const levels: Float32Array[] = Array.from({ length: PRINT_BANDS }, () => new Float32Array(PRINT_RATE * 60));
	let frames = 0;
	let total = 0;
	/** How many frames are that many dB below the loudest there can be. */
	const loudness = new Float64Array(-10 * Math.log10(SILENCE) + 1);
	const count = (energy: number) => { loudness[Math.max(0, Math.min(loudness.length - 1, Math.round(-10 * Math.log10(Math.max(SILENCE, energy)))))]++; };
	// The last samples that are not done yet. A frame looks at the window around its time, so the sound starts after half an empty one.
	let rest = new Int16Array(WINDOW / 2);

	const keep = (band: number, frame: number, energy: number) => {
		if (frame >= levels[band].length) {
			const larger = new Float32Array(levels[band].length * 2);
			larger.set(levels[band]);
			levels[band] = larger;
		}
		levels[band][frame] = energy > SILENCE ? Math.log(energy) : Number.NaN;
	};
	const [first, second] = [new Float64Array(PRINT_BANDS), new Float64Array(PRINT_BANDS)];
	/** Two frames at once: one as the real and one as the imaginary part of a transform. */
	const takeTwo = (samples: Int16Array, at: number) => {
		for (let i = 0; i < WINDOW; i++) {
			re[i] = samples[at + i] * shape[i];
			im[i] = samples[at + HOP + i] * shape[i];
		}
		fft(re, im);
		first.fill(0);
		second.fill(0);
		for (let bin = 1; bin < WINDOW / 2; bin++) {
			const band = bandOf[bin];
			if (band < 0) continue;
			const mirror = WINDOW - bin;
			const [a, b, c, d] = [re[bin] + re[mirror], im[bin] - im[mirror], im[bin] + im[mirror], re[mirror] - re[bin]];
			first[band] += a * a + b * b;
			second[band] += c * c + d * d;
		}
		for (let band = 0; band < PRINT_BANDS; band++) {
			keep(band, frames, first[band] / WINDOW);
			keep(band, frames + 1, second[band] / WINDOW);
		}
		count(first.reduce((sum, energy) => sum + energy, 0) / WINDOW);
		count(second.reduce((sum, energy) => sum + energy, 0) / WINDOW);
		frames += 2;
	};
	const take = (samples: Int16Array) => {
		const all = new Int16Array(rest.length + samples.length);
		all.set(rest);
		all.set(samples, rest.length);
		let at = 0;
		for (; at + HOP + WINDOW <= all.length; at += 2 * HOP) takeTwo(all, at);
		rest = all.slice(at);
	};
	return {
		push(samples) {
			total += samples.length;
			take(samples);
		},
		finish() {
			take(new Int16Array(WINDOW / 2 + 2 * HOP));
			const length = Math.min(frames, Math.ceil(total / HOP));
			return { seconds: total / PRINT_SAMPLE_RATE, frames: length, range: below(loudness, 0.9) - below(loudness, 0.1), bands: levels.map((band) => changesOf(band.subarray(0, length))) };
		},
	};
}

/** How many dB below the loudest there can be this share of the frames reaches, counted from the loud end. */
function below(loudness: Float64Array, share: number): number {
	let left = loudness.reduce((sum, count) => sum + count, 0) * share;
	const at = loudness.findIndex((count) => (left -= count) <= 0);
	return Math.max(0, at);
}

/** A band's level without its slow part, in units of how much it usually changes. */
function changesOf(level: Float32Array): Int8Array {
	const reach = Math.round((SLOW * PRINT_RATE) / 2);
	const changes = new Float32Array(level.length);
	let [sum, count] = [0, 0];
	const add = (at: number, sign: 1 | -1) => {
		if (at < 0 || at >= level.length || Number.isNaN(level[at])) return;
		sum += sign * level[at];
		count += sign;
	};
	for (let at = 0; at < reach; at++) add(at, 1);
	let [squares, heard] = [0, 0];
	for (let at = 0; at < level.length; at++) {
		add(at + reach, 1);
		add(at - reach - 1, -1);
		if (Number.isNaN(level[at])) continue;
		changes[at] = level[at] - sum / count;
		squares += changes[at] ** 2;
		heard++;
	}
	const usual = Math.sqrt(squares / Math.max(1, heard));
	if (!(usual > 1e-6)) return new Int8Array(level.length);
	return Int8Array.from(changes, (change) => Math.round((Math.max(-MOST, Math.min(MOST, change / usual)) / MOST) * 127));
}
