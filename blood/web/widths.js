// Measures whole texts for the interface. Only the browser knows how wide a text is: letters join
// (Arabic, Hindi), change with their neighbours, or are several code points (emoji). The interface
// marks the texts whose box depends on their width (`say` in editor/text.blood) and
// takes a guess until it hears the answer here (editor/widths.blood).
import { cssFont } from "./draw/text.js";

const DIGITS = "0123456789";
const known = new Set();
const ink = document.createElement("canvas").getContext("2d");

/** A new window of the interface has heard no width yet. */
export function forgetWidths() {
	known.clear();
}

/** How wide a time of this form is at most: every digit as the widest of the font. */
function widthOfTime(form) {
	const width = (text) => ink.measureText(text).width;
	const widest = [...DIGITS].reduce((a, b) => (width(b) > width(a) ? b : a));
	return width(form.replace(/\d/g, widest));
}

/** Tells the interface the widths of marked texts it has not heard yet. False when there were none. */
export function learnWidths(runs, tell) {
	const fresh = new Map();
	for (const { measured, timed, face, size, text } of runs) {
		if (!measured && !timed) continue;
		// Times come and go while the ruler moves: one answer is for every time with as many
		// digits, under the same time with zeros (`Editor.wide_time`).
		const asked = timed ? text.replace(/\d/g, "0") : text;
		const font = `${face}/${size}`;
		const key = `${font}/${timed ? "time" : "text"}/${asked}`;
		if (known.has(key)) continue;
		known.add(key);
		if (!fresh.has(font))
			fresh.set(font, { face, size, texts: [], widths: [] });
		const list = fresh.get(font);
		ink.font = cssFont(face, size);
		list.texts.push(asked);
		list.widths.push(timed ? widthOfTime(asked) : ink.measureText(asked).width);
	}
	for (const news of fresh.values())
		if (!tell({ kind: "widths", ...news }))
			console.warn("The interface did not take the text widths");
	return fresh.size > 0;
}
