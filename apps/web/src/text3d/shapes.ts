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

type Known = LetterToTrace & { box: { left: number; right: number; top: number; bottom: number }; shape?: LetterOutlines };
const known = new Map<string, Known>();

const sized = (font: string, pixels: number) => font.replace(/[\d.]+(?:e[+-]?\d+)?px/i, `${pixels}px`);
function prepare(ctx: TextCanvasContext, { font, spacing, kerning }: LetterToTrace, pixels: number): void {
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
	const key = JSON.stringify([letter.text, ctx.font, letter.spacing, letter.kerning, ...[width, left, right, top, bottom].map((size) => Math.round(size * 10))]);
	const one = known.get(key) ?? { ...letter, box: { left, right, top, bottom } };
	// The last ones used are kept.
	known.delete(key);
	known.set(key, one);
	for (const old of known.keys()) {
		if (known.size <= KEPT) break;
		known.delete(old);
	}
	return key;
}

/** The outlines of a letter named by `letterShape`; undefined when it draws nothing. */
export function letterOutlines(key: string): LetterOutlines | undefined {
	const letter = known.get(key);
	if (!letter) return undefined;
	letter.shape ??= drawn(letter);
	return letter.shape.outlines.length ? letter.shape : undefined;
}

function drawn(letter: Known): LetterOutlines {
	const { box, text } = letter;
	const em = Math.min(DRAWN, (DRAWN * LONGEST) / Math.max(1, box.left + box.right, box.top + box.bottom));
	const part = em / DRAWN;
	const [x, y] = [Math.ceil(box.left * part) + MARGIN, Math.ceil(box.top * part) + MARGIN];
	const [width, height] = [x + Math.ceil(box.right * part) + MARGIN, y + Math.ceil(box.bottom * part) + MARGIN];
	if (!(width > 2 * MARGIN && height > 2 * MARGIN)) return { outlines: [], em };
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("Could not create a canvas for a letter");
	prepare(ctx, letter, em);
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
export const releaseLetterShapes = (): void => known.clear();
