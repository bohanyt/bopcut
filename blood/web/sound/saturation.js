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

/**
 * Doubles and halves a rate. The filter is a sinc of half the band in a Kaiser window, `2 * side + 1` long with an
 * odd `side`: every second number of it is 0 but for the one in the middle, which is a half.
 */
class Half {
	constructor(side, beta = 8) {
		this.side = side;
		this.taps = new Float64Array(side + 1);
		let sum = 0;
		for (let k = 0; k <= side; k++) {
			const off = 2 * k - side;
			const window = bessel(beta * Math.sqrt(Math.max(0, 1 - (off / (side + 1)) ** 2))) / bessel(beta);
			this.taps[k] = (Math.sin((Math.PI * off) / 2) / (Math.PI * off)) * window;
			sum += this.taps[k];
		}
		for (let k = 0; k <= side; k++) this.taps[k] *= 0.5 / sum;
		this.middle = (side - 1) / 2;
		// Each list twice in a row, so that what is needed always lies in one piece.
		this.size = side + 1;
		this.even = new Float64Array(2 * this.size);
		this.odd = new Float64Array(2 * this.size);
		this.at = 0;
	}

	#sum(list) {
		const { taps, size, at } = this;
		let sum = 0;
		for (let k = 0; k < size; k++) sum += taps[k] * list[at + size - k];
		return sum;
	}

	#keep(list, x) {
		list[this.at] = x;
		list[this.at + this.size] = x;
	}

	#on() {
		this.at = this.at + 1 === this.size ? 0 : this.at + 1;
	}

	/** One sample in, two out: `out[to]` and `out[to + 1]`. */
	up(x, out, to) {
		this.#keep(this.even, x);
		out[to] = 2 * this.#sum(this.even);
		out[to + 1] = this.even[this.at + this.size - this.middle];
		this.#on();
	}

	/** Two in, one out. */
	down(a, b) {
		this.#keep(this.even, a);
		const y = this.#sum(this.even) + 0.5 * this.odd[this.at + this.size - 1 - this.middle];
		this.#keep(this.odd, b);
		this.#on();
		return y;
	}
}

const BIAS = Math.atanh(Math.sqrt(0.3));
const TILT = Math.tanh(BIAS);
/** ln cosh x, also where cosh is too large for a number. */
const lnCosh = (x) => Math.abs(x) + Math.log1p(Math.exp(-2 * Math.abs(x))) - Math.LN2;
/** The hard curve is straight up to here and flat from as far over 1. */
const KNEE = 0.9;

/** Each curve, the curve it is the slope of, and how steep it is at silence. */
export const CURVES = {
	tape: { at: Math.tanh, area: lnCosh, slope: 1 },
	// Its two sides bend differently, which makes even overtones. At silence it is 0.7 steep: 3 dB softer.
	tube: { at: (x) => Math.tanh(x + BIAS) - TILT, area: (x) => lnCosh(x + BIAS) - TILT * x, slope: 0.7 },
	hard: {
		at: (x) => {
			const a = Math.abs(x);
			const y = a <= KNEE ? a : a >= 2 - KNEE ? 1 : a - (a - KNEE) ** 2 / (4 * (1 - KNEE));
			return x < 0 ? -y : y;
		},
		area: (x) => {
			const a = Math.abs(x);
			if (a <= KNEE) return (a * a) / 2;
			const b = Math.min(a, 2 - KNEE);
			return (b * b) / 2 - (b - KNEE) ** 3 / (12 * (1 - KNEE)) + (a - b);
		},
		slope: 1,
	},
};

/** One channel of it. */
class Channel {
	constructor(kind) {
		this.ups = [new Half(31), new Half(9), new Half(5, 6)];
		this.downs = [new Half(31), new Half(9), new Half(7, 6)];
		this.fine = [new Float64Array(2), new Float64Array(4), new Float64Array(8)];
		this.dry = new Past(LATE);
		this.last = 0;
		this.area = CURVES[kind].area(0);
		this.other = 0;
		this.shelf = new Float64Array(4);
		this.still = 0;
	}
}

export class Saturation {
	peak = 0;
	down = 0;

	constructor(rate, values) {
		this.rate = rate;
		this.kind = values.kind;
		this.old = null;
		this.waiting = null;
		this.share = 1;
		this.sides = [new Channel(values.kind), new Channel(values.kind)];
		this.glide = new Glide(rate, 15, this.#numbers(values));
		// What stays when the two sides of a curve are not alike: taken out below 10 Hz.
		this.slow = 1 - Math.exp((-2 * Math.PI * 10) / (8 * rate));
	}

	#numbers({ drive, tone, mix, output }) {
		// The tone is a shelf from 2000 Hz on, 9 dB up or down at most.
		return [factor(drive), ...shape("highShelf", 2000, 8 * this.rate, { db: (tone * 9) / 100 }), mix / 100, factor(output)];
	}

	set(values) {
		this.glide.to(this.#numbers(values));
		if (this.old) {
			this.waiting = values.kind;
			return;
		}
		this.#turn(values.kind);
	}

	/** Goes over to another curve. A turn that is asked for during a turn waits for it. */
	#turn(kind) {
		if (kind === this.kind) return;
		this.old = this.kind;
		this.kind = kind;
		this.share = 0;
		for (const side of this.sides) {
			side.other = side.area;
			side.area = CURVES[kind].area(side.last);
		}
	}

	read() {
		const now = { level: Math.max(-120, 20 * Math.log10(this.peak + 1e-9)), down: 0 };
		this.peak = 0;
		return now;
	}

	run(left, right, count) {
		for (let i = 0; i < count; i++) {
			this.glide.step();
			if (this.old) {
				this.share = Math.min(1, this.share + 1 / (0.02 * this.rate));
				if (this.share === 1) {
					this.old = null;
					const next = this.waiting ?? this.kind;
					this.waiting = null;
					this.#turn(next);
				}
			}
			const loud = Math.max(Math.abs(left[i]), Math.abs(right[i]));
			if (loud > this.peak) this.peak = loud;
			left[i] = this.#one(this.sides[0], left[i]);
			right[i] = this.#one(this.sides[1], right[i]);
		}
	}

	#one(side, x) {
		const now = this.glide.now;
		const [ups, downs] = [side.ups, side.downs];
		const [two, four, eight] = side.fine;
		ups[0].up(x, two, 0);
		ups[1].up(two[0], four, 0);
		ups[1].up(two[1], four, 2);
		for (let k = 0; k < 4; k++) ups[2].up(four[k], eight, 2 * k);

		const drive = now[0];
		const curve = CURVES[this.kind];
		const old = this.old ? CURVES[this.old] : null;
		const slope = old ? old.slope + (curve.slope - old.slope) * this.share : curve.slope;
		const shelf = side.shelf;
		for (let k = 0; k < 8; k++) {
			const [a, b] = [side.last, drive * eight[k]];
			const middle = (a + b) / 2;
			const way = b - a;
			const short = Math.abs(way) < 1e-4;
			const area = curve.area(b);
			let y = short ? curve.at(middle) : (area - side.area) / way;
			side.area = area;
			if (old) {
				const other = old.area(b);
				const was = short ? old.at(middle) : (other - side.other) / way;
				side.other = other;
				y = was + (y - was) * this.share;
			}
			side.last = b;
			// Tone and the offset work on what the curve added, so a quiet sound stays as it is.
			const straight = slope * middle;
			let added = y - straight;
			const out = now[1] * added + shelf[0];
			shelf[0] = now[2] * added - now[4] * out + shelf[1];
			shelf[1] = now[3] * added - now[5] * out;
			added = out;
			side.still += this.slow * (added - side.still);
			eight[k] = straight + added - side.still;
		}
		for (let k = 0; k < 4; k++) four[k] = downs[2].down(eight[2 * k], eight[2 * k + 1]);
		two[0] = downs[1].down(four[0], four[1]);
		two[1] = downs[1].down(four[2], four[3]);
		const wet = downs[0].down(two[0], two[1]);

		side.dry.write(x);
		const dry = side.dry.at(LATE);
		return now[7] * (dry + (wet - dry) * now[6]);
	}
}
