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
/** The line of silence is so many decibels above the room, and never further than that under the loudest of it. */
const RISE = 5;
const DEEP = 50;
/** With less than this between the room and the loudest there is no telling the two apart. */
const APART = 10;
/** The looks the loudest is taken from, and the share of a recording that is the room, at least so many looks. */
const LOUDEST = 5;
const ROOM = 0.02;
const ROOM_LOOKS = 25;
/** What lies under the line is a room when it is this even, in decibels between its quarters. Somebody who whispers is not. */
const EVEN = 8;

const inDb = (power) => Math.max(LEAST, 10 * Math.log10(power + 1e-12));

/** Takes the sound piece by piece, as `add(left, right)`, and answers `result()` at the end. */
export class Loudly {
	#keeps;
	#was = [0, 0];
	#out = [0, 0];
	#sum = 0;
	#count = 0;
	#rate;
	/** The power of each look. */
	#looks = [];
	/** The stretches it heard: the first look of each, the second it begins at, and how many samples it has. */
	#parts = [{ look: 0, from: 0, samples: 0 }];
	#hasParts = false;

	constructor(rate) {
		this.#rate = rate;
		this.#keeps = Math.exp((-2 * Math.PI * RUMBLE) / rate);
	}

	/** What comes now is the sound from this second of the file on. Without that it is the file from its start. */
	begin(second) {
		this.looks();
		this.#was = [0, 0];
		this.#out = [0, 0];
		const part = { look: this.#looks.length, from: second, samples: 0 };
		if (this.#hasParts) this.#parts.push(part);
		else this.#parts = [part];
		this.#hasParts = true;
	}

	add(left, right = left) {
		const sides = [left, right];
		const part = this.#parts.at(-1);
		let next = this.#end(part);
		for (let i = 0; i < left.length; i++) {
			for (let side = 0; side < 2; side++) {
				const now = Number.isFinite(sides[side][i]) ? sides[side][i] : 0;
				this.#out[side] = this.#keeps * (this.#out[side] + now - this.#was[side]);
				this.#was[side] = now;
				this.#sum += this.#out[side] * this.#out[side];
			}
			// By the samples of the whole stretch: a look need not be a whole number of them (11025 a second), and hours add up.
			this.#count++;
			if (++part.samples >= next) {
				this.#look();
				next = this.#end(part);
			}
		}
	}

	/** The sample of a stretch with which the look that is being taken ends. */
	#end({ look }) {
		return Math.round((this.#looks.length - look + 1) * LOOK * this.#rate);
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
	 * `{ step, levels, quiet }`: the loudness of every `step` seconds of the file in whole decibels, and the stretches
	 * `[from, to]` in which nothing stands out from the room. What nobody can tell from a soft voice is not one of them:
	 * cuts are made there. When only parts of the file were heard, `parts` has them, and the rest is silent in `levels`.
	 */
	result() {
		const looks = this.looks();
		const parts = this.#parts.map(({ look, from, samples }, i) => ({ look, from, to: from + samples / this.#rate, end: this.#parts[i + 1]?.look ?? looks.length }));
		const sums = [];
		for (const { look, from, end } of parts)
			for (let i = look; i < end; i++) {
				const at = Math.floor((from / LOOK + i - look + 1e-6) / LOOKS);
				while (sums.length <= at) sums.push([0, 0]);
				sums[at][0] += looks[i];
				sums[at][1]++;
			}
		const levels = sums.map(([sum, count]) => (count ? Math.round(inDb(sum / count)) : LEAST));
		const out = { step: LOOK * LOOKS, levels, quiet: this.#quiet(looks.map(inDb), parts) };
		if (this.#hasParts) out.parts = parts.filter(({ from, to }) => to > from).map(({ from, to }) => [hundredths(from), hundredths(to)]);
		return out;
	}

	#quiet(looks, parts) {
		if (!looks.length) return [];
		const sorted = Float64Array.from(looks).sort();
		const loudest = sorted[Math.max(0, sorted.length - LOUDEST)];
		// Also the softest of all that is said here would be too soft to hear.
		if (loudest < SOFT) return parts.filter(({ from, to }) => to > from).map(({ from, to }) => outwards([from, to]));
		const deep = loudest - DEEP;
		const room = roomOf(looks, parts);
		const line = loudest - room < APART ? deep : Math.max(room + RISE, deep);
		const out = [];
		for (const { look, from, to, end } of parts) {
			const second = (at) => hundredths(Math.min(from + (at - look) * LOOK, to));
			for (const [a, b] of under(looks, look, end, line)) {
				const runs = line === deep || isEven(looks.slice(a, b)) ? [[a, b]] : under(looks, a, b, deep);
				for (const [a, b] of runs) {
					const [first, last] = outwards([from, to]);
					out.push([a === look ? first : second(a), b === end ? last : second(b)]);
				}
			}
		}
		return out;
	}
}

const hundredths = (seconds) => Math.round(seconds * 100) / 100;
/** A silence up to the edge of a part covers it: a few milliseconds that are left would pass for a sound. */
const outwards = ([from, to]) => [Math.floor(from * 100 + 1e-6) / 100, Math.ceil(to * 100 - 1e-6) / 100];

/** So many looks are a silence. */
const SILENT = Math.ceil(SILENCE / LOOK - 1e-9);

/** The stretches of looks from `from` to `to` that stay under the line for long enough. */
function under(looks, from, to, line) {
	const out = [];
	for (let i = from; i < to; i++) {
		if (looks[i] >= line) continue;
		const begins = i;
		while (i < to && looks[i] < line) i++;
		if (i - begins >= SILENT) out.push([begins, i]);
	}
	return out;
}

const isEven = (looks) => {
	const sorted = looks.sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length * 0.75)] - sorted[Math.floor(sorted.length * 0.25)] <= EVEN;
};

/**
 * How loud the room is: what the quietest places stay under for as long as a silence takes. A breath or the end of a
 * word is soft as well, but not for so long. The silence a file begins or ends with is no room.
 */
function roomOf(looks, parts) {
	const most = [];
	for (let { look, end } of parts) {
		while (look < end && looks[look] <= LEAST + 1) look++;
		while (end > look && looks[end - 1] <= LEAST + 1) end--;
		for (let i = look; i + SILENT <= end; i++) {
			let high = LEAST;
			for (let k = i; k < i + SILENT; k++) high = Math.max(high, looks[k]);
			most.push(high);
		}
	}
	if (!most.length) return 0;
	const sorted = Float64Array.from(most).sort();
	return sorted[Math.min(sorted.length - 1, Math.max(ROOM_LOOKS, Math.floor(ROOM * sorted.length)))];
}

/** What `result()` says of these parts of a file that has no sound. */
export function soundless(parts) {
	const step = LOOK * LOOKS;
	return { step, levels: Array(Math.max(1, Math.ceil((parts.at(-1)?.[1] ?? 0) / step))).fill(LEAST), quiet: parts.map(outwards), parts };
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
