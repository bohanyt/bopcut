// Small parts the effects share. Every effect works on two arrays of samples, in place, `count` at a time.

/** Decibels as a factor. */
export const factor = (db) => Math.pow(10, db / 20);

/** What is left of a distance after one sample, for a way that is 63% done after `ms`. */
export const keep = (ms, rate) => (ms > 0 ? Math.exp(-1000 / (ms * rate)) : 0);

/** A way from 0 to 1 that begins and ends slowly. */
export const ease = (share) => share * share * (3 - 2 * share);

/** Numbers that run to new values, slowly at first and at the end, so that a change makes no click. */
export class Glide {
	constructor(rate, ms, values) {
		this.span = Math.max(1, Math.round((rate * ms) / 1000));
		this.now = Float64Array.from(values);
		this.from = Float64Array.from(values);
		this.goal = Float64Array.from(values);
		this.left = 0;
	}

	to(values) {
		this.from.set(this.now);
		this.goal.set(values);
		this.left = this.span;
	}

	/** One sample further. */
	step() {
		if (this.left === 0) return;
		const { now, from, goal } = this;
		const share = ease(1 - --this.left / this.span);
		for (let i = 0; i < now.length; i++) now[i] = from[i] + (goal[i] - from[i]) * share;
		if (this.left === 0) now.set(goal);
	}
}

/**
 * The five numbers of a filter of second order, after Robert Bristow-Johnson's "Cookbook formulae for audio EQ
 * biquad filter coefficients": `kind` is low (passes the lows), high, bell, lowShelf or highShelf. The shelves
 * have the steepest slope that has no bump. `q` is for the others.
 */
export function shape(kind, hz, rate, { db = 0, q = Math.SQRT1_2 } = {}) {
	const turn = 2 * Math.PI * Math.min(hz / rate, 0.49);
	const c = Math.cos(turn);
	const s = Math.sin(turn);
	const a = Math.pow(10, db / 40);
	const w = kind.endsWith("Shelf") ? s * Math.SQRT1_2 : s / (2 * q);
	let top;
	let under;
	if (kind === "low") {
		top = [(1 - c) / 2, 1 - c, (1 - c) / 2];
		under = [1 + w, -2 * c, 1 - w];
	} else if (kind === "high") {
		top = [(1 + c) / 2, -1 - c, (1 + c) / 2];
		under = [1 + w, -2 * c, 1 - w];
	} else if (kind === "bell") {
		top = [1 + w * a, -2 * c, 1 - w * a];
		under = [1 + w / a, -2 * c, 1 - w / a];
	} else {
		// A high shelf is a low shelf seen in a mirror: the cosine turns its sign, and so do the middle numbers.
		const m = kind === "lowShelf" ? 1 : -1;
		const [up, down, bend] = [a + 1, a - 1, 2 * Math.sqrt(a) * w];
		top = [a * (up - m * down * c + bend), 2 * m * a * (down - m * up * c), a * (up - m * down * c - bend)];
		under = [up + m * down * c + bend, -2 * m * (down + m * up * c), up + m * down * c - bend];
	}
	return [top[0], top[1], top[2], under[1], under[2]].map((x) => x / under[0]);
}

/** Resonances of filters in a row that make a Butterworth filter: flat, 3 dB down at its frequency. */
export function row(slope) {
	const order = slope / 6;
	return Array.from({ length: order / 2 }, (_, i) => 1 / (2 * Math.sin(((2 * i + 1) * Math.PI) / (2 * order))));
}

/** Filters in a row, for two channels. */
export class Filters {
	/** Each of `shapes` is what `shape` answers. `from` hands on what other filters hold. */
	constructor(shapes, from = null) {
		this.shapes = shapes;
		this.held = shapes.map((_, i) => Float64Array.from(from?.held[i] ?? [0, 0, 0, 0]));
	}

	run(left, right, count) {
		for (let k = 0; k < this.shapes.length; k++) {
			const [b0, b1, b2, a1, a2] = this.shapes[k];
			const held = this.held[k];
			for (let side = 0; side < 2; side++) {
				const data = side ? right : left;
				let one = held[2 * side];
				let two = held[2 * side + 1];
				for (let i = 0; i < count; i++) {
					const x = data[i];
					const y = b0 * x + one;
					one = b1 * x - a1 * y + two;
					two = b2 * x - a2 * y;
					data[i] = y;
				}
				held[2 * side] = one;
				held[2 * side + 1] = two;
			}
		}
	}

	/** One sample of one channel. */
	one(side, x) {
		let y = x;
		for (let k = 0; k < this.shapes.length; k++) {
			const s = this.shapes[k];
			const held = this.held[k];
			const at = 2 * side;
			const out = s[0] * y + held[at];
			held[at] = s[1] * y - s[3] * out + held[at + 1];
			held[at + 1] = s[2] * y - s[4] * out;
			y = out;
		}
		return y;
	}
}

/** What went through lately: `at(n)` is the sample n steps back, 0 the one written last. */
export class Past {
	constructor(length) {
		let size = 2;
		while (size <= length) size *= 2;
		this.data = new Float32Array(size);
		this.mask = size - 1;
		this.head = 0;
	}

	write(x) {
		this.head = (this.head + 1) & this.mask;
		this.data[this.head] = x;
	}

	at(n) {
		return this.data[(this.head - n) & this.mask];
	}
}

/**
 * Two versions of an effect, the old one leaving while the new one comes in. A change that arrives meanwhile
 * waits. `make(values, last, clock)` builds a version; `last` is the one before it, `clock` the sample it is at.
 */
export class Swap {
	constructor(rate, ms, make, values, clock = 0) {
		this.make = make;
		this.clock = clock;
		this.now = make(values, null, clock);
		this.old = null;
		this.waiting = null;
		this.span = Math.round((rate * ms) / 1000);
		this.done = 0;
		this.left = new Float64Array(64);
		this.right = new Float64Array(64);
	}

	to(values) {
		if (this.old) {
			this.waiting = values;
			return;
		}
		this.old = this.now;
		this.now = this.make(values, this.old, this.clock);
		this.done = 0;
	}

	run(left, right, count) {
		this.clock += count;
		if (!this.old) {
			this.now.run(left, right, count);
			return;
		}
		this.left.set(left.subarray(0, count));
		this.right.set(right.subarray(0, count));
		this.old.run(this.left, this.right, count);
		this.now.run(left, right, count);
		for (let i = 0; i < count; i++) {
			const share = ease(Math.min(1, ++this.done / this.span));
			left[i] = this.left[i] + (left[i] - this.left[i]) * share;
			right[i] = this.right[i] + (right[i] - this.right[i]) * share;
		}
		if (this.done < this.span) return;
		this.old = null;
		const next = this.waiting;
		this.waiting = null;
		if (next) this.to(next);
	}
}
