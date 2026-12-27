// The arithmetic of the character cutout (character-matte.ts): what a mask shows, where the character is in the frame,
// and which part of the picture the model looks at. A mask is MASK_SIDE by MASK_SIDE opacities from 0 to 1.

/** The side of the picture the model reads and of the mask it gives. */
export const MASK_SIDE = 1024;
/** A square of the picture in its pixels; it may reach past the picture's edges. */
export type Square = { x: number; y: number; side: number };
export type Box = { left: number; top: number; right: number; bottom: number };
/** A part of the picture in fractions of its width and height, from its top left. */
export type Area = { x: number; y: number; width: number; height: number };

/** Opacity below this counts as background when patches are told apart. */
const INSIDE = 0.3;
/** Patches smaller than this share of the mask are not the character; holes smaller than HOLE are in it. */
const SPECK = 0.0025, HOLE = 0.0004;
/** Room around the character found in a few frames, for how it moves in the others, as a share of its size. */
const ROOM = 0.18;
/** A character laid over a picture (a VTuber over a game) is at its edge, at most this share of its longer side, in most of the frames looked at. */
const CORNER = 0.5, MOSTLY = 2 / 3;
/** How near the picture's edge counts as at it, as a share of its longer side. */
const AT_EDGE = 0.004;

/** The pixels of each connected patch of `value` in `inside`, one list after another. */
export function patches(inside: Uint8Array, value: 0 | 1, side: number, visit: (pixels: Int32Array, edge: boolean) => void) {
	// Millions of pixels for each frame: nothing is made for a single one. What is still to be found is 1 in `open`.
	const count = inside.length, open = new Uint8Array(count), queue = new Int32Array(count), last = count - side;
	for (let i = 0; i < count; i++) if (inside[i] === value) open[i] = 1;
	for (let from = open.indexOf(1); from >= 0; from = open.indexOf(1, from + 1)) {
		let end = 1, edge = false;
		queue[0] = from;
		open[from] = 0;
		for (let at = 0; at < end; at++) {
			const pixel = queue[at], x = pixel % side;
			if (x > 0) { if (open[pixel - 1]) { open[pixel - 1] = 0; queue[end++] = pixel - 1; } } else edge = true;
			if (x < side - 1) { if (open[pixel + 1]) { open[pixel + 1] = 0; queue[end++] = pixel + 1; } } else edge = true;
			if (pixel >= side) { if (open[pixel - side]) { open[pixel - side] = 0; queue[end++] = pixel - side; } } else edge = true;
			if (pixel < last) { if (open[pixel + side]) { open[pixel + side] = 0; queue[end++] = pixel + side; } } else edge = true;
		}
		visit(queue.subarray(0, end), edge);
	}
}

/** The model's mask made ready to cut with: firm inside and out with a soft edge, without specks and pinholes. Changes it in place. */
export function cleanMask(mask: Float32Array, side = MASK_SIDE): Float32Array {
	const inside = new Uint8Array(mask.length);
	for (let i = 0; i < mask.length; i++) {
		inside[i] = mask[i] > INSIDE ? 1 : 0;
		mask[i] = Math.min(1, Math.max(0, (mask[i] - 0.2) / 0.5));
	}
	const hole = HOLE * mask.length;
	patches(inside, 0, side, (pixels, edge) => { if (!edge && pixels.length < hole) for (const pixel of pixels) { inside[pixel] = 1; mask[pixel] = 1; } });
	return dropSpecks(mask, side, inside);
}

/** Where a mask is at least half there. */
function firm(mask: Float32Array): Uint8Array {
	const inside = new Uint8Array(mask.length);
	for (let i = 0; i < mask.length; i++) if (mask[i] >= 0.5) inside[i] = 1;
	return inside;
}

/** Takes away what is too small to be the character, with the faint rim around it. Changes the mask in place. */
export function dropSpecks(mask: Float32Array, side = MASK_SIDE, inside = firm(mask)): Float32Array {
	const least = SPECK * mask.length, specks = new Uint8Array(mask.length), kept = inside.slice();
	patches(inside, 1, side, (pixels) => { if (pixels.length < least) for (const pixel of pixels) { specks[pixel] = 1; kept[pixel] = 0; } });
	// The faint rim of a speck goes with it: what is not inside keeps its opacity only beside something that stays.
	for (let i = 0; i < mask.length; i++) if (specks[i] || (!inside[i] && mask[i] > 0 && !near(kept, i, side))) mask[i] = 0;
	return mask;
}

/** Whether something of `inside` is at most three pixels away. */
export function near(inside: Uint8Array, pixel: number, side: number): boolean {
	const x = pixel % side, y = (pixel - x) / side;
	for (let down = Math.max(0, y - 3); down <= Math.min(side - 1, y + 3); down++) {
		for (let across = Math.max(0, x - 3); across <= Math.min(side - 1, x + 3); across++) {
			if (inside[down * side + across]) return true;
		}
	}
	return false;
}

/**
 * Puts right what the model got wrong in one frame only, where the frames before and after it agree: a character that
 * is gone for a moment, or a piece of background that is there for one. Small differences are movement and stay.
 * Changes `mask` in place.
 */
export function steadyMask(before: Float32Array, mask: Float32Array, after: Float32Array, side = MASK_SIDE): Float32Array {
	const wrong = new Uint8Array(mask.length), least = HOLE * mask.length;
	let any = 0;
	for (let i = 0; i < mask.length; i++) {
		const was = before[i] >= 0.5;
		if (was === after[i] >= 0.5 && was !== mask[i] >= 0.5) { wrong[i] = 1; any++; }
	}
	if (any < least) return mask;
	const right = new Map<number, number>();
	patches(wrong, 1, side, (pixels) => {
		if (pixels.length < least) return;
		// With the soft edge around it.
		for (const pixel of pixels) {
			const x = pixel % side, y = (pixel - x) / side;
			for (let down = Math.max(0, y - 3); down <= Math.min(side - 1, y + 3); down++) {
				for (let across = Math.max(0, x - 3); across <= Math.min(side - 1, x + 3); across++) {
					const near = down * side + across, a = before[near], b = mask[near], c = after[near];
					if (!right.has(near)) right.set(near, Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)));
				}
			}
		}
	});
	for (const [pixel, value] of right) mask[pixel] = value;
	return mask;
}

/** Where a cleaned mask made of `view` shows something, a box for each character apart from the others, in the picture's pixels. */
export function maskBoxes(mask: Float32Array, view: Square, side = MASK_SIDE): Box[] {
	const inside = new Uint8Array(mask.length), boxes: Box[] = [], scale = view.side / side;
	for (let i = 0; i < mask.length; i++) inside[i] = mask[i] >= 0.5 ? 1 : 0;
	patches(inside, 1, side, (pixels) => {
		let left = side, top = side, right = -1, bottom = -1;
		for (const pixel of pixels) {
			const x = pixel % side, y = (pixel - x) / side;
			left = Math.min(left, x);
			right = Math.max(right, x);
			top = Math.min(top, y);
			bottom = Math.max(bottom, y);
		}
		boxes.push({ left: view.x + left * scale, top: view.y + top * scale, right: view.x + (right + 1) * scale, bottom: view.y + (bottom + 1) * scale });
	});
	return boxes;
}

const meet = (a: Box, b: Box, room = 0) => a.left - room < b.right && b.left - room < a.right && a.top - room < b.bottom && b.top - room < a.bottom;

/**
 * The boxes of a character laid over the picture, when there is one: a VTuber stands small at the edge the whole time,
 * while the characters of the game behind come and go. Then only that one, and any other beside it at the edge, is
 * meant. Otherwise every box.
 */
export function overlaidBoxes(looks: readonly (readonly Box[])[], width: number, height: number): Box[] {
	const long = Math.max(width, height), near = AT_EDGE * long;
	const corner = looks.map((boxes) => boxes.filter((box) => Math.max(box.right - box.left, box.bottom - box.top) <= CORNER * long &&
		(box.left <= near || box.top <= near || box.right >= width - near || box.bottom >= height - near)));
	const stays = corner.flat().filter((box) => corner.filter((boxes) => boxes.some((other) => meet(box, other))).length >= MOSTLY * looks.length);
	if (looks.length < 2 || !stays.length) return looks.flat();
	return corner.flat().filter((box) => stays.some((other) => meet(box, other, (other.right - other.left) / 2)));
}

/** The part of the picture that `area` is, in its pixels. */
export function areaBox({ x, y, width: wide, height: high }: Area, width: number, height: number): Box {
	return { left: x * width, top: y * height, right: (x + wide) * width, bottom: (y + high) * height };
}

/** The square around a box. */
export function squareAround({ left, top, right, bottom }: Box): Square {
	const side = Math.max(right - left, bottom - top);
	return { x: (left + right - side) / 2, y: (top + bottom - side) / 2, side };
}

/** What of a box lies in another; null when nothing does. */
export function within(box: Box, area: Box): Box | null {
	if (!meet(box, area)) return null;
	return { left: Math.max(box.left, area.left), top: Math.max(box.top, area.top), right: Math.min(box.right, area.right), bottom: Math.min(box.bottom, area.bottom) };
}

/** The whole picture, in the middle of a square. */
export function wholeView(width: number, height: number): Square {
	const side = Math.max(width, height);
	return { x: (width - side) / 2, y: (height - side) / 2, side };
}

/**
 * The square around the character in all of the boxes `found`, so a small one in a corner is read at the model's full size. The
 * whole picture when that is hardly larger, and null when there is no box.
 */
export function characterView(found: readonly Box[], width: number, height: number): Square | null {
	if (!found.length) return null;
	const left = Math.min(...found.map((box) => box.left)), right = Math.max(...found.map((box) => box.right));
	const top = Math.min(...found.map((box) => box.top)), bottom = Math.max(...found.map((box) => box.bottom));
	const whole = wholeView(width, height), side = Math.max(right - left, bottom - top) * (1 + 2 * ROOM);
	if (side >= whole.side * 0.9) return whole;
	return { x: (left + right - side) / 2, y: (top + bottom - side) / 2, side };
}

/**
 * The model file with rounding up turned off in its pooling layers, which the graphics card's version cannot do. At
 * MASK_SIDE every size halves evenly, so the result is the same. Changes the bytes in place and gives how many layers.
 */
export function evenPooling(model: Uint8Array): number {
	// The attribute as ONNX writes it: its name, then field 3 (its number) with the value 1.
	const mark = [...new TextEncoder().encode("ceil_mode"), 0x18, 0x01];
	let changed = 0;
	for (let at = model.indexOf(mark[0]); at >= 0; at = model.indexOf(mark[0], at + 1)) {
		if (!mark.every((byte, i) => model[at + i] === byte)) continue;
		model[at + mark.length - 1] = 0;
		changed++;
	}
	return changed;
}
