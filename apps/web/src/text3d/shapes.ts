// The shapes of letters, for text in 3D: each is drawn once, large, with the font the text is in, and its
// outline found from that drawing. Kept by what the browser draws, so a font that loads late or is replaced
// gives new shapes.
import type { TextCanvasContext } from "@/text/layout";
import { traceOutlines, type Outline } from "./trace";

/** How large letters are drawn to find their outline, in pixels a font size. */
const DRAWN = 480;
const LONGEST = 4096;
const MARGIN = 3;
const KEPT = 600;
/** Of letters with colors of their own, whose drawings are about a megabyte each. */
const KEPT_PICTURES = 40;

export type LetterOutlines = {
	/** In pixels of the drawing, from where the letter's pen starts, at the middle of its line (y down). */
	outlines: Outline[];
	/** Those pixels in one font size. */
	em: number;
	/** The drawing itself, for a letter with colors of its own (an emoji), and where its top left corner is. */
	picture?: { canvas: OffscreenCanvas; x: number; y: number };
};
/** A letter to draw: `font` a canvas font of any size, `spacing` between the letters of a longer piece in font sizes. */
export type LetterToTrace = { font: string; text: string; spacing: number; kerning: boolean };

/** Everything a letter's shape comes from, as `letterShape` names it: how far it is drawn is in tenths of a pixel. */
type Named = [text: string, font: string, spacing: number, kerning: boolean, left: number, right: number, top: number, bottom: number, width: number];
const outlined = new Map<string, LetterOutlines>();
const pictured = new Map<string, LetterOutlines>();

const sized = (font: string, pixels: number) => font.replace(/[\d.]+(?:e[+-]?\d+)?px/i, `${pixels}px`);
function prepare(ctx: TextCanvasContext, { font, spacing, kerning }: Omit<LetterToTrace, "text">, pixels: number): void {
	ctx.font = sized(font, pixels);
	ctx.textBaseline = "middle";
	ctx.textAlign = "left";
	if ("letterSpacing" in ctx) (ctx as { letterSpacing: string }).letterSpacing = `${spacing * pixels}px`;
	if ("fontKerning" in ctx) (ctx as { fontKerning: string }).fontKerning = kerning ? "normal" : "none";
}

/** The name of a letter's shape, to ask for its outlines with. `ctx` measures; its font is left changed. */
export function letterShape(ctx: TextCanvasContext, letter: LetterToTrace): string {
	prepare(ctx, letter, DRAWN);
	const { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: top, actualBoundingBoxDescent: bottom } = ctx.measureText(letter.text);
	const named: Named = [letter.text, ctx.font, letter.spacing, letter.kerning, tenths(left), tenths(right), tenths(top), tenths(bottom), tenths(width)];
	return JSON.stringify(named);
}
const tenths = (pixels: number) => Math.round(pixels * 10);

/** The outlines of a letter named by `letterShape`; undefined when it draws nothing. */
export function letterOutlines(key: string): LetterOutlines | undefined {
	const shape = outlined.get(key) ?? pictured.get(key) ?? drawn(JSON.parse(key) as Named);
	const [known, most] = shape.picture ? [pictured, KEPT_PICTURES] : [outlined, KEPT];
	// The last ones asked for are kept. One let go of is drawn again from its name.
	known.delete(key);
	known.set(key, shape);
	for (const old of known.keys()) {
		if (known.size <= most) break;
		known.delete(old);
	}
	return shape.outlines.length ? shape : undefined;
}

function drawn([text, font, spacing, kerning, ...sides]: Named): LetterOutlines {
	const [left, right, top, bottom] = sides.map((tenth) => tenth / 10);
	const box = { left, right, top, bottom };
	const em = Math.min(DRAWN, (DRAWN * LONGEST) / Math.max(1, box.left + box.right, box.top + box.bottom));
	const part = em / DRAWN;
	const [x, y] = [Math.ceil(box.left * part) + MARGIN, Math.ceil(box.top * part) + MARGIN];
	const [width, height] = [x + Math.ceil(box.right * part) + MARGIN, y + Math.ceil(box.bottom * part) + MARGIN];
	if (!(width > 2 * MARGIN && height > 2 * MARGIN)) return { outlines: [], em };
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("Could not create a canvas for a letter");
	prepare(ctx, { font, spacing, kerning }, em);
	ctx.fillStyle = "#000000";
	ctx.fillText(text, x, y);
	const { data } = ctx.getImageData(0, 0, width, height);
	const alpha = new Uint8Array(width * height);
	let colored = 0;
	for (let i = 0; i < alpha.length; i++) {
		alpha[i] = data[i * 4 + 3];
		// Drawn in black, a letter has no color unless it brings its own.
		if (alpha[i] > 200 && data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] > 90) colored++;
	}
	const outlines = traceOutlines({ data: alpha, width, height }).map((outline) => outline.map((point) => ({ ...point, x: point.x - x, y: point.y - y })));
	return { outlines, em, ...(colored > 20 && { picture: { canvas, x: -x, y: -y } }) };
}

/** Lets go of every letter kept (for a closed project). */
export function releaseLetterShapes(): void {
	outlined.clear();
	pictured.clear();
}
