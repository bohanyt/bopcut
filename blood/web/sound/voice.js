// The equalizer, and the effects that make a voice something else: muffled, echo, radio, robot.

import { Filters, Glide, Past, row, shape, Swap } from "./tools.js";

/** The filters of an equalizer: a low cut, a low shelf, three bells, a high shelf, a high cut. A flat band has none. */
export function shapesOf(v, rate) {
	const out = [];
	if (v.lowCut) for (const q of row(v.lowCutSlope)) out.push(shape("high", v.lowCutHz, rate, { q }));
	if (v.lowDb) out.push(shape("lowShelf", v.lowHz, rate, { db: v.lowDb }));
	for (const n of [1, 2, 3]) if (v[`mid${n}Db`]) out.push(shape("bell", v[`mid${n}Hz`], rate, { db: v[`mid${n}Db`], q: v[`mid${n}Q`] }));
	if (v.highDb) out.push(shape("highShelf", v.highHz, rate, { db: v.highDb }));
	if (v.highCut) for (const q of row(v.highCutSlope)) out.push(shape("low", v.highCutHz, rate, { q }));
	return out;
}

export class Equalizer extends Swap {
	constructor(rate, values) {
		// As many filters as before: only their numbers moved, so they go on with what they hold.
		super(rate, 15, (v, last) => {
			const shapes = shapesOf(v, rate);
			return new Filters(shapes, last?.shapes.length === shapes.length ? last : null);
		}, values);
	}

	set(values) {
		this.to(values);
	}
}

/** From `a` at 0 to `b` at 1, in equal ratios: how frequencies are heard. */
const between = (a, b, share) => a * (b / a) ** share;

/** As if through a wall: only the lows get through. */
class Muffled {
	constructor(rate, amount) {
		this.rate = rate;
		this.amount = new Glide(rate, 20, [amount]);
		this.#tune();
	}

	#tune() {
		const hz = between(2000, 250, this.amount.now[0]);
		this.filters = new Filters(row(24).map((q) => shape("low", hz, this.rate, { q })), this.filters);
	}

	run(left, right, count) {
		if (this.amount.left) {
			for (let i = 0; i < count; i++) this.amount.step();
			this.#tune();
		}
		this.filters.run(left, right, count);
	}
}

/** A radio or a phone: a narrow band, its peaks rounded off. A quiet voice stays as loud as it was. */
class Radio {
	constructor(rate, amount) {
		this.rate = rate;
		this.amount = new Glide(rate, 20, [amount]);
		this.#tune();
	}

	#tune() {
		const share = this.amount.now[0];
		const [low, high] = [between(250, 500, share), between(5000, 2600, share)];
		this.drive = 1 + 2 * share;
		const shapes = row(24).flatMap((q) => [shape("high", low, this.rate, { q }), shape("low", high, this.rate, { q })]);
		this.filters = new Filters(shapes, this.filters);
	}

	run(left, right, count) {
		if (this.amount.left) {
			for (let i = 0; i < count; i++) this.amount.step();
			this.#tune();
		}
		this.filters.run(left, right, count);
		const { drive } = this;
		for (let i = 0; i < count; i++) {
			left[i] = Math.tanh(drive * left[i]) / drive;
			right[i] = Math.tanh(drive * right[i]) / drive;
		}
	}
}

/** An effect that repeats what it hears hears it from nothing when it comes in later: else it repeats a click. */
const arrival = (rate, joins) => {
	const into = new Glide(rate, 10, [joins ? 0 : 1]);
	if (joins) into.to([1]);
	return into;
};

/** Repeats 0.22 seconds apart, each quieter than the one before. */
class Echo {
	constructor(rate, amount, at, joins) {
		this.wait = Math.round(0.22 * rate);
		this.into = arrival(rate, joins);
		this.amount = new Glide(rate, 20, [amount]);
		this.past = [new Past(this.wait), new Past(this.wait)];
	}

	run(left, right, count) {
		const [l, r] = this.past;
		for (let i = 0; i < count; i++) {
			this.amount.step();
			this.into.step();
			const into = this.into.now[0];
			const share = this.amount.now[0];
			const again = 0.25 + 0.3 * share;
			// One step back is the sample before this one.
			const [a, b] = [l.at(this.wait - 1), r.at(this.wait - 1)];
			l.write(into * left[i] + again * a);
			r.write(into * right[i] + again * b);
			left[i] += 0.8 * share * a;
			right[i] += 0.8 * share * b;
		}
	}
}

/**
 * A metal voice: the sound times a wave of 50 Hz, which leaves none of its own pitch, and then repeats a
 * hundredth of a second apart, which give it one pitch that never moves. The voice and the robot share the
 * power, so any amount is as loud.
 */
class Robot {
	static BACK = 0.6;

	constructor(rate, amount, at, joins) {
		this.rate = rate;
		this.into = arrival(rate, joins);
		this.amount = new Glide(rate, 20, [amount]);
		this.wait = Math.round(rate / 100);
		this.past = [new Past(this.wait), new Past(this.wait)];
		this.at = at % Math.round(rate / 50);
	}

	run(left, right, count) {
		// The repeats alone would make it louder by this.
		const loud = Math.SQRT2 * Math.sqrt(1 - Robot.BACK ** 2);
		const round = Math.round(this.rate / 50);
		for (let i = 0; i < count; i++) {
			this.amount.step();
			const share = (this.amount.now[0] * Math.PI) / 2;
			const [voice, robot] = [this.amount.now[0] === 1 ? 0 : Math.cos(share), Math.sin(share)];
			this.into.step();
			const wave = this.into.now[0] * Math.sin((2 * Math.PI * this.at) / round);
			this.at = (this.at + 1) % round;
			for (let side = 0; side < 2; side++) {
				const data = side ? right : left;
				const past = this.past[side];
				const ring = loud * wave * data[i] + Robot.BACK * past.at(this.wait - 1);
				past.write(ring);
				data[i] = voice * data[i] + robot * ring;
			}
		}
	}
}

const KINDS = { muffled: Muffled, radio: Radio, echo: Echo, robot: Robot };

export class Voice extends Swap {
	/** `clock` is the sample it begins with: the wave of the robot is in step in every piece of an export. */
	constructor(rate, values, clock = 0, joins = false) {
		super(rate, 20, ({ kind, amount }, last, now) => Object.assign(new KINDS[kind](rate, amount / 100, now, joins || !!last), { kind }), values, clock);
	}

	set(values) {
		const last = this.waiting ?? this.now;
		if (last === this.now && values.kind === this.now.kind) this.now.amount.to([values.amount / 100]);
		else this.to(values);
	}
}
