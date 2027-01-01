// The effects of a clip or a track in their order, on arrays of samples.

import { atWork, tail } from "./settings.js";
import { Compressor, Deesser, Gate, Limiter } from "./dynamics.js";
import { Equalizer, Voice } from "./voice.js";
import { Quieter } from "./noise.js";
import { Reverb } from "./reverb.js";
import { Saturation } from "./saturation.js";
import { Glide } from "./tools.js";

const EFFECTS = { noise: Quieter, gate: Gate, eq: Equalizer, comp: Compressor, sat: Saturation, deess: Deesser, fx: Voice, rev: Reverb, limit: Limiter };
/** So many samples at a time go through all of them. */
const STEP = 64;
/** Seconds in which what comes before a reverb goes silent when the clip ends. */
const ENDS = 0.004;

export class Chain {
	#rate;
	#clock;
	#slots = [];
	#next = null;
	#dip;
	/** How open the way is: before the effects too, or an echo would repeat the change of the order. */
	#open = new Float64Array(STEP);
	#left = new Float64Array(STEP);
	#right = new Float64Array(STEP);
	#dryLeft = new Float64Array(STEP);
	#dryRight = new Float64Array(STEP);

	/**
	 * `clock` is the sample the sound begins with, counted from a whole second. `end` is the one its clip ends at, on
	 * the same count: from there on a reverb rings, but what comes before it has nothing more to say.
	 */
	constructor(rate, settings, clock = 0, end = Infinity) {
		this.end = end;
		this.#rate = rate;
		this.#clock = clock;
		this.#dip = new Glide(rate, 10, [1]);
		for (const { name, values } of atWork(settings)) this.#slots.push(this.#slot(name, values, 1));
		this.tail = tail(settings);
	}

	#slot(name, values, level) {
		return { name, effect: new EFFECTS[name](this.#rate, values, this.#clock, level === 0), level: new Glide(this.#rate, 10, [level]) };
	}

	/** Other settings from the next sample on. Everything glides there. */
	set(settings) {
		this.tail = tail(settings);
		const wanted = atWork(settings);
		const has = (name) => this.#slots.find((slot) => slot.name === name);
		const both = wanted.filter(({ name }) => has(name)).map(({ name }) => name);
		const held = this.#slots.filter(({ name }) => both.includes(name)).map(({ name }) => name);
		if (both.join() !== held.join()) {
			// Another order: the sound goes down for a moment, and the order changes while it is silent.
			this.#next = settings;
			this.#dip.to([0]);
			return;
		}
		if (this.#next) {
			this.#next = null;
			this.#dip.to([1]);
		}
		this.#fit(wanted, 0);
	}

	#fit(wanted, level) {
		let at = 0;
		for (const { name, values } of wanted) {
			const found = this.#slots.findIndex((slot) => slot.name === name);
			if (found < 0) this.#slots.splice(at++, 0, this.#slot(name, values, level));
			else {
				this.#slots[found].effect.set(values);
				at = found + 1;
			}
		}
		for (const { name, level: loud } of this.#slots) {
			const goal = wanted.some((one) => one.name === name) ? 1 : 0;
			if (loud.goal[0] !== goal) loud.to([goal]);
		}
	}

	/** Changes the samples in place. The two arrays are of one length, any length. */
	run(left, right) {
		for (let at = 0; at < left.length; at += STEP) {
			const count = Math.min(STEP, left.length - at);
			if (this.#slots.length || this.#next || this.#dip.now[0] !== 1) this.#piece(left, right, at, count);
			this.#clock += count;
		}
	}

	#piece(left, right, at, count) {
		const [l, r] = [this.#left, this.#right];
		for (let i = 0; i < count; i++) {
			// A broken sample would stay in the filters for good.
			const [a, b] = [left[at + i], right[at + i]];
			this.#dip.step();
			this.#open[i] = this.#dip.now[0];
			l[i] = Number.isFinite(a) ? a * this.#open[i] : 0;
			r[i] = Number.isFinite(b) ? b * this.#open[i] : 0;
		}
		for (const { name, effect, level } of this.#slots) {
			if (name === "rev" && this.#clock + count > this.end) {
				// An echo before a reverb stops with the clip too: it may not go on in the room.
				for (let i = Math.max(0, this.end - this.#clock); i < count; i++) {
					const share = Math.max(0, 1 - (this.#clock + i - this.end) / (ENDS * this.#rate));
					l[i] *= share;
					r[i] *= share;
				}
			}
			if (level.left === 0 && level.now[0] === 1) {
				effect.run(l, r, count);
				continue;
			}
			this.#dryLeft.set(l);
			this.#dryRight.set(r);
			effect.run(l, r, count);
			for (let i = 0; i < count; i++) {
				level.step();
				const share = level.now[0];
				l[i] = this.#dryLeft[i] + (l[i] - this.#dryLeft[i]) * share;
				r[i] = this.#dryRight[i] + (r[i] - this.#dryRight[i]) * share;
			}
		}
		if (this.#slots.some(({ level }) => level.left === 0 && level.now[0] === 0)) this.#slots = this.#slots.filter(({ level }) => level.left > 0 || level.now[0] > 0);
		for (let i = 0; i < count; i++) {
			left[at + i] = l[i] * this.#open[i];
			right[at + i] = r[i] * this.#open[i];
		}
		if (this.#next && this.#dip.left === 0) {
			const wanted = atWork(this.#next);
			this.#next = null;
			this.#slots = wanted.map(({ name }) => this.#slots.find((slot) => slot.name === name)).filter(Boolean);
			this.#fit(wanted, 0);
			this.#dip.to([1]);
		}
	}

	/** For a meter: what each effect heard and how far it turned the sound down since it was asked last, in decibels. */
	read() {
		const out = {};
		for (const { name, effect } of this.#slots) if (effect.read) out[name] = effect.read();
		return out;
	}
}
