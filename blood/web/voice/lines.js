// A script that is read in one go: when a line is over, and which seconds of the take are which line. A person goes to the
// next line with a key, or the script goes by itself when they stop speaking; both leave a mark `{ code, ms, anew }`.

import { levelsOf, lineBetween, STEPS, VOICE } from "./listen.js";
import { frameAt, samplesOf } from "./track.js";

/** A pause this long after a line is its end, in seconds. A comma is shorter. */
const OVER = 0.8;
/** And so much of the line was said by then, by its letters. */
const SAID = 0.6;
/** Letters a second, until somebody is heard, and the slowest that is believed: a short line says little about it. */
const USUAL = 16;
const SLOWEST = 9;
/** Seconds of speech that are a line, and not a cough or a click. */
const LEAST = 0.2;
/** What stays of the silence before a line and after it, in seconds. */
const BEFORE = 0.08;
const AFTER = 0.16;
/** Somebody goes on a moment before or after a pause: the end of the line is in the pause. Seconds. */
const BESIDE = 0.7;
const GAP = 0.1;

/** Hears when the line on screen was said. `letters` is how long it is. */
export class Follower {
	#recent = [];
	#spoken = 0;
	#quiet = 0;
	#letters = 0;
	#paces = [USUAL, USUAL];

	constructor(rate) {
		this.#cut = levelsOf(rate, (level) => this.#hear(level));
	}
	#cut;

	/** Another line is on screen, or the same one again. */
	begin(letters) {
		const spoken = this.#spoken / STEPS;
		// How fast this person reads, from the lines so far.
		if (this.isOver && spoken > LEAST) this.#paces.push(this.#letters / spoken);
		[this.#spoken, this.#quiet, this.#letters] = [0, 0, letters];
	}

	add(samples) {
		this.#cut.add(samples);
		return this.isOver;
	}

	#hear(level) {
		this.#recent.push(level);
		if (this.#recent.length > 10 * STEPS) this.#recent.shift();
		const sorted = Float32Array.from(this.#recent).sort();
		const room = Math.min(sorted[Math.floor(sorted.length * 0.1)], VOICE - 5);
		if (level > VOICE && level > room + 10) [this.#spoken, this.#quiet] = [this.#spoken + 1, 0];
		else this.#quiet++;
	}

	get isOver() {
		const pace = Math.max(SLOWEST, [...this.#paces].sort((a, b) => a - b)[this.#paces.length >> 1]);
		return this.#spoken >= Math.max(LEAST, (SAID * this.#letters) / pace) * STEPS && this.#quiet >= OVER * STEPS;
	}
}

/**
 * The lines of a take: `[[code, from, to]]` in seconds from its beginning, each from its first sound to its last one. A line
 * that began anew has only what came after that, and one in which nothing was said is left out.
 */
export function linesOf(marks, pieces, { parts, from, to, rate, late = 0 }) {
	const levels = [];
	const cut = levelsOf(rate, (level) => levels.push(level));
	for (const some of samplesOf(parts, from, to)) cut.add(some);
	const loud = lineBetween(levels) ?? VOICE;
	const speaks = (i) => levels[i] > loud;
	const end = levels.length;
	/** Into the pause beside this moment, when there is one. */
	const inPause = (at) => {
		const isPause = (i) => {
			for (let k = i; k < i + GAP * STEPS; k++) if (k >= 0 && k < end && speaks(k)) return false;
			return true;
		};
		if (!speaks(at)) return at;
		for (let by = 1; by <= BESIDE * STEPS; by++) {
			if (at - by >= 0 && isPause(at - by - GAP * STEPS)) return at - by - GAP * STEPS;
			if (at + by < end && isPause(at + by)) return at + by;
		}
		return at;
	};
	const places = marks.map(({ ms }) => Math.max(0, Math.min(end, inPause(Math.round(((frameAt(pieces, rate, ms + late * 1000) - from) / rate) * STEPS)))));
	const all = [];
	marks.forEach(({ code, anew }, i) => {
		if (anew) for (let k = all.length - 1; k >= 0; k--) if (all[k][0] === code) all.splice(k, 1);
		if (!code) return;
		let first = Math.min(places[i], end);
		let last = (i + 1 < marks.length ? Math.max(places[i + 1], first) : end) - 1;
		while (first <= last && !speaks(first)) first++;
		while (last >= first && !speaks(last)) last--;
		let count = 0;
		for (let k = first; k <= last; k++) if (speaks(k)) count++;
		if (count < LEAST * STEPS) return;
		const length = (to - from) / rate;
		all.push([code, Math.max(0, places[i] / STEPS, first / STEPS - BEFORE), Math.min(length, (last + 1) / STEPS + AFTER)].map((one) => (typeof one === "number" ? Math.round(one * 1000) / 1000 : one)));
	});
	return all;
}

/**
 * Codes of lines that took much less or much more time than their letters say, beside the others: a pause may have sent
 * the script on too early. `letters(code)` is how long the line is.
 */
export function oddLines(lines, letters) {
	const paces = lines.map(([code, from, to]) => letters(code) / (to - from));
	const usual = [...paces].sort((a, b) => a - b)[paces.length >> 1];
	return lines.length < 4 ? [] : lines.filter(([code], i) => letters(code) >= 12 && (paces[i] > 2 * usual || paces[i] < usual / 2)).map(([code]) => code);
}
