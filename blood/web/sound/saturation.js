// Saturation: the sound pushed into a curve that rounds its peaks off.
//
// A curve makes new tones above what it is given; those over half the sample rate would fold back as wrong ones.
// So the curve runs at eight times the rate, and between two samples it takes the mean of the curve over the way
// between them instead of one point of it (Parker, Zavalishin, Le Bivic: "Reducing the aliasing of nonlinear
// waveshaping using continuous-time convolution", 2016). Up and down it goes by three half-band filters each. All
// of it makes the sound 37 samples late; the sound without it is held back as long.

import { factor, Glide, Past, shape } from "./tools.js";

export const LATE = 37;

/** The modified Bessel function of order 0, for the window. */
function bessel(x) {
	let [sum, term] = [1, 1];
	for (let k = 1; k < 40; k++) {
		term *= (x / (2 * k)) ** 2;
		sum += term;
	}
	return sum;
}

/** So many samples at a time, at most; at the high rate eight times as many. */
const MOST = 64;

/**
 * Doubles or halves a rate. The filter is a sinc of half the band in a Kaiser window, `2 * side + 1` long with an
 * odd `side`: every second number of it is 0 but for the one in the middle, which is a half. The others are the
 * same from both ends.
 */
class Half {
	constructor(side, beta = 8) {
		this.size = side + 1;
		this.middle = (side - 1) / 2;
		this.taps = new Float64Array(this.size / 2);
		let sum = 0;
		for (let k = 0; k < this.taps.length; k++) {
			const off = 2 * k - side;
			this.taps[k] = (Math.sin((Math.PI * off) / 2) / (Math.PI * off)) * bessel(beta * Math.sqrt(1 - (off / (side + 1)) ** 2));
			sum += this.taps[k];
		}
		for (let k = 0; k < this.taps.length; k++) this.taps[k] *= 0.25 / sum;
		// What came before, then the new samples.
		this.even = new Float64Array(this.size + 4 * MOST);
		this.odd = new Float64Array(this.size + 4 * MOST);
	}

	/** The filter over the even samples, for the one at `at`. */
	#sum(at) {
		const { taps, even } = this;
		let low = at - this.size + 1;
		let high = at;
		let sum = 0;
		for (let k = 0; k < taps.length; k++) sum += taps[k] * (even[low++] + even[high--]);
		return sum;
	}

	/** `count` samples in, twice as many out. */
	up(from, to, count) {
		const { size, middle, even } = this;
		for (let i = 0; i < count; i++) even[size + i] = from[i];
		for (let i = 0; i < count; i++) {
			to[2 * i] = 2 * this.#sum(size + i);
			to[2 * i + 1] = even[size + i - middle];
		}
		even.copyWithin(0, count, count + size);
	}

	/** Twice `count` samples in, `count` out. */
	down(from, to, count) {
		const { size, middle, even, odd } = this;
		for (let i = 0; i < count; i++) {
			even[size + i] = from[2 * i];
			odd[size + i] = from[2 * i + 1];
		}
		for (let i = 0; i < count; i++) to[i] = this.#sum(size + i) + 0.5 * odd[size + i - 1 - middle];
		even.copyWithin(0, count, count + size);
		odd.copyWithin(0, count, count + size);
	}
}

/** The hard curve is straight up to here and flat from as far over 1. */
const KNEE = 0.9;
const BIAS = Math.atanh(Math.sqrt(0.3));

function hard(x) {
	const a = Math.abs(x);
	const y = a <= KNEE ? a : a >= 2 - KNEE ? 1 : a - (a - KNEE) ** 2 / (4 * (1 - KNEE));
	return x < 0 ? -y : y;
}

function underHard(x) {
	const a = Math.abs(x);
	if (a <= KNEE) return (a * a) / 2;
	const b = Math.min(a, 2 - KNEE);
	return (b * b) / 2 - (b - KNEE) ** 3 / (12 * (1 - KNEE)) + (a - b);
}

/** ln cosh x, the area under a hyperbolic tangent, without the overflow. */
const underTanh = (x) => Math.abs(x) + Math.log1p(Math.exp(-2 * Math.abs(x))) - Math.LN2;

/** The curves are read from tables: so many steps to 1, up to so far on both sides. Further out they are flat. */
const STEPS = 64;
const FAR = 12;

/** At each step the area under the curve so far and the curve itself. `slope` is how steep it is at silence. */
function table(curve, area, slope) {
	const cells = new Float64Array(2 * (2 * FAR * STEPS + 1));
	for (let i = 0; i < cells.length / 2; i++) {
		const x = i / STEPS - FAR;
		cells[2 * i] = area(x);
		cells[2 * i + 1] = curve(x);
	}
	return { cells, slope };
}

const CURVES = {
	tape: table(Math.tanh, underTanh, 1),
	// Moved sideways: its two sides bend differently, which makes even overtones. It is 3 dB softer at silence.
	tube: table((x) => Math.tanh(x + BIAS) - Math.tanh(BIAS), (x) => underTanh(x + BIAS) - Math.tanh(BIAS) * x, 0.7),
	hard: table(hard, underHard, 1),
};

/** The area under a curve from 0 to `x`: between two steps the parabola of third order that fits both. */
function areaTo(cells, x) {
	const place = (x + FAR) * STEPS;
	const last = 2 * FAR * STEPS;
	if (!(place > 0)) return cells[0] + (x + FAR) * cells[1];
	if (place >= last) return cells[2 * last] + (x - FAR) * cells[2 * last + 1];
	const i = place | 0;
	const t = place - i;
	const a = cells[2 * i];
	const b = cells[2 * i + 2] - a;
	const from = cells[2 * i + 1] / STEPS;
	const to = cells[2 * i + 3] / STEPS;
	return a + t * (from + t * (3 * b - 2 * from - to + t * (from + to - 2 * b)));
}

/** The curve at `x`, in a straight line between two steps. */
function at(cells, x) {
	const place = Math.min(2 * FAR * STEPS - 1e-6, Math.max(0, (x + FAR) * STEPS));
	const i = place | 0;
	return cells[2 * i + 1] + (place - i) * (cells[2 * i + 3] - cells[2 * i + 1]);
}

/** One channel of it. */
class Channel {
	constructor(kind) {
		this.ups = [new Half(31), new Half(9), new Half(5, 6)];
		this.downs = [new Half(31), new Half(9), new Half(7, 6)];
		this.dry = new Past(LATE);
		// The last sample at the high rate, the area under the curve there and under the curve before this one, what the
		// filter of the tone holds, and the offset.
		this.held = Float64Array.of(0, areaTo(CURVES[kind].cells, 0), 0, 0, 0, 0);
	}
}

/** What glides: the drive, five numbers of the filter for the tone, the mix, the level after it. */
const NUMBERS = 8;

export class Saturation {
	peak = 0;
	#two = new Float64Array(2 * MOST);
	#four = new Float64Array(4 * MOST);
	#eight = new Float64Array(8 * MOST);
	#numbers = new Float64Array(NUMBERS * MOST);
	#shares = new Float64Array(MOST);

	constructor(rate, values) {
		this.rate = rate;
		this.kind = values.kind;
		this.old = null;
		this.waiting = null;
		this.share = 1;
		this.sides = [new Channel(values.kind), new Channel(values.kind)];
		this.glide = new Glide(rate, 15, this.#read(values));
		// What stays when the two sides of a curve are not alike: taken out below 10 Hz.
		this.slow = 1 - Math.exp((-2 * Math.PI * 10) / (8 * rate));
	}

	#read({ drive, tone, mix, output }) {
		// The tone is a shelf from 2000 Hz on, 9 dB up or down at most.
		return [factor(drive), ...shape("highShelf", 2000, 8 * this.rate, { db: (tone * 9) / 100 }), mix / 100, factor(output)];
	}

	set(values) {
		this.glide.to(this.#read(values));
		// A turn to another curve that is asked for during a turn waits for it.
		if (this.old) this.waiting = values.kind;
		else this.#turn(values.kind);
	}

	#turn(kind) {
		if (kind === this.kind) return;
		this.old = this.kind;
		this.kind = kind;
		this.share = 0;
		for (const { held } of this.sides) {
			held[2] = held[1];
			held[1] = areaTo(CURVES[kind].cells, held[0]);
		}
	}

	read() {
		const now = { level: Math.max(-120, 20 * Math.log10(this.peak + 1e-9)), down: 0 };
		this.peak = 0;
		return now;
	}

	run(left, right, count) {
		if (this.old && this.share === 1) {
			const next = this.waiting ?? this.kind;
			this.old = null;
			this.waiting = null;
			this.#turn(next);
		}
		for (let i = 0; i < count; i++) {
			this.glide.step();
			for (let k = 0; k < NUMBERS; k++) this.#numbers[NUMBERS * i + k] = this.glide.now[k];
			this.share = Math.min(1, this.share + 1 / (0.02 * this.rate));
			this.#shares[i] = this.share;
			this.peak = Math.max(this.peak, Math.abs(left[i]), Math.abs(right[i]));
		}
		this.#side(this.sides[0], left, count);
		this.#side(this.sides[1], right, count);
	}

	#side(side, data, count) {
		const [two, four, eight, numbers] = [this.#two, this.#four, this.#eight, this.#numbers];
		side.ups[0].up(data, two, count);
		side.ups[1].up(two, four, 2 * count);
		side.ups[2].up(four, eight, 4 * count);
		this.#bend(side.held, count);
		side.downs[2].down(eight, four, 4 * count);
		side.downs[1].down(four, two, 2 * count);
		side.downs[0].down(two, two, count);
		for (let i = 0; i < count; i++) {
			side.dry.write(data[i]);
			const dry = side.dry.at(LATE);
			data[i] = numbers[NUMBERS * i + 7] * (dry + (two[i] - dry) * numbers[NUMBERS * i + 6]);
		}
	}

	/** The curve itself, at the high rate. */
	#bend(held, count) {
		const [eight, numbers, shares, slow] = [this.#eight, this.#numbers, this.#shares, this.slow];
		const curve = CURVES[this.kind];
		const old = this.old ? CURVES[this.old] : null;
		let [last, area, other, one, more, still] = held;
		for (let i = 0; i < count; i++) {
			const n = NUMBERS * i;
			const share = shares[i];
			const slope = old ? old.slope + (curve.slope - old.slope) * share : curve.slope;
			for (let k = 8 * i; k < 8 * i + 8; k++) {
				const x = numbers[n] * eight[k];
				const middle = (last + x) / 2;
				const way = x - last;
				const short = way < 1e-3 && way > -1e-3;
				const next = areaTo(curve.cells, x);
				let y = short ? at(curve.cells, middle) : (next - area) / way;
				area = next;
				if (old) {
					const before = areaTo(old.cells, x);
					const was = short ? at(old.cells, middle) : (before - other) / way;
					other = before;
					y = was + (y - was) * share;
				}
				last = x;
				// Tone and the offset work on what the curve added, so a quiet sound stays as it is.
				const straight = slope * middle;
				const added = y - straight;
				const toned = numbers[n + 1] * added + one;
				one = numbers[n + 2] * added - numbers[n + 4] * toned + more;
				more = numbers[n + 3] * added - numbers[n + 5] * toned;
				still += slow * (toned - still);
				eight[k] = straight + toned - still;
			}
		}
		held.set([last, area, other, one, more, still]);
	}
}
