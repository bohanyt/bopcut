// How loud a recording is as it goes on, and where nothing is heard: what the messages of `moments` take as `"loud"`.
// It keeps numbers and no sound, so a recording of hours is fine.

import { each } from "./measure.js";

/** The seconds a look takes, and how many looks are one level of the answer. */
const LOOK = 0.02;
const LOOKS = 25;
/** What is below this, in hertz, is a table that was bumped or wind, and no reason to call a place loud. */
const RUMBLE = 80;
/** A silence is at least this long, in seconds. */
const SILENCE = 0.18;
/** Decibels: silent for a meter, and too soft for anybody to hear. */
const LEAST = -90;
const SOFT = -55;

const inDb = (power) => Math.max(LEAST, 10 * Math.log10(power + 1e-12));

/** Takes the sound piece by piece, as `add(left, right)`, and answers `result()` at the end. */
export class Loudly {
	#size;
	#keeps;
	#was = [0, 0];
	#out = [0, 0];
	#sum = 0;
	#count = 0;
	#total = 0;
	#rate;
	/** The power of each look. */
	#looks = [];

	constructor(rate) {
		this.#rate = rate;
		this.#size = Math.round(LOOK * rate);
		this.#keeps = Math.exp((-2 * Math.PI * RUMBLE) / rate);
	}

	add(left, right = left) {
		const sides = [left, right];
		for (let i = 0; i < left.length; i++) {
			for (let side = 0; side < 2; side++) {
				const now = Number.isFinite(sides[side][i]) ? sides[side][i] : 0;
				this.#out[side] = this.#keeps * (this.#out[side] + now - this.#was[side]);
				this.#was[side] = now;
				this.#sum += this.#out[side] * this.#out[side];
			}
			if (++this.#count === this.#size) this.#look();
		}
		this.#total += left.length;
	}

	#look() {
		this.#looks.push(this.#sum / (2 * this.#count));
		this.#sum = 0;
		this.#count = 0;
	}

	/** The power of every look, also of the last one, which can be shorter. */
	looks() {
		if (this.#count) this.#look();
		return this.#looks;
	}

	/**
	 * `{ step, levels, quiet }`: the loudness of every `step` seconds in whole decibels, and the stretches `[from, to]`
	 * in which nothing stands out from the room. The line between the two is drawn by this recording itself. One that
	 * is as loud from end to end has no silence.
	 */
	result() {
		const looks = this.looks();
		const levels = [];
		for (let at = 0; at < looks.length; at += LOOKS) {
			const some = looks.slice(at, at + LOOKS);
			levels.push(Math.round(inDb(some.reduce((sum, one) => sum + one, 0) / some.length)));
		}
		return { step: LOOK * LOOKS, levels, quiet: this.#quiet(looks.map(inDb)) };
	}

	#quiet(looks) {
		const end = this.#total / this.#rate;
		if (!looks.length) return [];
		const sorted = Float64Array.from(looks).sort();
		const part = (share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
		const loud = part(0.95);
		if (loud < SOFT) return [[0, Math.round(end * 100) / 100]];
		const soft = Math.max(part(0.1), loud - 50);
		// As loud as it gets nearly all the time: only true silence is silent then.
		const line = loud - soft < 8 ? loud - 40 : soft + 0.4 * (loud - soft);
		const out = [];
		for (let i = 0; i < looks.length; i++) {
			if (looks[i] >= line) continue;
			const begins = i;
			while (i < looks.length && looks[i] < line) i++;
			if ((i - begins) * LOOK >= SILENCE - 1e-9) out.push([begins, i]);
		}
		const second = (look) => Math.round(Math.min(look * LOOK, end) * 100) / 100;
		return out.map(([a, b]) => [second(a), second(b)]);
	}
}

/** The same of pieces, as every call of `measure.js` takes them. */
export async function loud(pieces, { rate = 48000 } = {}) {
	let ear = null;
	for await (const { left, right, rate: its } of each(pieces, rate)) {
		ear ??= new Loudly(its);
		ear.add(left, right);
	}
	return ear?.result() ?? { step: LOOK * LOOKS, levels: [], quiet: [] };
}

/** So many looks are one level of a wave: 25 levels a second, twice as many as anybody sees apart. */
const WAVE = 2;
/** Longer than this a recording gets fewer levels a second, so that a project stays small. */
const MOST_LEVELS = 180000;
/** How much of a level is left one level later: it goes up at once and falls softly. */
export const FALLS = 0.74;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Takes the sound as `Loudly` does and answers what `shapes.wave` keeps: `"25:AAx9…"`, from silence to as loud as it gets. */
export class Waving extends Loudly {
	result() {
		const looks = this.looks();
		const powers = [];
		for (let at = 0; at < looks.length; at += WAVE) powers.push(Math.max(...looks.slice(at, at + WAVE)));
		let rate = Math.round(1 / LOOK / WAVE);
		while (powers.length > MOST_LEVELS && rate > 1) {
			// Whole levels a second go into the text, so they are laid out anew and not only halved.
			const slower = Math.max(1, Math.floor(rate / 2));
			const count = Math.ceil((powers.length * slower) / rate);
			for (let i = 0; i < count; i++) powers[i] = Math.max(...powers.slice(Math.floor((i * rate) / slower), Math.max(Math.floor((i * rate) / slower) + 1, Math.floor(((i + 1) * rate) / slower))));
			powers.length = count;
			rate = slower;
		}
		const sorted = Float64Array.from(powers).sort();
		const loud = sorted[Math.min(sorted.length - 1, Math.floor(0.98 * sorted.length))] ?? 0;
		// What nobody hears stays flat, and isn't blown up.
		if (inDb(loud) < SOFT) return `${rate}:${"A".repeat(powers.length)}`;
		let now = 0;
		let out = "";
		for (const power of powers) {
			const level = Math.min(1, (power / loud) ** 0.42);
			now = Math.max(level < 0.03 ? 0 : level, now * FALLS);
			out += LETTERS[Math.round(now * 63)];
		}
		return `${rate}:${out}`;
	}
}

/** The same of pieces, as every call of `measure.js` takes them. */
export async function wave(pieces, { rate = 48000 } = {}) {
	let ear = null;
	for await (const { left, right, rate: its } of each(pieces, rate)) {
		ear ??= new Waving(its);
		ear.add(left, right);
	}
	return ear?.result() ?? "25:";
}
