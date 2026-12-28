// The files that are open in the page. The interface knows each one by its number, name, length and
// row of small pictures (`Media` in editor/timeline.blood).
import { pictures } from "./draw/pictures.js";

const SMALL_W = 128;
const SMALL_H = 72;
const files = new Map();
let nextFile = 1;
let nextPicture = 1;

export const media = {
	/** `{ info, small, paint?, video? }` of an open file. */
	get: (id) => files.get(id),
	all: () => [...files.values()],
	/**
	 * Adds a file and answers its `info`, which is what the interface gets. It shows in the preview
	 * as a `video` element, or as what `paint(ink, width, height, ms)` draws.
	 */
	add(name, length, small, { video, paint }) {
		const len = Math.max(1, Math.round(length));
		const info = {
			id: nextFile++,
			name,
			len,
			first: nextPicture,
			count: small.length,
		};
		for (const picture of small) pictures.set(nextPicture++, picture);
		files.set(info.id, { info, small, video, paint });
		return info;
	},
};

const canvas = (options) => {
	const made = document.createElement("canvas");
	made.width = SMALL_W;
	made.height = SMALL_H;
	return made.getContext("2d", options);
};
const scratch = canvas();

/**
 * A small picture of whatever `paint` draws. It is kept in main memory, so that it is still there
 * after the graphics card was lost; only the scaling down is done by the card.
 */
export function smallPicture(paint) {
	scratch.clearRect(0, 0, SMALL_W, SMALL_H);
	paint(scratch, SMALL_W, SMALL_H);
	const kept = canvas({ willReadFrequently: true });
	kept.drawImage(scratch.canvas, 0, 0);
	return kept.canvas;
}

/** Draws a picture so that it fills the whole box, and cuts what sticks out. */
export function cover(ink, w, h, source, sourceW, sourceH) {
	const scale = Math.max(w / sourceW, h / sourceH);
	const wide = sourceW * scale;
	const high = sourceH * scale;
	ink.drawImage(source, (w - wide) / 2, (h - high) / 2, wide, high);
}
