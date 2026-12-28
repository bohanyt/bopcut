// The masks of a film in the order of time: each look is compared with the one before and the one after it before it is
// given out, and the pictures between two looks get what lies between.
import { between, moved, steady } from "./shape.js";

const isOne = (a, b) => a.width === b.width && a.height === b.height && ["left", "top", "width", "height"].every((key) => a.view[key] === b.view[key]);
/** The mask `a` in the view of `b`. */
export const asIn = (a, b) => (isOne(a, b) ? a : { ...moved(a, a.view, b.view, b.width, b.height), view: b.view });

export class Line {
	#give;
	#looks = [];
	#isBegun = false;

	/** `give({ time, seconds }, mask)` is called for every picture, in their order. */
	constructor(give) {
		this.#give = give;
	}

	/** The next picture, with its mask (`{ data, width, height, view }`), or without one when nobody looked at it. */
	async add(one, mask = null) {
		if (!mask) return this.#looks.at(-1).after.push(one);
		this.#looks.push({ one, mask, after: [] });
		if (this.#looks.length < 3) return;
		const [a, b, c] = this.#looks;
		steady(asIn(a.mask, b.mask), b.mask, asIn(c.mask, b.mask));
		await this.#step();
	}

	/** Gives out what comes up to the second look, and lets go of the first. */
	async #step() {
		const [a, b] = this.#looks;
		await this.#first(a);
		const from = a.after.length ? asIn(a.mask, b.mask) : null;
		for (const one of a.after) await this.#give(one, { ...between(from, b.mask, (one.time - a.one.time) / (b.one.time - a.one.time)), view: b.mask.view });
		await this.#give(b.one, b.mask);
		this.#looks.shift();
	}

	async #first(a) {
		if (this.#isBegun) return;
		this.#isBegun = true;
		await this.#give(a.one, a.mask);
	}

	/** Nothing comes any more. */
	async end() {
		while (this.#looks.length > 1) await this.#step();
		const [last] = this.#looks;
		if (!last) return;
		await this.#first(last);
		for (const one of last.after) await this.#give(one, last.mask);
	}
}
