// One picture of a file, very small, with its colors, as the text that messages take in "colors" when they
// answered with `"needs":["colors"]` (picture/small.blood). What the colors say is worked out there.
import { smallSize } from "./small.js";

/** The text of a picture of at most 64 points a side. `data` has red, green, blue and alpha of each point, a byte each. */
export function colorsText({ width, height, data }) {
	let bytes = "";
	for (let i = 0; i < width * height * 4; i += 4) bytes += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
	return `c1:${width}:${height}:${btoa(bytes)}`;
}

/** The same in a page. `draw(ink, width, height)` draws the whole picture into that box; `width` and `height` are its size, `size` the most points a side. */
export function colorsOf(draw, width, height, size = 64) {
	const [across, down] = smallSize(width, height, size);
	const ink = new OffscreenCanvas(across, down).getContext("2d", { willReadFrequently: true });
	ink.imageSmoothingQuality = "high";
	draw(ink, across, down);
	return colorsText(ink.getImageData(0, 0, across, down));
}
