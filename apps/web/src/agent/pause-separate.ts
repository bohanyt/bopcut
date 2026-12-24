// Parts a voice from the music or game sound under it without a model: the sound under the words is taken
// to be like what is heard where nobody speaks. Every moment is compared with those pauses, the most similar
// ones say how loud each pitch of the background is, and the rest is the voice. In a stereo recording whose
// voice is in the middle, what comes from the sides is taken out first. Pure: sound goes in and out in blocks.
import { makeFft } from "@/multicam/fft";

/** Pauses closest in time that a moment is compared with: about 14 seconds of them. */
const BANK = 600;
/** The most similar pauses, whose middle level counts. */
const ALIKE = 6;
/** Each time the background found so far is what is compared, so the voice weighs less. */
const ROUNDS = 3;
const BANDS = 160;
/** Moments worked on at once, about a second and a half: short enough for other work to go on in between. */
const BLOCK = 64;
/** Moments made between two rests, while it gets ready. */
const SLICE = 48;
/** Fewer moments without a voice than this (about a second) tell too little. */
export const FEWEST = 40;

export type SeparateSound = {
	rate: number;
	channels: 1 | 2;
	/** Samples per channel. */
	length: number;
	/** `count` samples per channel from `from` on, interleaved, silence outside the sound. */
	read: (from: number, count: number) => Float32Array;
	/** Whether somebody may be heard at a second. */
	busy: (second: number) => boolean;
};

type Moment = { re: Float64Array; im: Float64Array; level: Float32Array; middle?: Float32Array; bands: Float32Array };

/** The voice, in blocks of interleaved samples in order; what is left of the sound is the background. Null when nearly no moment is without a voice. */
export function pauseSeparator({ rate, channels, length, read, busy }: SeparateSound) {
	const size = 2 ** Math.round(Math.log2(rate * 0.09)), hop = size / 4, bins = size / 2 + 1, fft = makeFft(size);
	const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
	const count = Math.ceil(length / hop) + 3, start = (i: number) => (i - 3) * hop;
	const free: number[] = [];
	for (let i = 2; i < count - 2; i++) if (!busy((start(i) + size / 2) / rate)) free.push(i);
	if (free.length < FEWEST) return null;
	// Bands to compare in: narrow where a voice and most notes are, 100 Hz to 6 kHz.
	const low = Math.ceil(100 * size / rate), high = Math.min(bins - 1, Math.floor(6000 * size / rate));
	const edges = [...new Set(Array.from({ length: BANDS + 1 }, (_, b) => Math.round(low + (high - low) * (b / BANDS) ** 1.6)))];

	const spectrum = (i: number) => {
		const sound = read(start(i), size), re = new Float64Array(size), im = new Float64Array(size);
		for (let n = 0; n < size; n++) {
			re[n] = sound[n * channels] * hann[n];
			if (channels === 2) im[n] = sound[n * 2 + 1] * hann[n];
		}
		fft(re, im);
		return { re, im };
	};
	/** Left (a + ib) and right (c + id) at each pitch, from one transform of both; the last ones asked for. */
	const [a, b, c, d] = Array.from({ length: 4 }, () => new Float64Array(bins));
	const sides = (re: Float64Array, im: Float64Array) => {
		for (let k = 0; k < bins; k++) {
			const j = (size - k) % size;
			a[k] = (re[k] + re[j]) / 2;
			b[k] = (im[k] - im[j]) / 2;
			c[k] = (im[k] + im[j]) / 2;
			d[k] = (re[j] - re[k]) / 2;
		}
	};
	/** How much of each pitch is the same left and right, 0 to 1. */
	const middleOf = () => {
		const both = new Float32Array(bins), all = new Float32Array(bins), out = new Float32Array(bins);
		for (let k = 0; k < bins; k++) {
			both[k] = 2 * (a[k] * c[k] + b[k] * d[k]);
			all[k] = a[k] ** 2 + b[k] ** 2 + c[k] ** 2 + d[k] ** 2;
		}
		for (let k = 0; k < bins; k++) {
			let shared = 0, sum = 1e-12;
			for (let n = Math.max(0, k - 2); n <= Math.min(bins - 1, k + 2); n++) { shared += both[n]; sum += all[n]; }
			out[k] = Math.max(0, Math.min(1, shared / sum));
		}
		return out;
	};
	/** A voice in the middle: what is added to the sound while somebody speaks is the same left and right. */
	let centred = false;
	function* findMiddle() {
		const shared = [0, 0], all = [0, 0], moments = [1e-9, 1e-9];
		for (let i = 2, step = Math.max(1, Math.floor(count / 600)), done = 1; i < count - 2; i += step, done++) {
			if (done % SLICE === 0) yield;
			const spoken = busy((start(i) + size / 2) / rate) ? 1 : 0, { re, im } = spectrum(i);
			sides(re, im);
			for (let k = low; k < high; k++) {
				shared[spoken] += 2 * (a[k] * c[k] + b[k] * d[k]);
				all[spoken] += a[k] ** 2 + b[k] ** 2 + c[k] ** 2 + d[k] ** 2;
			}
			moments[spoken]++;
		}
		const added = all[1] / moments[1] - all[0] / moments[0];
		centred = added > 0 && (shared[1] / moments[1] - shared[0] / moments[0]) / added > 0.6;
	}

	const bandsOf = (level: Float32Array) => {
		const out = new Float32Array(edges.length - 1);
		for (let b = 0; b < out.length; b++) {
			let sum = 0;
			for (let k = edges[b]; k < edges[b + 1]; k++) sum += level[k];
			out[b] = sum / (edges[b + 1] - edges[b]);
		}
		return out;
	};
	const moment = (i: number): Moment => {
		const { re, im } = spectrum(i), level = new Float32Array(bins), scale = 2 / size;
		sides(re, im);
		const middle = centred ? middleOf() : undefined;
		for (let k = 0; k < bins; k++) {
			if (middle) level[k] = Math.sqrt((a[k] + c[k]) ** 2 + (b[k] + d[k]) ** 2) / 2 * scale * (middle[k] **= 4);
			else level[k] = (channels === 2 ? (Math.sqrt(a[k] ** 2 + b[k] ** 2) + Math.sqrt(c[k] ** 2 + d[k] ** 2)) / 2 : Math.sqrt(a[k] ** 2 + b[k] ** 2)) * scale;
		}
		return { re, im, level, middle, bands: bandsOf(level) };
	};

	/** The pauses around a block, listened to once each. */
	const known = new Map<number, { level: Float32Array; bands: Float32Array }>();
	let next = 0;
	function* pausesNear(i: number) {
		while (next < free.length && free[next] < i) next++;
		const from = Math.max(0, Math.min(free.length - BANK, next - BANK / 2));
		const near = free.slice(from, from + BANK), first = near[0];
		for (const key of known.keys()) if (key < first) known.delete(key);
		let made = 0;
		for (const each of near) {
			if (known.has(each)) continue;
			const { level, bands } = moment(each);
			known.set(each, { level, bands });
			if (++made % SLICE === 0) yield;
		}
		return near.map((each) => known.get(each)!);
	}

	const heard = (value: number) => Math.log1p(300 * value);
	const middleLevel = (values: Float64Array) => {
		for (let a = 1; a < ALIKE; a++) {
			const value = values[a];
			let b = a - 1;
			for (; b >= 0 && values[b] > value; b--) values[b + 1] = values[b];
			values[b + 1] = value;
		}
		return (values[ALIKE / 2 - 1] + values[ALIKE / 2]) / 2;
	};
	/** The background's level at each pitch, for each moment of a block. */
	const backgrounds = (block: Moment[], pauses: { level: Float32Array; bands: Float32Array }[]) => {
		const width = edges.length - 1, mean = new Float64Array(width), sorted = new Float64Array(ALIKE);
		for (const { bands } of pauses) for (let b = 0; b < width; b++) mean[b] += heard(bands[b]) / pauses.length;
		const table = new Float32Array(pauses.length * width);
		for (const [p, { bands }] of pauses.entries()) {
			let norm = 1e-12;
			for (let b = 0; b < width; b++) norm += (table[p * width + b] = heard(bands[b]) - mean[b]) ** 2;
			norm = 1 / Math.sqrt(norm);
			for (let b = 0; b < width; b++) table[p * width + b] *= norm;
		}
		const look = new Float32Array(width), best = new Int32Array(ALIKE), score = new Float64Array(ALIKE);
		return block.map(({ level, bands }) => {
			let under = bands;
			for (let round = 0; round < ROUNDS; round++) {
				for (let b = 0; b < width; b++) look[b] = (heard(under[b]) - mean[b]) * (under[b] / (bands[b] + 1e-9));
				score.fill(Number.NEGATIVE_INFINITY);
				for (let p = 0, at = 0; p < pauses.length; p++) {
					let sum = 0;
					for (let b = 0; b < width; b++) sum += look[b] * table[at++];
					if (sum <= score[ALIKE - 1]) continue;
					let a = ALIKE - 1;
					for (; a > 0 && score[a - 1] < sum; a--) { score[a] = score[a - 1]; best[a] = best[a - 1]; }
					score[a] = sum;
					best[a] = p;
				}
				if (round === ROUNDS - 1) break;
				under = Float32Array.from(bands, (value, b) => {
					for (let a = 0; a < ALIKE; a++) sorted[a] = pauses[best[a]].bands[b];
					return Math.min(value, middleLevel(sorted));
				});
			}
			return Float32Array.from(level, (value, k) => {
				for (let a = 0; a < ALIKE; a++) sorted[a] = pauses[best[a]].level[k];
				return Math.min(value, middleLevel(sorted));
			});
		});
	};

	/** Gives null now and then between the parts, so that a caller can let other work go on. */
	function* voice(): Generator<Float32Array | null> {
		let tail = new Float64Array(size * channels), given = 0;
		next = 0;
		if (channels === 2) for (const _ of findMiddle()) yield null;
		for (let first = 0; first < count; first += BLOCK) {
			const block = Array.from({ length: Math.min(BLOCK, count - first) }, (_, n) => moment(first + n));
			yield null;
			const getting = pausesNear(first + BLOCK / 2);
			let pauses = getting.next();
			for (; !pauses.done; pauses = getting.next()) yield null;
			const under = backgrounds(block, pauses.value);
			yield null;
			const out = new Float64Array((block.length * hop + size) * channels);
			out.set(tail);
			for (const [n, { re, im, level, middle }] of block.entries()) {
				if (middle) sides(re, im);
				for (let k = 0; k < bins; k++) {
					const j = (size - k) % size, part = level[k] > 1e-9 ? 1 - under[n][k] / level[k] : 0;
					if (middle) {
						const keep = part * middle[k] / 2;
						re[k] = (a[k] + c[k]) * keep;
						im[k] = (b[k] + d[k]) * keep;
						re[j] = re[k];
						im[j] = k === j ? 0 : -im[k];
					} else {
						re[k] *= part;
						im[k] *= part;
						if (j !== k) { re[j] *= part; im[j] *= part; }
					}
				}
				fft(im, re);
				for (let i = 0, at = n * hop * channels; i < size; i++) {
					const gain = hann[i] / (size * 1.5);
					out[at++] += re[i] * gain;
					if (channels === 2) out[at++] += (middle ? re[i] : im[i]) * gain;
				}
			}
			tail = out.slice(block.length * hop * channels);
			// The first three moments begin before the sound does.
			const skip = first === 0 ? 3 * hop : 0, samples = Math.min(block.length * hop - skip, length - given);
			if (samples <= 0) return;
			given += samples;
			yield Float32Array.from(out.subarray(skip * channels, (skip + samples) * channels));
		}
	}
	return { voice, centred: () => centred };
}
