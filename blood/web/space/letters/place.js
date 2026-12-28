// What a text in 3D shows at a moment: its letters where the flat text has them (`standing` of web/sources/text.js), and
// its settings, `text3d.…`. Without three.js.

import { unitsPerPixel } from "../scene.js";
import { shapeName } from "./shapes.js";

const share = (value, usual, most = Infinity) => Math.min(most, Math.max(0, Number.isFinite(value) ? value : usual)) / 100;
/** A colour without its opacity: letters are solid. A gradient is no colour of one. */
const solid = (value, otherwise) => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? value.slice(0, 7) : otherwise);

/** For `newText`: places in pixels of the frame from the middle of the text, y down. Sizes come in font sizes and shares of 1. */
export function lettersOf(values, { size, spacing, letters, words }, frameHeight) {
	return {
		letters: letters.map(({ text, font, kerning, x, y, width, word, narrow, grow, drop }) => ({
			// Only a piece of several letters has a gap between them.
			shape: shapeName({ text, font, kerning, spacing: text.length > 2 ? spacing / size : 0 }),
			x,
			y,
			middle: x + width / 2,
			word,
			narrow,
			grow,
			drop,
		})),
		words,
		size,
		depth: share(values["text3d.depth"], 25) * size,
		edge: share(values["text3d.edge"], 2, 50),
		round: values["text3d.edgeShape"] !== "straight",
		front: solid(values.color, "#ffffff"),
		side: solid(values["text3d.sideColor"], "#8f96a8"),
		shine: share(values["text3d.shine"], 30, 100),
		metal: share(values["text3d.metal"], 0, 100),
		unit: unitsPerPixel(frameHeight),
	};
}
