// Where two recordings of one moment belong beside each other, from what they heard. Microphones, rooms and levels
// differ; when something begins to sound doesn't. So a recording becomes a print: a hundred times a second, how much
// louder each of eight bands just got. Prints are laid over each other at every place, and the best one counts when it
// stands out and most of what they share agrees on it.

import { each } from "./measure.js";
import { Spectrum } from "./spectrum.js";

/** Prints a second, and the edges of the bands in hertz: speech, clapping, doors, music. */
const RATE = 100;
const EDGES = [180, 320, 480, 700, 1000, 1400, 1950, 2700, 3700];
const BANDS = EDGES.length - 1;
/** Samples a second that are enough for the highest band. */
const LOW = 8000;
/** Of a rough look over all places, one print stands for so many. */
const ROUGH = 4;
/** Recordings are heard for four hours at most. */
const MOST = 4 * 3600;
/** Seconds they have to share, at least. */
const SHARED = 3;
/** How far the best place stands out over chance, over the second best, and how much of the sound has to agree. */
const STANDS_OUT = 7;
const OVER_SECOND = 1.25;
const AGREES = 0.45;

// ---- prints

/** The print of a recording, from its pieces (measure.js): `{ bands, length, seconds, loud }`. */
export async function printOf(pieces, { rate = 48000 } = {}) {
	let made = null;
	for await (const { left, right, rate: its } of each(pieces, rate)) {
		made ??= new Print(its);
		made.add(left, right);
		if (made.seconds >= MOST) break;
	}
	return (made ?? new Print(LOW)).done();
}

class Print {
	constructor(rate) {
		this.every = Math.max(1, Math.floor(rate / LOW));
		this.rate = rate / this.every;
		// About 30 ms of sound for each print.
		this.size = 2 ** Math.round(Math.log2(this.rate * 0.032));
		this.spectrum = new Spectrum(this.size);
		this.edges = EDGES.map((hz) => Math.round((hz * this.size) / this.rate));
		this.kept = new Float32Array(1 << 15);
		this.count = 0;
		this.gone = 0;
		this.sum = 0;
		this.of = 0;
		this.next = 0;
		this.levels = Array.from({ length: BANDS }, () => []);
	}

	get seconds() {
		return (this.gone + this.count) / this.rate;
	}

	add(left, right) {
		for (let i = 0; i < left.length; i++) {
			this.sum += left[i] + right[i];
			if (++this.of < this.every) continue;
			this.kept[this.count++] = this.sum / (2 * this.every);
			this.sum = this.of = 0;
			if (this.count === this.kept.length) this.look();
		}
	}

	/** Every print whose samples are all here; then what is not needed again goes. */
	look() {
		for (;;) {
			const at = Math.round((this.next * this.rate) / RATE) - this.gone;
			if (at + this.size > this.count) {
				const from = Math.min(at, this.count);
				this.kept.copyWithin(0, from, this.count);
				this.count -= from;
				this.gone += from;
				return;
			}
			const tones = this.spectrum.strengths(this.kept, at);
			for (let band = 0; band < BANDS; band++) {
				let sum = 0;
				for (let k = this.edges[band]; k < Math.max(this.edges[band] + 1, this.edges[band + 1]); k++) sum += tones[k];
				this.levels[band].push(sum);
			}
			this.next++;
		}
	}

	done() {
		this.look();
		const length = this.levels[0].length;
		let loud = 0;
		const bands = this.levels.map((levels) => {
			const mean = levels.reduce((a, b) => a + b, 0) / Math.max(1, length);
			loud += mean;
			// What is far under the usual level of the band is noise, and its flicker means nothing.
			const floor = mean * 0.02 + 1e-9;
			const heights = Float32Array.from(levels, (x) => Math.log(x + floor));
			const out = new Float32Array(length);
			// How much louder than two and three prints ago, no more than 12 dB of it.
			for (let i = 3; i < length; i++) out[i] = Math.min(2.8, Math.max(0, heights[i] - (heights[i - 2] + heights[i - 3]) / 2));
			return level(out);
		});
		return { bands, length, seconds: length / RATE, loud: loud / BANDS };
	}
}

/** Takes off what a stretch of four seconds has on average, so that a busy one doesn't fit everywhere. */
function level(data) {
	const reach = 2 * RATE;
	const out = new Float32Array(data.length);
	let sum = 0;
	let count = 0;
	for (let i = -reach; i < data.length; i++) {
		if (i + reach < data.length) [sum, count] = [sum + data[i + reach], count + 1];
		if (i - reach - 1 >= 0) [sum, count] = [sum - data[i - reach - 1], count - 1];
		if (i >= 0) out[i] = data[i] - sum / count;
	}
	return out;
}

const isSilent = (print) => print.length < SHARED * RATE || print.loud < 1e-7;

// ---- every place at once

/** Turns `re` and `im` into tones in place, or back with `sign` 1. Their length is a power of two. */
function turn(re, im, sign) {
	const size = re.length;
	for (let i = 1, j = 0; i < size; i++) {
		let bit = size >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) [re[i], re[j], im[i], im[j]] = [re[j], re[i], im[j], im[i]];
	}
	for (let half = 1; half < size; half *= 2) {
		const [stepRe, stepIm] = [Math.cos(Math.PI / half), sign * Math.sin(Math.PI / half)];
		let [wRe, wIm] = [1, 0];
		// One angle after the other: the memory is read in long strides, but no angle is worked out twice.
		for (let k = 0; k < half; k++) {
			for (let low = k; low < size; low += 2 * half) {
				const high = low + half;
				const x = re[high] * wRe - im[high] * wIm;
				const y = re[high] * wIm + im[high] * wRe;
				re[high] = re[low] - x;
				im[high] = im[low] - y;
				re[low] += x;
				im[low] += y;
			}
			[wRe, wIm] = [wRe * stepRe - wIm * stepIm, wRe * stepIm + wIm * stepRe];
		}
	}
}

const rough = (data) => {
	const out = new Float32Array(Math.floor(data.length / ROUGH));
	for (let i = 0; i < out.length; i++) for (let k = 0; k < ROUGH; k++) out[i] += data[i * ROUGH + k];
	return out;
};

/** The sum of squares up to each place. */
const energies = (bands) => {
	const out = new Float64Array(bands[0].length + 1);
	for (let i = 0; i < bands[0].length; i++) {
		out[i + 1] = out[i];
		for (const band of bands) out[i + 1] += band[i] * band[i];
	}
	return out;
};

/**
 * How well `b` fits at each place over `a`, against chance: `{ first, fits }`, where `fits[i]` is for `b` beginning
 * `first + i` rough steps after `a`.
 */
function everyPlace(a, b) {
	const [one, two] = [a.bands.map(rough), b.bands.map(rough)];
	const [long, short] = [one[0].length, two[0].length];
	const size = 2 ** Math.ceil(Math.log2(long + short));
	const [sumRe, sumIm] = [new Float64Array(size), new Float64Array(size)];
	for (let band = 0; band < BANDS; band++) {
		// Two real signals in one turn: one of them as the imaginary part.
		const [re, im] = [new Float64Array(size), new Float64Array(size)];
		re.set(one[band]);
		im.set(two[band]);
		turn(re, im, -1);
		for (let k = 0; k < size; k++) {
			const m = (size - k) % size;
			const [aRe, aIm] = [(re[k] + re[m]) / 2, (im[k] - im[m]) / 2];
			const [bRe, bIm] = [(im[k] + im[m]) / 2, (re[m] - re[k]) / 2];
			sumRe[k] += aRe * bRe + aIm * bIm;
			sumIm[k] += aIm * bRe - aRe * bIm;
		}
	}
	turn(sumRe, sumIm, 1);
	const [allA, allB] = [energies(one), energies(two)];
	const least = Math.round((SHARED * RATE) / ROUGH);
	const first = least - short;
	const fits = new Float64Array(Math.max(0, long - least - first + 1));
	for (let i = 0; i < fits.length; i++) {
		const at = first + i;
		const [from, to] = [Math.max(0, at), Math.min(long, at + short)];
		const both = (allA[to] - allA[from]) * (allB[to - at] - allB[from - at]);
		// The likeness of the two, times what a longer stretch makes it worth.
		fits[i] = both > 0 ? (sumRe[(at + size) % size] / size / Math.sqrt(both)) * Math.sqrt(to - from) : 0;
	}
	return { first, fits };
}

/** The best places: `[{ at, stands }]` in prints, the best first, at least half a second from each other. */
function bestPlaces(a, b, count) {
	const { first, fits } = everyPlace(a, b);
	if (!fits.length) return [];
	// How far a place usually is from fitting, without the few that do.
	const usual = Float64Array.from(fits, Math.abs).sort()[Math.floor(fits.length * 0.68)] || 1;
	const apart = Math.round((0.5 * RATE) / ROUGH);
	const out = [];
	const taken = new Uint8Array(fits.length);
	while (out.length < count) {
		let best = -1;
		for (let i = 0; i < fits.length; i++) if (!taken[i] && (best < 0 || fits[i] > fits[best])) best = i;
		if (best < 0 || fits[best] <= 0) break;
		out.push({ at: (first + best) * ROUGH, stands: fits[best] / usual });
		taken.fill(1, Math.max(0, best - apart), best + apart + 1);
	}
	return out;
}

// ---- the exact place

/** For stretches of what both share: where each says the other one belongs, in prints. */
function stretches(a, b, at) {
	const [from, to] = [Math.max(0, at), Math.min(a.length, at + b.length)];
	const length = Math.round(Math.min(10 * RATE, Math.max(1.5 * RATE, (to - from) / 5)));
	const reach = Math.round(0.4 * RATE);
	// Of hours sixty of them are enough to tell.
	const step = Math.max(length, Math.floor((to - from - length) / 60));
	const out = [];
	for (let begin = from; begin + length <= to; begin += step) {
		const sums = new Float64Array(2 * reach + 1);
		let [ownA, ownB] = [0, 0];
		for (let band = 0; band < BANDS; band++) {
			const [one, two] = [a.bands[band], b.bands[band]];
			for (let i = begin; i < begin + length; i++) {
				const x = one[i];
				ownA += x * x;
				const y = two[i - at] ?? 0;
				ownB += y * y;
				if (x === 0) continue;
				for (let k = -reach; k <= reach; k++) sums[k + reach] += x * (two[i - at - k] ?? 0);
			}
		}
		let best = 0;
		for (let k = 1; k < sums.length; k++) if (sums[k] > sums[best]) best = k;
		const like = ownA > 0 && ownB > 0 ? sums[best] / Math.sqrt(ownA * ownB) : 0;
		// Between two prints: the top of the bow through the best one and those beside it.
		const [before, top, after] = [sums[best - 1] ?? 0, sums[best], sums[best + 1] ?? 0];
		const bend = before - 2 * top + after;
		const between = bend < 0 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * bend))) : 0;
		out.push({ middle: begin + length / 2, at: at + best - reach + between, weight: Math.max(0, like) * Math.sqrt(ownA * ownB) });
	}
	return { all: out, from, to };
}

const middleOf = (pairs) => {
	const sorted = pairs.filter(([, weight]) => weight > 0).sort(([a], [b]) => a - b);
	const half = sorted.reduce((sum, [, weight]) => sum + weight, 0) / 2;
	let sum = 0;
	for (const [value, weight] of sorted) if ((sum += weight) >= half) return value;
	return 0;
};

/** The line through what most stretches say, and how much of the sound is near it. */
function agreed({ all, from, to }) {
	if (!all.length) return { at: 0, drift: 0, agreement: 0 };
	const middle = (from + to) / 2;
	// Two clocks are at most 0.02% apart: less than a stretch can tell until there are minutes of them.
	const slopes = [];
	if (to - from > 120 * RATE) {
		for (let i = 0; i < all.length; i++)
			for (let k = i + Math.ceil(all.length / 4); k < all.length; k++) slopes.push([(all[k].at - all[i].at) / (all[k].middle - all[i].middle), Math.min(all[i].weight, all[k].weight)]);
	}
	const slope = Math.max(-2e-4, Math.min(2e-4, middleOf(slopes)));
	let at = middleOf(all.map((one) => [one.at - slope * (one.middle - middle), one.weight]));
	const isNear = (one) => Math.abs(one.at - at - slope * (one.middle - middle)) <= 2.5;
	const near = all.filter(isNear);
	const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
	const weight = sum(near, (one) => one.weight);
	if (weight > 0) at = sum(near, (one) => one.weight * (one.at - slope * (one.middle - middle))) / weight;
	return { at, drift: slope * (to - from), agreement: weight / (sum(all, (one) => one.weight) || 1) };
}

/**
 * Where the recording `b` began, in seconds after `a`: `{ at, sure, agreement, overlap, drift, stands }`, or null when
 * one of them is silent or they can't share three seconds. `agreement` is how much of what they share agrees, 0 to 1,
 * and `drift` how many seconds the clocks run apart over it; `at` is right in the middle of it.
 */
export function lineUp(a, b) {
	if (isSilent(a) || isSilent(b)) return null;
	const places = bestPlaces(a, b, 4);
	if (!places.length) return null;
	// A place that only looks good from afar falls behind when it is looked at closely.
	const seen = places.map((place) => {
		const shared = stretches(a, b, place.at);
		return { ...place, ...agreed(shared), overlap: (shared.to - shared.from) / RATE };
	});
	const value = (one) => one.stands * (0.3 + one.agreement);
	const [best, second] = [...seen].sort((one, two) => value(two) - value(one));
	const sure = best.stands >= STANDS_OUT && best.agreement >= AGREES && (!second || best.stands >= OVER_SECOND * second.stands);
	return { at: best.at / RATE, sure, agreement: best.agreement, overlap: best.overlap, drift: best.drift / RATE, stands: best.stands };
}

/**
 * The places of several recordings, `{ id: print }`, as `sound.line_up` takes them. All are heard against the longest
 * one; what shares nothing with it, against those that have a place already.
 */
export function placesOf(prints) {
	const out = {};
	const ids = Object.keys(prints).filter((id) => {
		if (!isSilent(prints[id])) return true;
		out[id] = { why: "no-sound" };
		return false;
	});
	ids.sort((one, two) => prints[two].length - prints[one].length);
	if (!ids.length) return out;
	const placed = [ids[0]];
	out[ids[0]] = { at: 0, sure: true, agreement: 1, drift: 0 };
	let open = ids.slice(1);
	// Each new one may be what another one has to be compared with.
	for (let next = 0; next < placed.length && open.length; next++) {
		const base = placed[next];
		open = open.filter((id) => {
			const found = lineUp(prints[base], prints[id]);
			if (!found?.sure) return true;
			out[id] = { at: out[base].at + found.at, sure: true, agreement: found.agreement, drift: found.drift };
			placed.push(id);
			return false;
		});
	}
	for (const id of open) out[id] = { why: "weak" };
	return out;
}
