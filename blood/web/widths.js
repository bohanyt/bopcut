// Measures whole texts for the interface. Only the browser knows how wide a text is: letters join
// (Arabic, Hindi), change with their neighbours, or are several code points (emoji). The interface
// marks the texts whose box depends on their width (`write` in editor/text.blood) and takes a guess
// until it hears the answer here (editor/widths.blood).
import { cssFont } from "./draw/text.js";

const known = new Set();
const ink = document.createElement("canvas").getContext("2d");

/** Tells the interface the widths of marked texts it has not heard yet. False when there were none. */
export function learnWidths(runs, tell) {
	const fresh = new Map();
	for (const { measured, face, size, text } of runs) {
		if (!measured) continue;
		const font = `${face}/${size}`;
		const key = `${font}/${text}`;
		if (known.has(key)) continue;
		known.add(key);
		if (!fresh.has(font)) fresh.set(font, { face, size, texts: [] });
		fresh.get(font).texts.push(text);
	}
	for (const { face, size, texts } of fresh.values()) {
		ink.font = cssFont(face, size);
		const widths = texts.map((text) => ink.measureText(text).width);
		if (!tell({ kind: "widths", face, size, texts, widths }))
			console.warn("The interface did not take the text widths");
	}
	return fresh.size > 0;
}
