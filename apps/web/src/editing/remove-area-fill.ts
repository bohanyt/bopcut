// Taking a still area out of a picture: the ways to fill it, where it can be, and how each way looks
// (drawn in the Remove a logo or text dialog). The file itself is made by FFmpeg: agent/remove-area.

/**
 * `delogo` fills the area from the pixels around it, `background` with the same place at other moments (a video
 * whose camera stands still), `blur` blurs it and `pixelate` turns it into squares.
 */
export const REMOVE_FILLS = ["delogo", "background", "blur", "pixelate"] as const;
export type RemoveFill = (typeof REMOVE_FILLS)[number];
export const isRemoveFill = (value: unknown): value is RemoveFill => REMOVE_FILLS.includes(value as RemoveFill);
/** For messages that list them. */
export const FILL_NAMES = "delogo, background, blur or pixelate";
/** The smallest area a side, in pixels: smaller ones are too small to fill or blur. */
export const MIN_AREA_SIDE = 4;

/** A rectangle in pixels of the shown picture: its top-left corner and its size. */
export type RemoveArea = { x: number; y: number; width: number; height: number };

/**
 * How strong each way is for an area whose smaller side is `smaller` pixels: the blur's sigma and the squares'
 * side. A quarter of it, so a line of text that fills the area cannot be read any more.
 */
export const blurOf = (smaller: number) => Math.max(2, Math.round(smaller / 4));
export const squaresOf = (smaller: number) => Math.max(4, Math.round(smaller / 4));

/**
 * The part of `area` inside a picture of `width`×`height`, widened to even pixels (so a picture with
 * half-size colour planes lines up), or null when too little of it is inside. delogo needs a pixel of picture on
 * each side to fill from, so its area stays one pixel (here two) off the edges.
 */
export function fitArea(area: RemoveArea, width: number, height: number, fill: RemoveFill): RemoveArea | null {
	const margin = fill === "delogo" ? 2 : 0;
	// Outwards to even pixels, so all of the area is covered.
	const left = Math.max(margin, 2 * Math.floor(area.x / 2));
	const top = Math.max(margin, 2 * Math.floor(area.y / 2));
	// Up to the last pixel: a video's sides are even, and a picture with an odd side keeps none of the area.
	const right = Math.min(width - margin, 2 * Math.ceil((area.x + area.width) / 2));
	const bottom = Math.min(height - margin, 2 * Math.ceil((area.y + area.height) / 2));
	if (right - left < MIN_AREA_SIDE || bottom - top < MIN_AREA_SIDE) return null;
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Fills the inside of an RGBA picture from its outermost pixels: each pixel is the mean of the four on the
 * edge in its row and column, the nearer ones counting more.
 */
export function fillFromEdges(data: Uint8ClampedArray, width: number, height: number): void {
	const right = width - 1;
	const bottom = height - 1;
	for (let y = 1; y < bottom; y++) {
		for (let x = 1; x < right; x++) {
			const weights = [1 / x, 1 / (right - x), 1 / y, 1 / (bottom - y)];
			const from = [y * width, y * width + right, x, bottom * width + x];
			const sum = weights[0] + weights[1] + weights[2] + weights[3];
			for (let channel = 0; channel < 4; channel++) {
				let value = 0;
				for (let side = 0; side < 4; side++) value += data[from[side] * 4 + channel] * weights[side];
				data[(y * width + x) * 4 + channel] = value / sum;
			}
		}
	}
}

/**
 * Draws `picture` on `canvas` as it would be with `area` (in pixels of a `size` picture) taken out: about what
 * the file will show. `background`: what was read for that fill, as large as the fitted area (null: not yet).
 */
export function drawWithoutArea({ canvas, picture, size, area, fill, background = null }: {
	canvas: HTMLCanvasElement;
	picture: ImageBitmap;
	size: { width: number; height: number };
	area: RemoveArea | null;
	fill: RemoveFill;
	background?: ImageBitmap | null;
}): void {
	const context = canvas.getContext("2d");
	if (!context) return;
	context.clearRect(0, 0, canvas.width, canvas.height);
	context.drawImage(picture, 0, 0, canvas.width, canvas.height);
	const fitted = area && fitArea(area, size.width, size.height, fill);
	if (!fitted) return;
	const scale = canvas.width / size.width;
	const smaller = Math.min(fitted.width, fitted.height);
	const x = Math.round(fitted.x * scale);
	const y = Math.round(fitted.y * scale);
	const width = Math.max(1, Math.round((fitted.x + fitted.width) * scale) - x);
	const height = Math.max(1, Math.round((fitted.y + fitted.height) * scale) - y);
	if (fill === "background") {
		if (background) context.drawImage(background, x, y, width, height);
		return;
	}
	if (fill === "delogo") {
		// With the pixel around it, which it is filled from.
		const left = Math.max(0, x - 1), top = Math.max(0, y - 1);
		const wide = Math.min(canvas.width, x + width + 1) - left, high = Math.min(canvas.height, y + height + 1) - top;
		const pixels = context.getImageData(left, top, wide, high);
		fillFromEdges(pixels.data, wide, high);
		context.putImageData(pixels, left, top);
		return;
	}
	const part = new OffscreenCanvas(width, height);
	const drawn = part.getContext("2d");
	if (!drawn) return;
	if (fill === "blur") {
		// The area alone, its edges going on outwards: what is around it does not blur into it.
		const radius = blurOf(smaller) * scale;
		const pad = Math.ceil(radius * 3);
		const wide = new OffscreenCanvas(width + 2 * pad, height + 2 * pad);
		const held = wide.getContext("2d");
		if (!held) return;
		for (const [dx, fromX, fromWidth, toWidth] of [[0, x, 1, pad], [pad, x, width, width], [pad + width, x + width - 1, 1, pad]]) {
			for (const [dy, fromY, fromHeight, toHeight] of [[0, y, 1, pad], [pad, y, height, height], [pad + height, y + height - 1, 1, pad]]) {
				held.drawImage(canvas, fromX, fromY, fromWidth, fromHeight, dx, dy, toWidth, toHeight);
			}
		}
		drawn.filter = `blur(${radius}px)`;
		drawn.drawImage(wide, -pad, -pad);
	} else {
		const square = squaresOf(smaller);
		const across = Math.max(1, Math.round(fitted.width / square)), down = Math.max(1, Math.round(fitted.height / square));
		const small = new OffscreenCanvas(across, down);
		const shrunk = small.getContext("2d");
		if (!shrunk) return;
		shrunk.imageSmoothingQuality = "high";
		shrunk.drawImage(canvas, x, y, width, height, 0, 0, across, down);
		drawn.imageSmoothingEnabled = false;
		drawn.drawImage(small, 0, 0, width, height);
	}
	context.drawImage(part, x, y);
}
