// Goes after one thing through a film. The follower looks at a picture together with what it remembers: the look at which
// the thing was picked, and the last few. Each remembered look is a short text of numbers the model made of it, and one
// pointer to the thing. The graphs do the seeing; what is remembered, and in which order, is worked out here
// (as in EdgeTAM by Meta).
import { AGES, NOTHING_YET } from "./numbers.js";

/** Pixels a side of what the follower sees, and of the shape it answers. */
export const SEEN = 1024;
export const SHAPE = 256;
/** It remembers the pick and so many looks before this one. */
const REMEMBERED = 6;
const POINTERS = 16;
/** One look is so many rows of so many numbers, one pointer is cut into rows as wide. */
const ROWS = 512;
const WIDE = 64;
const CELLS = 64;
const DEEP = 256;
/** A shape is kept in one byte for each pixel, in steps of an eighth. */
const STEP = 8;

/** What the pictures the model learned from were like: the middle and the spread of red, green and blue. */
const MIDDLE = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

/** The colours of a picture of 1024 by 1024, red, green, blue and one more byte for each pixel, as the model takes them. */
export function asSeen(colours) {
	const n = SEEN * SEEN;
	const out = new Float32Array(3 * n);
	for (let k = 0; k < 3; k++) for (let i = 0, at = k; i < n; i++, at += 4) out[k * n + i] = (colours[at] / 255 - MIDDLE[k]) / SPREAD[k];
	return out;
}

/** From one plane for each number to all numbers of a cell together, and back. */
export function cellsFirst(planes) {
	const n = CELLS * CELLS;
	const out = new Float32Array(planes.length);
	for (let k = 0; k < DEEP; k++) for (let i = 0; i < n; i++) out[i * DEEP + k] = planes[k * n + i];
	return out;
}
export function planesFirst(cells) {
	const n = CELLS * CELLS;
	const out = new Float32Array(cells.length);
	for (let k = 0; k < DEEP; k++) for (let i = 0; i < n; i++) out[k * n + i] = cells[i * DEEP + k];
	return out;
}

/** What of the past goes with the next look: `rows` and `places` of the looks, `pointers` of the thing. */
export function remembered(picked, before) {
	const looks = [[picked, 0], ...before.slice(-REMEMBERED).map((one, i, all) => [one, all.length - i])];
	const rows = new Float32Array(looks.length * ROWS * WIDE);
	const places = new Float32Array(rows.length);
	looks.forEach(([one, age], n) => {
		rows.set(one.rows, n * ROWS * WIDE);
		// The pick has no age: it takes the last row of the table.
		const row = ((age + 6) % 7) * WIDE;
		for (let i = 0; i < ROWS * WIDE; i++) places[n * ROWS * WIDE + i] = one.places[i] + AGES[row + (i % WIDE)];
	});
	const pointed = [picked, ...before.slice(-(POINTERS - 1)).reverse()];
	const pointers = new Float32Array(pointed.length * DEEP);
	pointed.forEach(({ pointer }, n) => pointers.set(pointer, n * DEEP));
	return { rows, places, pointers };
}

/** The shape the model answers, in one byte for each pixel; over 0 is the thing. */
export function packed(scores) {
	const out = new Int8Array(scores.length);
	for (let i = 0; i < out.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round(scores[i] * STEP)));
	return out;
}

/** One of the thing's own ways through the film: forwards or backwards from the pick. */
export class Way {
	#graphs;
	#picked;
	#before = [];

	/** `graphs` has `see`, `decide`, `recall` and `remember` (models.js), `picked` is what `pick` answered. */
	constructor(graphs, picked) {
		this.#graphs = graphs;
		this.#picked = picked;
	}

	/** The thing in the next picture: `{ shape, sure }`, `sure` over 0 when it is there. */
	async next(colours) {
		const graphs = this.#graphs;
		const seen = await graphs.see(asSeen(colours));
		try {
			const told = await graphs.recall(seen, remembered(this.#picked, this.#before));
			const found = await graphs.decide(seen, planesFirst(told), [[0, 0, -1]]);
			this.#before.push({ ...(await graphs.remember(seen, found.large, false)), pointer: found.pointer });
			if (this.#before.length >= POINTERS) this.#before.shift();
			return { shape: packed(found.scores), sure: found.sure };
		} finally {
			seen.close();
		}
	}
}

/** The thing in `box` (shares of the picture): `{ shape, sure, rows, places, pointer }`, from which a `Way` begins. */
export async function pick(graphs, colours, { left, top, width, height }) {
	const seen = await graphs.see(asSeen(colours));
	try {
		const first = Float32Array.from(seen.deep);
		for (let k = 0, i = 0; k < DEEP; k++) for (let n = 0; n < CELLS * CELLS; n++, i++) first[i] += NOTHING_YET[k];
		// The two corners of the box, each a point of its own kind.
		const found = await graphs.decide(seen, first, [[left * SEEN, top * SEEN, 2], [(left + width) * SEEN, (top + height) * SEEN, 3]]);
		return { shape: packed(found.scores), sure: found.sure, ...(await graphs.remember(seen, found.large, true)), pointer: found.pointer };
	} finally {
		seen.close();
	}
}

/** The two looks around a moment, and how far it is from the first to the second. `looks` are in the order of time. */
export function around(looks, time) {
	let [from, to] = [0, looks.length - 1];
	if (time <= looks[0].time) return [looks[0], looks[0], 0];
	if (time >= looks[to].time) return [looks[to], looks[to], 0];
	while (to - from > 1) {
		const middle = (from + to) >> 1;
		if (looks[middle].time <= time) from = middle;
		else to = middle;
	}
	return [looks[from], looks[to], (time - looks[from].time) / (looks[to].time - looks[from].time)];
}

/** The shape at a moment, straight between the two looks around it, as the model's scores. */
export function shapeAt(looks, time) {
	const [a, b, share] = around(looks, time);
	const out = new Float32Array(SHAPE * SHAPE);
	for (let i = 0; i < out.length; i++) out[i] = (a.shape[i] + (b.shape[i] - a.shape[i]) * share) / STEP;
	return out;
}

/** The box around the shape in shares of the picture, or null where the thing is not. */
export function boxOf(shape) {
	let [left, top, right, bottom] = [SHAPE, SHAPE, 0, 0];
	for (let y = 0, i = 0; y < SHAPE; y++)
		for (let x = 0; x < SHAPE; x++, i++) {
			if (shape[i] <= 0) continue;
			if (x < left) left = x;
			if (x >= right) right = x + 1;
			if (y < top) top = y;
			bottom = y + 1;
		}
	return right > left ? { left: left / SHAPE, top: top / SHAPE, width: (right - left) / SHAPE, height: (bottom - top) / SHAPE } : null;
}

/** How likely each pixel of a mask of `width` by `height` that shows `view` of the picture is the thing, 0 to 255. */
export function spread(scores, view, picture, width, height, { middle = 0, reach = 2 } = {}) {
	const out = new Uint8Array(width * height);
	const at = (x, y) => scores[Math.max(0, Math.min(SHAPE - 1, y)) * SHAPE + Math.max(0, Math.min(SHAPE - 1, x))];
	for (let y = 0, i = 0; y < height; y++) {
		const inPicture = (view.top + ((y + 0.5) * view.height) / height) / picture.height;
		const v = inPicture * SHAPE - 0.5;
		const t = Math.floor(v);
		const q = v - t;
		for (let x = 0; x < width; x++, i++) {
			const across = (view.left + ((x + 0.5) * view.width) / width) / picture.width;
			if (across < 0 || across > 1 || inPicture < 0 || inPicture > 1) continue;
			const u = across * SHAPE - 0.5;
			const l = Math.floor(u);
			const p = u - l;
			const score = (at(l, t) * (1 - p) + at(l + 1, t) * p) * (1 - q) + (at(l, t + 1) * (1 - p) + at(l + 1, t + 1) * p) * q;
			out[i] = Math.round(255 * Math.max(0, Math.min(1, 0.5 + (score - middle) / (2 * reach))));
		}
	}
	return out;
}

/**
 * The fine mask of all drawn characters, only where the followed one is: a little past its shape everything goes, for the
 * shape is rough and hair reaches out of it. In place.
 */
export function onlyFollowed(mask, scores, view, picture) {
	const allowed = spread(scores, view, picture, mask.width, mask.height, { middle: -1.5, reach: 1.5 });
	const { data } = mask;
	for (let i = 0; i < data.length; i++) data[i] = Math.min(data[i], allowed[i]);
	return mask;
}

/** How much of the followed shape the fine mask has, 0 to 1; null where the thing is not. */
export function shareOf(mask, scores, view, picture) {
	const there = spread(scores, view, picture, mask.width, mask.height);
	let [all, both] = [0, 0];
	for (let i = 0; i < there.length; i++) {
		if (there[i] <= 127) continue;
		all++;
		if (mask.data[i] > 127) both++;
	}
	return all > 8 ? both / all : null;
}

/** The thing is a drawn character when the fine mask has so much of it, at the pick and at each of a few moments. */
const DRAWN = 0.7;
export const isDrawn = (shares) => {
	const seen = shares.filter((share) => share !== null);
	return seen.length > 0 && shares[0] !== null && seen.every((share) => share >= DRAWN);
};
/** With less than this of the shape the fine model has lost it in that picture. */
export const LOST = 0.2;

/** So many moments besides the pick are looked at to see whether the thing is drawn. */
export function momentsOf(from, to, count = 10) {
	return [...Array(count)].map((_, i) => from + ((to - from) * (i + 0.5)) / count);
}
