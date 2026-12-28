// The shapes of letters, for text in 3D: each is drawn once, large, with the font the text is in, and its outline
// found from that drawing. Kept by what the browser draws, so a font that comes late or is replaced gives new shapes.

import { traceOutlines } from "./trace.js";

/** How large letters are drawn to find their outline, in pixels a font size. */
const DRAWN = 480;
const LONGEST = 4096;
const MARGIN = 3;
const KEPT = 600;
/** Of letters with colours of their own, whose drawings are about a megabyte each. */
const KEPT_PICTURES = 40;

const outlined = new Map();
const pictured = new Map();
let measures = null;

const sized = (font, pixels) => font.replace(/[\d.]+(?:e[+-]?\d+)?px/i, `${pixels}px`);
const tenths = (pixels) => Math.round(pixels * 10);

function prepare(ink, { font, spacing, kerning }, pixels) {
	ink.font = sized(font, pixels);
	ink.textBaseline = "middle";
	ink.textAlign = "left";
	if ("letterSpacing" in ink) ink.letterSpacing = `${spacing * pixels}px`;
	if ("fontKerning" in ink) ink.fontKerning = kerning;
}

/**
 * The name of a letter's shape, which says all that it comes from: `font` is one of a canvas of any size, `spacing` that
 * between the letters of a longer piece in font sizes, `kerning` the canvas's word for it.
 */
export function shapeName(letter) {
	measures ??= new OffscreenCanvas(8, 8).getContext("2d");
	prepare(measures, letter, DRAWN);
	const { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: top, actualBoundingBoxDescent: bottom } = measures.measureText(letter.text);
	return JSON.stringify([letter.text, measures.font, letter.spacing, letter.kerning, ...[left, right, top, bottom, width].map(tenths)]);
}

/**
 * The outlines of a letter by its name, or nothing when it draws nothing: `outlines` in pixels of the drawing, from where
 * the letter's pen starts at the middle of its line (y down); `em`: those pixels in one font size; `picture`: the drawing
 * itself, `{ canvas, x, y }`, for a letter with colours of its own (an emoji), and where its top left corner is.
 */
export function outlinesOf(name) {
	const shape = outlined.get(name) ?? pictured.get(name) ?? drawn(JSON.parse(name));
	const [known, most] = shape.picture ? [pictured, KEPT_PICTURES] : [outlined, KEPT];
	// The last ones asked for are kept. One let go of is drawn again from its name.
	known.delete(name);
	known.set(name, shape);
	for (const old of known.keys()) {
		if (known.size <= most) break;
		known.delete(old);
	}
	return shape.outlines.length ? shape : undefined;
}

function drawn([text, font, spacing, kerning, ...sides]) {
	const [left, right, top, bottom] = sides.map((tenth) => tenth / 10);
	const em = Math.min(DRAWN, (DRAWN * LONGEST) / Math.max(1, left + right, top + bottom));
	const part = em / DRAWN;
	const [x, y] = [Math.ceil(left * part) + MARGIN, Math.ceil(top * part) + MARGIN];
	const [width, height] = [x + Math.ceil(right * part) + MARGIN, y + Math.ceil(bottom * part) + MARGIN];
	if (!(width > 2 * MARGIN && height > 2 * MARGIN)) return { outlines: [], em };
	const canvas = new OffscreenCanvas(width, height);
	const ink = canvas.getContext("2d", { willReadFrequently: true });
	prepare(ink, { font, spacing, kerning }, em);
	ink.fillStyle = "#000000";
	ink.fillText(text, x, y);
	const { data } = ink.getImageData(0, 0, width, height);
	const alpha = new Uint8Array(width * height);
	let colored = 0;
	for (let i = 0; i < alpha.length; i++) {
		alpha[i] = data[i * 4 + 3];
		// Drawn in black, a letter has no colour unless it brings its own.
		if (alpha[i] > 200 && data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] > 90) colored++;
	}
	const outlines = traceOutlines({ data: alpha, width, height }).map((outline) => outline.map((point) => ({ ...point, x: point.x - x, y: point.y - y })));
	return { outlines, em, ...(colored > 20 && { picture: { canvas, x: -x, y: -y } }) };
}
