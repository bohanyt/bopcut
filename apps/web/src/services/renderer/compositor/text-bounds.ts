import type { Transform } from "@/rendering";

export type PixelBounds = { x: number; y: number; width: number; height: number };

/**
 * The part of the output, in whole output pixels, that a text can draw on. It is the text's measured box
 * (glyphs, strokes, shadow and background), with a margin of one font size for glyphs drawn past it
 * (italic and swash overhangs, accents, a line height under 1), placed, scaled and rotated like the text,
 * and cut to the output (or to `within`). `null` when none of it is there. A layer this size draws the same
 * pixels as one the size of the output, with far fewer pixels to draw, upload and blend.
 */
export function textOutputBounds({
	rect,
	fontSize,
	transform,
	center,
	canvas,
	output,
	within = { left: 0, top: 0, ...output },
}: {
	/** The measured box, around the text's anchor, in canvas pixels before the text's transform. */
	rect: { left: number; top: number; width: number; height: number };
	/** The font size in canvas pixels, before the text's transform. */
	fontSize: number;
	transform: Transform;
	center: { x: number; y: number };
	canvas: { width: number; height: number };
	output: { width: number; height: number };
	/** The part of the output (or around it) it is needed on, when that is not just the output. */
	within?: { left: number; top: number; width: number; height: number };
}): PixelBounds | null {
	const whole = { x: within.left, y: within.top, width: within.width, height: within.height };
	const margin = Math.max(0, fontSize) + 2;
	const left = rect.left - margin;
	const top = rect.top - margin;
	const right = rect.left + rect.width + margin;
	const bottom = rect.top + rect.height + margin;
	const angle = (transform.rotate * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const toOutputX = output.width / canvas.width;
	const toOutputY = output.height / canvas.height;
	// The text is scaled, then turned, then moved to its position (see renderTextToContext).
	const corners = [
		[left, top],
		[right, top],
		[right, bottom],
		[left, bottom],
	].map(([x, y]) => [x * transform.scaleX, y * transform.scaleY]).map(([x, y]) => ({
		x: (center.x + transform.position.x + cos * x - sin * y) * toOutputX,
		y: (center.y + transform.position.y + sin * x + cos * y) * toOutputY,
	}));
	if (corners.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return whole;
	const x0 = Math.max(whole.x, Math.floor(Math.min(...corners.map(({ x }) => x))));
	const y0 = Math.max(whole.y, Math.floor(Math.min(...corners.map(({ y }) => y))));
	const x1 = Math.min(whole.x + whole.width, Math.ceil(Math.max(...corners.map(({ x }) => x))));
	const y1 = Math.min(whole.y + whole.height, Math.ceil(Math.max(...corners.map(({ y }) => y))));
	if (x1 <= x0 || y1 <= y0) return null;
	return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
