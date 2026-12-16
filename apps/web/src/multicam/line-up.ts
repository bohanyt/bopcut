// Where recordings of the same moment line up, from the prints of their sound (sound-print.ts).
import { makeFft } from "./fft";
import { PRINT_RATE, type SoundPrint } from "./sound-print";

/** The first look is at a print this many times as coarse: forty milliseconds a step. */
const COARSE = 4;
/** Two recordings have to have at least this many seconds in common. */
const LEAST_OVERLAP = 4;
/** The places looked at closely: each this long at most, and this many of them at most. */
const PLACE_SECONDS = 20;
const MOST_PLACES = 40;
/** How far around the first guess each place is looked for: more than two clocks drift apart in two hours. */
const AROUND = 1;
/** Places this many seconds from the common line or less agree with it. */
const AGREES = 0.02;
/** A place counts when its sound is that much alike there (1: the same), and clearly more than next to it. */
const ALIKE = 0.12;
/** The changes in a place are this strong at least, squared, or there is nothing to hear in it. */
const LEAST_ENERGY = 40;

export type LineUp = {
	/** Where the start of the second recording is, in seconds from the start of the first. */
	offset: number;
	/** Seconds the second gets ahead of the first over the part they have in common (its clock is slower). */
	drift: number;
	/** Seconds they have in common. */
	overlap: number;
	/** 0 to 1: how many of the places looked at agree on it. */
	agreement: number;
	/** How many places agree on it. */
	places: number;
	/** 0 to 1: how much alike they sound where they agree. */
	alike: number;
};

const coarse = (band: Int8Array): Float32Array => {
	const out = new Float32Array(Math.ceil(band.length / COARSE));
	for (let at = 0; at < band.length; at++) out[Math.floor(at / COARSE)] += band[at] / (127 * COARSE);
	return out;
};

/** How much alike two sets of bands are at every shift: at `shift` (negative ones from the end on) the sum over all i of one[i + shift] times other[i]. */
function likeness(size: number, bands: number, fill: (band: number, one: Float64Array, other: Float64Array) => void): Float64Array {
	const fft = makeFft(size);
	const [sumRe, sumIm] = [new Float64Array(size), new Float64Array(size)];
	const [re, im] = [new Float64Array(size), new Float64Array(size)];
	for (let band = 0; band < bands; band++) {
		// Both in one transform: the one is its real part, the other its imaginary one.
		re.fill(0);
		im.fill(0);
		fill(band, re, im);
		fft(re, im);
		for (let k = 0; k < size; k++) {
			const mirror = (size - k) & (size - 1);
			const [aRe, aIm] = [(re[k] + re[mirror]) / 2, (im[k] - im[mirror]) / 2];
			const [bRe, bIm] = [(im[k] + im[mirror]) / 2, (re[mirror] - re[k]) / 2];
			sumRe[k] += aRe * bRe + aIm * bIm;
			sumIm[k] += aIm * bRe - aRe * bIm;
		}
	}
	fft(sumIm, sumRe);
	for (let k = 0; k < size; k++) sumRe[k] /= size;
	return sumRe;
}

const powerOfTwo = (least: number): number => 2 ** Math.ceil(Math.log2(least));

/** The offset (in frames) at which the whole of both are most alike for how much they overlap there; null when they cannot overlap enough. */
function firstGuess(one: SoundPrint, other: SoundPrint): number | null {
	const [m, n] = [Math.ceil(one.frames / COARSE), Math.ceil(other.frames / COARSE)];
	const least = (LEAST_OVERLAP * PRINT_RATE) / COARSE;
	if (Math.min(m, n) < least) return null;
	const size = powerOfTwo(m + n);
	const scores = likeness(size, one.bands.length, (band, mine, theirs) => {
		mine.set(coarse(one.bands[band]));
		theirs.set(coarse(other.bands[band]));
	});
	let [best, at] = [0, null as number | null];
	for (let offset = -(n - least); offset <= m - least; offset++) {
		const overlap = Math.min(m, offset + n) - Math.max(0, offset);
		const score = scores[(offset + size) % size] / Math.sqrt(overlap);
		if (score > best) [best, at] = [score, offset];
	}
	return at === null ? null : at * COARSE;
}

type Place = { at: number; offset: number; alike: number };

/** The offset (in frames, and parts of one) at which the `length` frames of `one` from `from` on are most alike; null if nothing is heard there, "unlike" when nothing matches. */
function lookClosely(one: SoundPrint, other: SoundPrint, from: number, length: number, guess: number): Place | "unlike" | null {
	const around = Math.round(AROUND * PRINT_RATE);
	const reach = length + 2 * around;
	const start = from - guess - around;
	let ownEnergy = 0;
	/** The energy of the other's frames up to each one. */
	const energyTo = new Float64Array(reach + 1);
	const size = powerOfTwo(reach);
	const sums = likeness(size, one.bands.length, (band, mine, theirs) => {
		mine.set(one.bands[band].subarray(from, from + length));
		theirs.set(other.bands[band].subarray(Math.max(0, start), Math.max(0, start + reach)), Math.max(0, -start));
		for (let i = 0; i < length; i++) ownEnergy += mine[i] * mine[i];
		for (let i = 0; i < reach; i++) energyTo[i + 1] += theirs[i] * theirs[i];
	});
	for (let i = 0; i < reach; i++) energyTo[i + 1] += energyTo[i];
	const energyAt = (shift: number) => energyTo[2 * around - shift + length] - energyTo[2 * around - shift];
	if (Math.min(ownEnergy, energyAt(around)) < LEAST_ENERGY * length * one.bands.length) return null;
	const scores = Float64Array.from({ length: 2 * around + 1 }, (_, shift) =>
		sums[(shift - 2 * around + size) % size] / Math.sqrt(ownEnergy * Math.max(1, energyAt(shift))));
	let best = 0;
	for (let shift = 1; shift < scores.length; shift++) if (scores[shift] > scores[best]) best = shift;
	const usual = Math.sqrt(scores.reduce((sum, score) => sum + score * score, 0) / scores.length);
	if (best === 0 || best === scores.length - 1 || scores[best] < ALIKE || scores[best] < 3 * usual) return "unlike";
	const [before, top, after] = [scores[best - 1], scores[best], scores[best + 1]];
	const bend = before - 2 * top + after;
	const part = bend < 0 ? (before - after) / (2 * bend) : 0;
	return { at: from + length / 2, offset: guess + best - around + part, alike: top };
}

const median = (values: number[]): number => {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The line most places are on (Theil and Sen): places that are wrong altogether do not bend it. */
function commonLine(places: readonly Place[]): (at: number) => number {
	const slopes: number[] = [];
	for (const [index, a] of places.entries()) for (const b of places.slice(index + 1)) if (b.at !== a.at) slopes.push((b.offset - a.offset) / (b.at - a.at));
	const slope = slopes.length >= 3 ? median(slopes) : 0;
	const start = median(places.map(({ at, offset }) => offset - slope * at));
	return (at) => start + slope * at;
}

/** Where `other` lines up with `one`, or null when they have nothing in common that can be heard. `isSure` judges it. */
export function lineUp(one: SoundPrint, other: SoundPrint): LineUp | null {
	const guess = firstGuess(one, other);
	if (guess === null) return null;
	const [from, to] = [Math.max(0, guess), Math.min(one.frames, guess + other.frames)];
	const length = Math.round(Math.min(PLACE_SECONDS * PRINT_RATE, Math.max(LEAST_OVERLAP * PRINT_RATE, (to - from) / 4)));
	const count = Math.max(1, Math.min(MOST_PLACES, Math.floor((to - from) / (length / 2)) - 1));
	const looked = Array.from({ length: count }, (_, index) =>
		lookClosely(one, other, Math.round(from + (count > 1 ? (index * (to - from - length)) / (count - 1) : 0)), Math.min(length, to - from), guess)).filter((place) => place !== null);
	const places = looked.filter((place) => place !== "unlike");
	if (places.length === 0) return null;
	const line = commonLine(places);
	const agreeing = places.filter(({ at, offset }) => Math.abs(offset - line(at)) <= AGREES * PRINT_RATE);
	if (agreeing.length === 0) return null;
	return {
		offset: line((from + to) / 2) / PRINT_RATE,
		drift: (line(to) - line(from)) / PRINT_RATE,
		overlap: (to - from) / PRINT_RATE,
		agreement: agreeing.length / looked.length,
		places: agreeing.length,
		alike: median(agreeing.map(({ alike }) => alike)),
	};
}

/** Whether a line-up can be relied on: most of the places agree, or all of the few there are in a short overlap, where they also sound much alike. */
export function isSure({ agreement, places, alike }: LineUp): boolean {
	return places >= 4 ? agreement >= 0.5 : agreement === 1 && alike >= 0.55;
}

export type Lined = {
	/** Recordings with the same number line up with each other. */
	group: number;
	/** Where the recording starts, in seconds from the start of its group's first one; negative when it started earlier. */
	at: number;
	/** How it lined up with one of the group; none for its first one. */
	found?: LineUp;
};

/**
 * Which recordings line up with each other, and how. One that shares nothing with the first is lined up with
 * another that does: three parts of a long talk each overlap only the next.
 */
export function lineUpAll(prints: readonly SoundPrint[]): Lined[] {
	const lined: (Lined | undefined)[] = prints.map(() => undefined);
	for (let first = 0, group = 0; first < prints.length; first++) {
		if (lined[first]) continue;
		lined[first] = { group, at: 0 };
		const placed = [{ index: first, at: 0 }];
		for (const { index: one, at } of placed) {
			// Those before `first` are in groups it does not line up with.
			for (let other = first + 1; other < prints.length; other++) {
				if (lined[other]) continue;
				const found = lineUp(prints[one], prints[other]);
				if (!found || !isSure(found)) continue;
				lined[other] = { group, at: at + found.offset, found };
				placed.push({ index: other, at: at + found.offset });
			}
		}
		group++;
	}
	return lined as Lined[];
}
