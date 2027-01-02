// Reverb: eight delays that feed each other through a matrix that keeps all of the power (Jot, Chaigne: "Digital
// delay networks for designing artificial reverberators", 1991). A filter in each delay takes off as much as the
// decay asks for in the time the delay lasts, and more of the highs. All-pass filters before them make many close
// reflections out of one. A room and a hall have a few single reflections first.

import { ease, factor, Filters, Glide, Past, shape } from "./tools.js";

const LINES = 8;
/** Where the highs are measured: this many hertz fall by 60 dB in `highs` of the decay. */
const HIGH = 6000;

/**
 * Times in milliseconds, for a size of 50. Below `lowest` hertz nothing rings: a deep voice would hum on in its pauses.
 * `level` is in decibels for a decay of a second, and `longer` is added with each doubling of that.
 */
const PLACES = {
	room: {
		lines: [13, 38],
		first: [[3.1, 7.7, 12.9, 18.3, 23.9], [4.3, 8.9, 11.7, 17.1, 26.3]],
		loud: 0.5,
		spread: [[1.7, 3.1, 4.9, 7.3], [1.9, 2.9, 5.3, 6.7]],
		back: 0.6,
		highs: 0.5,
		lowest: 110,
		level: -2.4,
		longer: 0.3,
		sizes: [0.5, 1.5],
	},
	hall: {
		lines: [34, 88],
		first: [[17, 27, 37, 47, 61], [19, 23, 41, 53, 59]],
		loud: 0.35,
		spread: [[4.7, 7.9, 11.3, 15.1], [5.3, 7.1, 12.1, 14.3]],
		back: 0.62,
		highs: 0.45,
		lowest: 70,
		level: -5,
		longer: 1.9,
		sizes: [0.5, 1.5],
	},
	plate: {
		lines: [7, 27],
		first: [[], []],
		loud: 0,
		spread: [[1.1, 2.3, 3.7, 6.1], [1.3, 2.1, 4.1, 5.9]],
		back: 0.7,
		highs: 0.7,
		lowest: 140,
		level: -1,
		longer: 0.5,
		sizes: [0.6, 1.4],
	},
};
const LONGEST = 88 * 1.5;

/** A Schroeder all-pass: it spreads a sound in time and leaves every tone as loud. */
class Spread {
	constructor(rate, back) {
		this.past = new Past(Math.ceil((16 * 1.5 * rate) / 1000));
		this.wait = 1;
		this.next = 1;
		this.back = back;
	}

	/** `share` is how much of the next wait counts already. */
	one(x, share) {
		let held = this.past.at(this.wait - 1);
		if (share > 0) held += (this.past.at(this.next - 1) - held) * share;
		const into = x + this.back * held;
		this.past.write(into);
		return held - this.back * into;
	}
}

/** The next prime from `n` up: delays without a common measure don't ring together. */
function prime(n) {
	for (let p = Math.max(2, Math.round(n)); ; p++) {
		let is = true;
		for (let k = 2; k * k <= p && is; k++) is = p % k !== 0;
		if (is) return p;
	}
}

export class Reverb {
	constructor(rate, values, clock = 0, joins = false) {
		this.rate = rate;
		// One that comes in later hears the sound from nothing, or a click would ring in it.
		this.into = new Glide(rate, 10, [joins ? 0 : 1]);
		if (joins) this.into.to([1]);
		this.lines = Array.from({ length: LINES }, () => new Past(prime((LONGEST * rate) / 1000)));
		this.ins = [new Past(Math.ceil(0.3 * rate)), new Past(Math.ceil(0.3 * rate))];
		this.spreads = [0, 1].map(() => Array.from({ length: 4 }, () => new Spread(rate, 0)));
		this.low = new Float64Array(LINES);
		this.mixed = new Float64Array(LINES);
		this.out = new Float64Array(2);
		this.#place(values);
		this.#arrive();
		this.glide = new Glide(rate, 20, this.#numbers(values));
		// Another place: each delay is read at its old and its new length, one leaving while the other comes in.
		this.moves = 0;
		this.move = 1 / (0.03 * rate);
		this.values = values;
	}

	/** How long each delay is going to be. */
	#place({ kind, size, preDelay }) {
		const place = PLACES[kind];
		const [small, large] = place.sizes;
		const scale = small + ((large - small) * size) / 100;
		const samples = (ms) => Math.max(1, Math.round((ms * scale * this.rate) / 1000));
		const [short, long] = place.lines;
		this.nextWaits = Array.from({ length: LINES }, (_, i) => prime(samples(short * (long / short) ** (i / (LINES - 1)))));
		this.nextBefore = Math.round((preDelay * this.rate) / 1000);
		this.nextFirst = place.first.map((times) => times.map((ms, k) => [this.nextBefore + samples(ms), place.loud * 0.8 ** k * (k % 2 ? -1 : 1)]));
		this.spreads.forEach((row, side) =>
			row.forEach((spread, k) => {
				spread.next = prime(samples(place.spread[side][k]));
			}),
		);
		this.back = place.back;
		this.cut = new Filters([shape("high", place.lowest, this.rate, { q: 0.5 })], this.cut);
		this.placed = `${kind} ${size} ${preDelay}`;
	}

	/** The move is done. */
	#arrive() {
		this.waits = this.nextWaits;
		this.before = this.nextBefore;
		this.first = this.nextFirst;
		for (const row of this.spreads) for (const spread of row) spread.wait = spread.next;
	}

	#isElsewhere({ kind, size, preDelay }) {
		return this.placed !== `${kind} ${size} ${preDelay}`;
	}

	/** Everything that glides: how loud the sound and the reverb are, then the gain and the pole of each delay. */
	#numbers({ kind, decay, tone, mix }) {
		const place = PLACES[kind];
		const highs = tone > 0 ? place.highs + ((0.95 - place.highs) * tone) / 100 : place.highs * (1 + (0.8 * tone) / 100);
		const gains = [];
		const poles = [];
		const c = Math.cos((2 * Math.PI * HIGH) / this.rate);
		for (const wait of this.nextWaits) {
			const lasts = wait / this.rate;
			gains.push(10 ** ((-3 * lasts) / decay));
			// The pole that takes the highs down by `ratio` more than the lows.
			const ratio = 10 ** ((-6 * lasts * (1 / highs - 1)) / decay);
			const [a, b] = [1 - ratio, 1 - ratio * c];
			poles.push(a < 1e-9 ? 0 : (b - Math.sqrt(b * b - a * a)) / a);
		}
		// The power that comes out for noise, over all frequencies: `level` counts from what is as loud as it.
		let power = 0;
		const steps = 32;
		for (let s = 0; s < steps; s++) {
			const w = Math.cos((Math.PI * (s + 0.5)) / steps);
			let stays = 0;
			for (let i = 0; i < LINES; i++) stays += (gains[i] * (1 - poles[i])) ** 2 / (1 + poles[i] ** 2 - 2 * poles[i] * w) / LINES;
			power += ((LINES / 2) * stays) / (1 - stays) / steps;
		}
		for (const [, gain] of this.nextFirst[0]) power += gain * gain;
		const wet = (Math.min(1, mix / 50) * factor(place.level + place.longer * Math.log2(decay))) / Math.sqrt(power);
		return [Math.min(1, (100 - mix) / 50), wet, ...gains, ...poles, place.back];
	}

	set(values) {
		this.values = values;
		// A move that is on its way is finished first.
		if (!this.moves) this.#go();
	}

	#go() {
		if (this.#isElsewhere(this.values)) {
			this.#place(this.values);
			this.moves = this.move;
		}
		this.glide.to(this.#numbers(this.values));
	}

	/** One of the first reflections, on both sides. */
	#early(list, share, out) {
		for (let k = 0; k < list[0].length; k++) {
			out[0] += share * list[0][k][1] * this.ins[0].at(list[0][k][0]);
			out[1] += share * list[1][k][1] * this.ins[1].at(list[1][k][0]);
		}
	}

	run(left, right, count) {
		const { glide, low, mixed, lines, ins, spreads, out } = this;
		const now = glide.now;
		const BACK = 2 + 2 * LINES;
		for (let i = 0; i < count; i++) {
			glide.step();
			this.into.step();
			let share = 0;
			if (this.moves) {
				share = ease(Math.min(1, this.moves));
				this.moves += this.move;
				if (share === 1) {
					this.#arrive();
					this.moves = 0;
					share = 0;
					this.#go();
				}
			}
			ins[0].write(this.cut.one(0, this.into.now[0] * left[i]));
			ins[1].write(this.cut.one(1, this.into.now[0] * right[i]));
			let a = ins[0].at(this.before);
			let b = ins[1].at(this.before);
			if (share > 0) {
				a += (ins[0].at(this.nextBefore) - a) * share;
				b += (ins[1].at(this.nextBefore) - b) * share;
			}
			for (let k = 0; k < 4; k++) {
				spreads[0][k].back = now[BACK];
				spreads[1][k].back = now[BACK];
				a = spreads[0][k].one(a, share);
				b = spreads[1][k].one(b, share);
			}
			out[0] = 0;
			out[1] = 0;
			for (let k = 0; k < LINES; k++) {
				const pole = now[2 + LINES + k];
				let held = lines[k].at(this.waits[k] - 1);
				if (share > 0) held += (lines[k].at(this.nextWaits[k] - 1) - held) * share;
				low[k] = now[2 + k] * (1 - pole) * held + pole * low[k];
				out[k & 1] += k & 2 ? -low[k] : low[k];
				mixed[k] = low[k];
			}
			// A Hadamard matrix, in three rounds of sums and differences.
			for (let wide = 1; wide < LINES; wide *= 2)
				for (let k = 0; k < LINES; k++)
					if (!(k & wide)) {
						const x = mixed[k];
						const y = mixed[k + wide];
						mixed[k] = x + y;
						mixed[k + wide] = x - y;
					}
			for (let k = 0; k < LINES; k++) lines[k].write(mixed[k] / Math.sqrt(LINES) + (k & 1 ? b : a));
			this.#early(this.first, 1 - share, out);
			if (share > 0) this.#early(this.nextFirst, share, out);
			left[i] = now[0] * left[i] + now[1] * out[0];
			right[i] = now[0] * right[i] + now[1] * out[1];
		}
	}
}
