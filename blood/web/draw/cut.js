// Cuts the texts of the canvas to their boxes, with "…". The interface makes the box as wide as the
// whole text or as the room there is (`say` in editor/text.blood); the browser measures, always a
// whole text, so letters that join or are made of several code points are never cut apart.
import { onLetters } from "../letters/letters.js";
import { cssFont } from "./text.js";

/** Texts remembered at most. A project with more names starts over. */
const MOST = 4000;
/** The box has a point more than the text, see `Editor.wide`. */
const SPARE = 1;

const ink = document.createElement("canvas").getContext("2d");
const parts = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const fonts = new Map();
/** For a font and a text: how wide it is whole, and cut after each number of its parts. */
const seen = new Map();
onLetters(() => fonts.clear());

function fontOf(face, size) {
	const key = `${face}/${size}`;
	if (!fonts.has(key)) fonts.set(key, cssFont(face, size));
	return fonts.get(key);
}

function width(font, text) {
	ink.font = font;
	return ink.measureText(text).width;
}

/** `text`, or as much of it as fits in `room` points with "…" behind it, or nothing. */
export function fit(face, size, text, room) {
	const font = fontOf(face, size);
	const key = `${font}\n${text}`;
	let known = seen.get(key);
	if (!known) {
		if (seen.size >= MOST) seen.clear();
		known = { whole: width(font, text), list: null, cuts: new Map() };
		seen.set(key, known);
	}
	if (known.whole <= room) return text;
	known.list ??= Array.from(parts.segment(text), (part) => part.segment);
	const cut = (count) =>
		`${known.list.slice(0, count).join("").trimEnd()}…`;
	const wide = (count) => {
		if (!known.cuts.has(count)) known.cuts.set(count, width(font, cut(count)));
		return known.cuts.get(count);
	};
	if (wide(0) > room) return "";
	// The most parts that fit: more of them is never narrower.
	let [fits, over] = [0, known.list.length];
	while (over - fits > 1) {
		const middle = (fits + over) >> 1;
		if (wide(middle) <= room) fits = middle;
		else over = middle;
	}
	return cut(fits);
}

/** Cuts the texts of a frame that the interface asked the width of. The page's own cut themselves. */
export function cutTexts(runs) {
	for (const run of runs) {
		if (!run.measured) continue;
		run.text = fit(run.face, run.size, run.text, run.w - SPARE + 0.01);
	}
}
