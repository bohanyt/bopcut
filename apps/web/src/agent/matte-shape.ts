// The arithmetic of the character cutout (character-matte.ts): what a mask shows, where the character is in the frame,
// and which part of the picture the model looks at. A mask is MASK_SIDE by MASK_SIDE opacities from 0 to 1.

/** The side of the picture the model reads and of the mask it gives. */
export const MASK_SIDE = 1024;
/** A square of the picture in its pixels; it may reach past the picture's edges. */
export type Square = { x: number; y: number; side: number };
type Box = { left: number; top: number; right: number; bottom: number };

/** Opacity below this counts as background when patches are told apart. */
const INSIDE = 0.3;
/** Patches smaller than this share of the mask are not the character; holes smaller than HOLE are in it. */
const SPECK = 0.0025, HOLE = 0.0004;
/** Room around the character found in a few frames, for how it moves in the others, as a share of its size. */
const ROOM = 0.18;

/** The pixels of each connected patch of `value` in `inside`, one list after another. */
function patches(inside: Uint8Array, value: 0 | 1, side: number, visit: (pixels: Int32Array, edge: boolean) => void) {
	const seen = new Uint8Array(inside.length), queue = new Int32Array(inside.length);
	for (let from = 0; from < inside.length; from++) {
		if (seen[from] || inside[from] !== value) continue;
		let end = 0, edge = false;
		queue[end++] = from;
		seen[from] = 1;
		for (let at = 0; at < end; at++) {
			const pixel = queue[at], x = pixel % side;
			if (x === 0 || x === side - 1 || pixel < side || pixel >= side * (side - 1)) edge = true;
			for (const next of [x > 0 ? pixel - 1 : -1, x < side - 1 ? pixel + 1 : -1, pixel - side, pixel + side]) {
				if (next < 0 || next >= inside.length || seen[next] || inside[next] !== value) continue;
				seen[next] = 1;
				queue[end++] = next;
			}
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
	const least = SPECK * mask.length, hole = HOLE * mask.length;
	patches(inside, 0, side, (pixels, edge) => { if (!edge && pixels.length < hole) for (const pixel of pixels) { inside[pixel] = 1; mask[pixel] = 1; } });
	const specks = new Uint8Array(mask.length);
	patches(inside, 1, side, (pixels) => { if (pixels.length < least) for (const pixel of pixels) specks[pixel] = 1; });
	// The faint rim of a speck goes with it: what is not inside keeps its opacity only beside something that stays.
	for (let i = 0; i < mask.length; i++) if (specks[i] || (!inside[i] && mask[i] > 0 && !nearKept(inside, specks, i, side))) mask[i] = 0;
	return mask;
}

function nearKept(inside: Uint8Array, specks: Uint8Array, pixel: number, side: number): boolean {
	const x = pixel % side, y = (pixel - x) / side;
	for (let down = Math.max(0, y - 3); down <= Math.min(side - 1, y + 3); down++) {
		for (let across = Math.max(0, x - 3); across <= Math.min(side - 1, x + 3); across++) {
			const near = down * side + across;
			if (inside[near] && !specks[near]) return true;
		}
	}
	return false;
}

/** Where a cleaned mask made of `view` shows something, in the picture's pixels; null when it is empty. */
export function maskBox(mask: Float32Array, view: Square, side = MASK_SIDE): Box | null {
	let left = side, top = side, right = -1, bottom = -1;
	for (let i = 0; i < mask.length; i++) {
		if (mask[i] < 0.5) continue;
		const x = i % side, y = (i - x) / side;
		if (x < left) left = x;
		if (x > right) right = x;
		if (y < top) top = y;
		if (y > bottom) bottom = y;
	}
	if (right < 0) return null;
	const scale = view.side / side;
	return { left: view.x + left * scale, top: view.y + top * scale, right: view.x + (right + 1) * scale, bottom: view.y + (bottom + 1) * scale };
}

/** The whole picture, in the middle of a square. */
export function wholeView(width: number, height: number): Square {
	const side = Math.max(width, height);
	return { x: (width - side) / 2, y: (height - side) / 2, side };
}

/**
 * The square around the character in all of `boxes`, so a small one in a corner is read at the model's full size. The
 * whole picture when that is hardly larger, and null when no box shows anything.
 */
export function characterView(boxes: readonly (Box | null)[], width: number, height: number): Square | null {
	const found = boxes.filter((box): box is Box => box !== null);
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
