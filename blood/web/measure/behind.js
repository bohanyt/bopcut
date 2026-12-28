// What is behind somebody who goes by: the picture that a place shows most of the time, while the camera stands still.
// Shared by the worker of a page (`behind-worker.js`) and by the server (`server/behind-worker.js`), which have the pictures.

import { Shake } from "./shake.js";
import { shrunk, smallSize } from "./small.js";

/** So many pictures are looked at. */
const PICTURES = 25;
/** A short part is looked at with so many seconds before and after it, or as many as make it this long. */
const AROUND = 12;
/** The picture is no larger than this on its longer side, and compared at this size. */
const LARGEST = 1920;
const COMPARED = 480;
/** The camera stood still when the picture moved by less than this share of its width. */
const STILL = 0.0015;
/** So many of the pictures may have moved. */
const MOVED = 0.2;
/** A plain picture has nothing to hold on to. It is the same place when it is as bright, in steps of light. */
const ALIKE = 4;

/** How large the picture of what is behind is, for a film of `width` by `height`. */
export const plateSize = (width, height) => smallSize(width, height, LARGEST);

/**
 * The moments that are looked at for the part `from` to `to` of a film from `first` to `end`, in seconds:
 * `[{ time, isOwn }]`. Those that are not its own lie beside the part.
 */
export function momentsIn({ from, to }, { first = 0, end }) {
	const [a, b] = [Math.max(first, Math.min(from ?? first, end)), Math.min(end, Math.max(to ?? end, first))];
	if (!(b >= a) || !(end > first)) throw Error("There is nothing to look at: the file has no picture at that time.");
	const more = Math.max(0, Math.min(AROUND, (2 * AROUND - (b - a)) / 2));
	const [start, stop] = [Math.max(first, a - more), Math.min(end, b + more)];
	const step = (stop - start) / PICTURES;
	const times = Array.from({ length: PICTURES }, (_, i) => start + (i + 0.5) * step);
	const moments = times.map((time) => ({ time, isOwn: time >= a && time <= b }));
	// A part between two of these moments has its own middle.
	if (!moments.some((one) => one.isOwn)) moments.push({ time: (a + b) / 2, isOwn: true });
	return moments.sort((one, other) => one.time - other.time);
}

/** Takes the pictures in the order of their time, and makes one of them. */
export class Behind {
	#width;
	#height;
	#pictures = [];

	constructor(width, height) {
		[this.#width, this.#height] = [width, height];
	}

	/** `rgba` is a picture of `width` by `height`, four bytes a point. `isOwn`: it lies in the part itself. */
	add(rgba, isOwn = true) {
		const [across, down] = [this.#width, this.#height];
		const colours = new Uint8Array(across * down * 3);
		const light = new Float32Array(across * down);
		for (let i = 0, from = 0, to = 0; i < light.length; i++, from += 4, to += 3) {
			const [red, green, blue] = [rgba[from], rgba[from + 1], rgba[from + 2]];
			colours[to] = red;
			colours[to + 1] = green;
			colours[to + 2] = blue;
			light[i] = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
		}
		const [width, height] = smallSize(across, down, COMPARED);
		this.#pictures.push({ colours, isOwn, small: { width, height, data: shrunk(light, { stride: across, across, down }, width, height) } });
	}

	/** `{ data, isSteady }`: the picture, four bytes a point, and whether the camera stood still. */
	made() {
		const own = this.#pictures.flatMap((one, i) => (one.isOwn ? [i] : []));
		const middle = this.#pictures[own[own.length >> 1]].small;
		const isStill = this.#pictures.map(({ small }) => small === middle || isSamePlace(middle, small));
		// Beside the part only what is still the same place: up to the next scene, or to where the camera moves.
		let [first, last] = [own[0], own.at(-1)];
		while (first > 0 && isStill[first - 1]) first--;
		while (last < isStill.length - 1 && isStill[last + 1]) last++;
		const used = this.#pictures.slice(first, last + 1);
		const moved = own.filter((i) => !isStill[i]).length;
		return { data: middleOf(used.map((one) => one.colours), this.#width * this.#height), isSteady: moved <= MOVED * own.length };
	}
}

/** Whether two pictures show one place from one place. Who walks in them doesn't count. */
export function isSamePlace(one, other) {
	const shake = new Shake();
	shake.next(one);
	const { x, y, turn, scale, sure } = shake.next(other);
	const { width, height } = one;
	if (sure > 0) return Math.hypot(x, y) + (Math.abs(scale - 1) + (Math.abs(turn) * Math.PI) / 180) * (Math.hypot(width, height) / 2) <= STILL * width;
	const off = Float32Array.from(one.data, (light, i) => Math.abs(light - other.data[i])).sort();
	return off[off.length >> 1] < ALIKE;
}

/** For each point the middle one of all its reds, of its greens and of its blues. */
function middleOf(pictures, points) {
	const out = new Uint8ClampedArray(points * 4);
	const many = pictures.length;
	const row = new Uint8Array(many);
	for (let i = 0, from = 0, to = 0; i < points; i++, to += 4) {
		for (let c = 0; c < 3; c++, from++) {
			for (let n = 0; n < many; n++) {
				const light = pictures[n][from];
				let at = n;
				for (; at > 0 && row[at - 1] > light; at--) row[at] = row[at - 1];
				row[at] = light;
			}
			out[to + c] = many % 2 ? row[many >> 1] : (row[many / 2 - 1] + row[many / 2]) / 2;
		}
		out[to + 3] = 255;
	}
	return out;
}
