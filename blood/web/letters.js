// Measures letters for the interface: only the browser knows how wide its fonts are, and the
// interface has to know it to cut a text to its box (editor/letters.blood).
import { cssFont } from "./draw/text.js";

const range = (from, count) =>
	String.fromCodePoint(...Array.from({ length: count }, (_, i) => from + i));
/** The letters nearly every text is made of, ASCII and Latin-1, and the others the interface has itself. */
const COMMON = `${range(32, 95)}${range(160, 96)}…›`;

const known = new Set();
const ink = document.createElement("canvas").getContext("2d");
let fonts = [];

/** Sets the fonts to measure, and tells the interface the widths of the common letters. */
export function learnFonts(list, tell) {
	fonts = list;
	known.clear();
	learnLetters(COMMON, tell);
}

/** Tells the interface the widths of the letters it has not seen yet. False when there were none. */
export function learnLetters(text, tell) {
	const fresh = [...new Set(text)].filter((letter) => !known.has(letter));
	if (!fresh.length) return false;
	for (const { face, size } of fonts) {
		ink.font = cssFont(face, size);
		const widths = fresh.map((letter) => ink.measureText(letter).width);
		if (!tell({ kind: "letters", face, size, text: fresh.join(""), widths }))
			console.warn("The interface did not take the letter widths");
	}
	for (const letter of fresh) known.add(letter);
	return true;
}
