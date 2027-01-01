// Steady noise under a voice: hiss, a hum, a fan. `Listener` hears how loud it is where nobody speaks, once for a part of
// a recording, and writes that down as a short text, which the project keeps. `Quieter` is the effect: it takes each tone
// down that is no louder than the noise there.
//
// The gain of a tone follows Ephraim and Malah, "Speech enhancement using a minimum mean-square error short-time spectral
// amplitude estimator", 1984: how far it stands out is carried over from one look to the next, so that what is left of the
// noise does not chirp.

import { Fourier } from "./spectrum.js";
import { factor } from "./tools.js";

/** So many samples are looked at together, and so many later again. */
const SIZE = 2048;
const HOP = SIZE / 4;
/** What goes in comes out so many samples later. */
export const LATE = SIZE;

/** The window, before and after: those that overlap add up to two. */
const WINDOW = Float64Array.from({ length: SIZE }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / SIZE));

/** The power of tone `k`, the mean of both sides, when the left one went in as `re` and the right one as `im`. */
function powerOf({ re, im }, k) {
	const other = (SIZE - k) % SIZE;
	return (re[k] * re[k] + im[k] * im[k] + re[other] * re[other] + im[other] * im[other]) / 4;
}

/** The noise is known in bands: narrow ones up to here, for a hum, then so many to an octave. */
const NARROW = 25;
const WIDE_FROM = 1000;
const PER_OCTAVE = 6;
const TOP = 20000;
const EDGES = [0];
while (EDGES.at(-1) < WIDE_FROM) EDGES.push(EDGES.at(-1) + NARROW);
while (EDGES.at(-1) < TOP) EDGES.push(EDGES.at(-1) * 2 ** (1 / PER_OCTAVE));
const BANDS = EDGES.length - 1;

/** The band of each tone of a sound of this rate. */
function bandsAt(rate) {
	const out = new Uint8Array(SIZE / 2 + 1);
	let band = 0;
	for (let k = 0; k <= SIZE / 2; k++) {
		while (band < BANDS - 1 && EDGES[band + 1] <= (k * rate) / SIZE) band++;
		out[k] = band;
	}
	return out;
}

/** A noise as the project keeps it: the power of a hertz in each band, in whole decibels. Null when the text is none. */
export function readNoise(text) {
	if (typeof text !== "string" || !/^-?\d+( -?\d+)*$/.test(text)) return null;
	const levels = text.split(" ").map(Number);
	return levels.length === BANDS ? levels : null;
}

/** A level is made of so many looks beside each other, about a quarter of a second. */
const LOOKS = 6;
/** What is below this, in hertz, says nothing of whether somebody speaks. */
const SPEAKS = 250;
/** So many samples of nothing at all after each other were muted, or taken out by another program: no pause of the room. */
const MUTED = 128;
/** Nobody hears a noise below this, in decibels. */
const UNHEARD = -84;
/** A pause is this far below the loud parts, in decibels, and as quiet as the quietest to this much. */
const PAUSE = 12;
const ALIKE = 3;
/** So many levels of a pause are enough, and so few are none. */
const MOST = 12;
const LEAST = 2;
/** A noise is so many decibels under the loud parts at least. */
const UNDER = 8;
/** Without a pause: the share of the time in which a band is no louder than its noise. */
const SELDOM = 0.1;

/** Takes the sound piece by piece, as `add(left, right)`. */
export class Listener {
	#rate;
	#band;
	#fourier = new Fourier(SIZE);
	#count = 0;
	/** Samples of nothing up to now, and whether that were too many in this look. */
	#still = 0;
	#isMuted = false;
	#row = new Float64Array(BANDS);
	#looks = 0;
	#rows = [];
	#tones = new Float64Array(BANDS);

	constructor(rate) {
		this.#rate = rate;
		this.#band = bandsAt(rate);
		for (let k = 1; k < SIZE / 2; k++) this.#tones[this.#band[k]]++;
	}

	add(left, right = left) {
		const { re, im, order } = this.#fourier;
		for (let i = 0; i < left.length; i++) {
			const at = order[this.#count];
			const open = WINDOW[this.#count] ** 2;
			re[at] = Number.isFinite(left[i]) ? left[i] * open : 0;
			im[at] = Number.isFinite(right[i]) ? right[i] * open : 0;
			this.#still = re[at] || im[at] ? 0 : this.#still + 1;
			if (this.#still >= MUTED) this.#isMuted = true;
			if (++this.#count === SIZE) this.#look();
		}
	}

	#look() {
		this.#count = 0;
		const isMuted = this.#isMuted;
		this.#isMuted = false;
		if (isMuted) return;
		this.#fourier.turn();
		for (let k = 1; k < SIZE / 2; k++) this.#row[this.#band[k]] += powerOf(this.#fourier, k);
		if (++this.#looks < LOOKS) return;
		// The window, used twice, lets 3/8 of the power through.
		const share = 1 / (LOOKS * SIZE * 0.375 * this.#rate);
		this.#rows.push(this.#row.map((sum, band) => (this.#tones[band] ? (sum * share) / this.#tones[band] : 0)));
		this.#row.fill(0);
		this.#looks = 0;
	}

	/** The power of a row in decibels, `from` a pitch on. */
	#level(row, from) {
		let sum = 0;
		for (let band = 0; band < BANDS; band++) if (EDGES[band] >= from) sum += row[band] * (Math.min(EDGES[band + 1], this.#rate / 2) - Math.min(EDGES[band], this.#rate / 2));
		return 10 * Math.log10(2 * sum + 1e-20);
	}

	/** `{ noise, paused }`: the text, and whether it is that of a pause. Null when there is none that somebody hears under the rest. */
	result() {
		const rows = this.#rows.map((row) => ({ row, level: this.#level(row, SPEAKS) }));
		if (!rows.length) return null;
		rows.sort((a, b) => a.level - b.level);
		const quietest = rows[0].level;
		const loud = rows[Math.min(rows.length - 1, Math.floor(0.95 * rows.length))].level;
		const pause = rows.filter(({ level }) => level <= quietest + ALIKE).slice(0, MOST);
		const paused = loud - quietest >= PAUSE && pause.length >= LEAST;
		const noise = new Float64Array(BANDS);
		if (paused) for (const { row } of pause) row.forEach((power, band) => (noise[band] += power / pause.length));
		else for (let band = 0; band < BANDS; band++) noise[band] = Float64Array.from(rows, ({ row }) => row[band]).sort()[Math.floor(SELDOM * rows.length)];
		if (this.#level(noise, 0) < UNHEARD) return null;
		// A tone or a song that goes on all the time is no noise under something: it would be gone as a whole.
		if (loud - this.#level(noise, SPEAKS) < UNDER) return null;
		return { noise: [...noise].map((power) => Math.round(Math.max(-180, 10 * Math.log10(power + 1e-20)))).join(" "), paused };
	}
}

/** The noise counts for so much more: some looks are louder than it is most of the time. */
const MORE = 2;
/** So much of how far a tone stands out comes from the look before. */
const CARRIED = 0.96;

export class Quieter {
	#rate;
	#band;
	#fourier = new Fourier(SIZE);
	#in = [new Float64Array(SIZE), new Float64Array(SIZE)];
	#out = [new Float64Array(SIZE), new Float64Array(SIZE)];
	#tones = [new Float64Array(SIZE), new Float64Array(SIZE)];
	/** How many samples came since the last look, and where the oldest one is. */
	#count = 0;
	#at = 0;
	#noise = new Float64Array(SIZE / 2 + 1);
	#gain = new Float64Array(SIZE / 2 + 1).fill(1);
	#stood = new Float64Array(SIZE / 2 + 1).fill(1);
	#least = 1;

	constructor(rate, values) {
		this.#rate = rate;
		this.#band = bandsAt(rate);
		this.set(values);
	}

	set({ noise, amount, volume }) {
		this.#least = factor(-amount);
		const levels = readNoise(noise);
		// What a clip's own volume does to the sound it did to its noise.
		const whole = MORE * SIZE * 0.5 * this.#rate * factor(volume) ** 2;
		for (let k = 0; k <= SIZE / 2; k++) this.#noise[k] = levels ? whole * 10 ** (levels[this.#band[k]] / 10) : 0;
	}

	run(left, right, count) {
		const [inLeft, inRight] = this.#in;
		const [outLeft, outRight] = this.#out;
		for (let i = 0; i < count; i++) {
			const at = this.#at;
			inLeft[at] = left[i];
			inRight[at] = right[i];
			left[i] = outLeft[at];
			right[i] = outRight[at];
			outLeft[at] = outRight[at] = 0;
			this.#at = (at + 1) % SIZE;
			if (++this.#count === HOP) {
				this.#count = 0;
				this.#look();
			}
		}
	}

	#look() {
		const { re, im, order } = this.#fourier;
		const [inLeft, inRight] = this.#in;
		const [outLeft, outRight] = this.#out;
		// Two real sounds are one of complex numbers: both are turned at once, there and back.
		for (let i = 0; i < SIZE; i++) {
			const at = (this.#at + i) % SIZE;
			re[order[i]] = inLeft[at] * WINDOW[i];
			im[order[i]] = inRight[at] * WINDOW[i];
		}
		this.#fourier.turn();
		for (let k = 0; k <= SIZE / 2; k++) {
			const other = (SIZE - k) % SIZE;
			const stands = this.#noise[k] > 0 ? powerOf(this.#fourier, k) / this.#noise[k] : 1e6;
			const before = CARRIED * this.#gain[k] * this.#gain[k] * this.#stood[k] + (1 - CARRIED) * Math.max(0, stands - 1);
			this.#stood[k] = stands;
			const gain = Math.max(this.#least, before / (1 + before));
			this.#gain[k] = gain;
			re[k] *= gain;
			im[k] *= gain;
			if (other !== k) {
				re[other] *= gain;
				im[other] *= gain;
			}
		}
		// The way back is the way there with the two sides changed.
		const tones = this.#tones;
		tones[0].set(re);
		tones[1].set(im);
		for (let i = 0; i < SIZE; i++) {
			re[order[i]] = tones[1][i];
			im[order[i]] = tones[0][i];
		}
		this.#fourier.turn();
		const share = 1 / (2 * SIZE);
		for (let i = 0; i < SIZE; i++) {
			const at = (this.#at + i) % SIZE;
			outLeft[at] += im[i] * WINDOW[i] * share;
			outRight[at] += re[i] * WINDOW[i] * share;
		}
	}
}
