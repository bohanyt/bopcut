// The effects that turn a sound down by how loud it is: gate, compressor, de-esser and limiter. All of them hear
// the louder of the two channels and turn both down together. `level` and `down` are for a meter: the loudest
// sample since it was read last, and the furthest it was turned down, in decibels.

import { nearest } from "./settings.js";
import { factor, Filters, Glide, keep, row, shape } from "./tools.js";

const DECIBELS = 20 / Math.LN10;

class Meter {
	peak = 0;
	down = 0;

	read() {
		const now = { level: Math.max(-120, DECIBELS * Math.log(this.peak + 1e-9)), down: this.down };
		this.peak = 0;
		this.down = 0;
		return now;
	}
}

/** Turns down what is quieter than its threshold. It starts closed. */
export class Gate extends Meter {
	constructor(rate, values) {
		super();
		this.rate = rate;
		// Between two peaks of a deep voice the level doesn't fall.
		this.falls = keep(5, rate);
		this.heard = 0;
		this.open = 0;
		this.set(values);
		this.gain = this.floor;
	}

	set({ threshold, reduction, attack, hold, release }) {
		this.threshold = factor(threshold);
		this.floor = factor(reduction);
		this.opens = keep(attack, this.rate);
		this.holds = Math.round((hold * this.rate) / 1000);
		this.closes = keep(release, this.rate);
	}

	run(left, right, count) {
		for (let i = 0; i < count; i++) {
			const loud = Math.max(Math.abs(left[i]), Math.abs(right[i]));
			if (loud > this.peak) this.peak = loud;
			this.heard = Math.max(loud, this.heard * this.falls);
			if (this.heard >= this.threshold) this.open = this.holds + 1;
			else if (this.open > 0) this.open--;
			const goal = this.open > 0 ? 1 : this.floor;
			this.gain = goal + (this.gain - goal) * (this.open > 0 ? this.opens : this.closes);
			// Open is open: from here on the sound is as it was.
			if (Math.abs(this.gain - goal) < 1e-5) this.gain = goal;
			left[i] *= this.gain;
			right[i] *= this.gain;
		}
		this.down = Math.min(this.down, DECIBELS * Math.log(this.gain));
	}
}

/**
 * The curve of a compressor in decibels: how far a level is turned down. Above the threshold every decibel counts
 * `1 - slope`; inside the knee a parabola joins the two lines (Giannoulis, Massberg, Reiss: "Digital Dynamic Range
 * Compressor Design", 2012).
 */
export function curve(level, threshold, slope, knee) {
	const over = level - threshold;
	if (2 * over <= -knee) return 0;
	if (2 * over < knee) return (-slope * (over + knee / 2) ** 2) / (2 * knee);
	return -slope * over;
}

/** What the settings mean in each kind of compressor. */
export function kindOf(values) {
	const v = { ...values, grit: 0 };
	if (v.kind === "punchy") {
		v.ratio = v.all ? 20 : nearest(v.ratio, [4, 8, 12, 20]);
		v.attack = Math.min(0.8, Math.max(0.02, v.attack));
		v.release = Math.min(1100, Math.max(50, v.release));
		v.knee = v.all ? 0 : 2;
		v.grit = v.all ? 0.7 : 0.35;
	} else if (v.kind === "smooth") {
		v.ratio = 3;
		v.attack = 10;
		v.knee = 10;
	}
	// The highest ratio lets nothing over the threshold through.
	v.slope = v.ratio >= 100 ? 1 : 1 - 1 / v.ratio;
	// Made up by itself, a sound at full level comes out at full level.
	if (v.autoMakeup) v.makeup = Math.min(24, -curve(0, v.threshold, v.slope, v.knee));
	return v;
}

/** Turns loud parts down. How far is `quick + slow`, in decibels; only the smooth kind has a slow part. */
export class Compressor extends Meter {
	constructor(rate, values) {
		super();
		this.rate = rate;
		this.quick = 0;
		this.slow = 0;
		// How long it has been at work: 0 not at all, 1 for long.
		this.worked = 0;
		const v = kindOf(values);
		this.glide = new Glide(rate, 10, [v.threshold, v.slope, v.knee, v.makeup, v.grit]);
		this.#times(v);
	}

	set(values) {
		const v = kindOf(values);
		if (v.kind !== this.kind) {
			// The other kind goes on from where this one is.
			const down = this.reduction;
			this.quick = v.kind === "smooth" ? down / 2 : down;
			this.slow = v.kind === "smooth" ? down / 2 : 0;
		}
		this.glide.to([v.threshold, v.slope, v.knee, v.makeup, v.grit]);
		this.#times(v);
	}

	get reduction() {
		return this.quick + this.slow;
	}

	#times(v) {
		this.kind = v.kind;
		this.attack = keep(v.attack, this.rate);
		this.release = keep(v.release, this.rate);
		this.releases = v.release;
		const [grows, fades] = v.kind === "smooth" ? [4000, 4000] : [300, 1000];
		this.grows = keep(grows, this.rate);
		this.fades = keep(fades, this.rate);
	}

	run(left, right, count) {
		const { glide, rate } = this;
		const now = glide.now;
		const smooth = this.kind === "smooth";
		const punchy = this.kind === "punchy";
		for (let i = 0; i < count; i++) {
			glide.step();
			const loud = Math.max(Math.abs(left[i]), Math.abs(right[i]));
			if (loud > this.peak) this.peak = loud;
			const goal = loud > 1e-6 ? curve(DECIBELS * Math.log(loud), now[0], now[1], now[2]) : 0;
			if (smooth) {
				// Half of it lets go at once, the other half slowly, and slower the longer it has been at work: from
				// half a second to five, as an optical compressor does.
				const half = goal / 2;
				this.quick = half + (this.quick - half) * (half < this.quick ? this.attack : keep(30, rate));
				this.slow = half + (this.slow - half) * (half < this.slow ? this.attack : keep(500 + 4500 * this.worked, rate));
			} else {
				// The punchy kind lets go sooner after a short peak than after a long stretch.
				const release = punchy ? keep(this.releases * (0.35 + 0.65 * this.worked), rate) : this.release;
				this.quick = goal + (this.quick - goal) * (goal < this.quick ? this.attack : release);
			}
			let down = this.quick + this.slow;
			if (goal === 0 && down > -1e-5) down = this.quick = this.slow = 0;
			if (down < this.down) this.down = down;
			this.worked = down < -0.5 ? 1 - (1 - this.worked) * this.grows : this.worked * this.fades;
			const gain = down + now[3] === 0 ? 1 : factor(down + now[3]);
			let l = left[i] * gain;
			let r = right[i] * gain;
			if (now[4] > 0 && down < 0) {
				// A little grit, only while it turns the sound down.
				const grit = now[4] * Math.min(1, -down / 6);
				l += grit * (Math.tanh(l) - l);
				r += grit * (Math.tanh(r) - r);
			}
			left[i] = l;
			right[i] = r;
		}
	}
}

/**
 * Turns the sharp sounds of a voice down: what lies above its frequency, to the threshold, by at most its amount.
 * With `g` the gain of the highs the filter is (g s² + √(2g) s + 1) / (s² + √2 s + 1). At no frequency is that
 * above 1, so nothing gets louder, and at g = 1 it is the sound itself. It is made of the two outputs of one
 * state variable filter (Zavalishin: "The Art of VA Filter Design").
 */
export class Deesser extends Meter {
	constructor(rate, values) {
		super();
		this.rate = rate;
		this.lets = keep(60, rate);
		this.takes = keep(0.5, rate);
		this.heard = 0;
		this.cut = 0;
		this.held = new Float64Array(4);
		this.set(values);
	}

	set({ frequency, threshold, amount }) {
		this.threshold = threshold;
		this.quiet = factor(threshold);
		this.amount = amount;
		if (frequency === this.frequency) return;
		this.frequency = frequency;
		this.ear = new Filters(row(24).map((q) => shape("high", frequency, this.rate, { q })), this.ear);
		// The bend starts a little lower, so that from the frequency on nearly all of the amount is there.
		this.bend = Math.tan((Math.PI * 0.78 * frequency) / this.rate);
	}

	run(left, right, count) {
		const { held, bend } = this;
		const whole = 1 / (1 + bend * (Math.SQRT2 + bend));
		for (let i = 0; i < count; i++) {
			const loud = Math.max(Math.abs(this.ear.one(0, left[i])), Math.abs(this.ear.one(1, right[i])));
			if (loud > this.peak) this.peak = loud;
			this.heard = Math.max(loud, this.heard * this.lets);
			const goal = this.heard > this.quiet ? Math.max(-this.amount, this.threshold - DECIBELS * Math.log(this.heard)) : 0;
			this.cut = goal + (this.cut - goal) * this.takes;
			if (Math.abs(this.cut - goal) < 1e-4) this.cut = goal;
			if (this.cut < this.down) this.down = this.cut;
			const gain = this.cut === 0 ? 1 : factor(this.cut);
			const [highs, middle] = [1 - gain, Math.SQRT2 * (1 - Math.sqrt(gain))];
			for (let side = 0; side < 2; side++) {
				const data = side ? right : left;
				const [one, two] = [held[2 * side], held[2 * side + 1]];
				const high = (data[i] - (Math.SQRT2 + bend) * one - two) * whole;
				const band = one + bend * high;
				held[2 * side] = band + bend * high;
				held[2 * side + 1] = two + 2 * bend * band;
				if (gain !== 1) data[i] -= highs * high + middle * band;
			}
		}
	}
}

/** Lets nothing over its ceiling, from the first sample on: a peak is turned down as it comes. */
export class Limiter extends Meter {
	constructor(rate, values) {
		super();
		this.rate = rate;
		this.gain = 1;
		this.ceiling = new Glide(rate, 10, [factor(values.ceiling)]);
		this.release = keep(values.release, rate);
	}

	set({ ceiling, release }) {
		this.ceiling.to([factor(ceiling)]);
		this.release = keep(release, this.rate);
	}

	run(left, right, count) {
		for (let i = 0; i < count; i++) {
			this.ceiling.step();
			const top = this.ceiling.now[0];
			const loud = Math.max(Math.abs(left[i]), Math.abs(right[i]));
			if (loud > this.peak) this.peak = loud;
			this.gain = 1 - (1 - this.gain) * this.release;
			if (this.gain > 1 - 1e-6) this.gain = 1;
			if (loud * this.gain > top) this.gain = top / loud;
			if (this.gain === 1) continue;
			left[i] *= this.gain;
			right[i] *= this.gain;
			const down = DECIBELS * Math.log(this.gain);
			if (down < this.down) this.down = down;
		}
	}
}
