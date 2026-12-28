// Finds where a frame differs from the one before, so that only those places are drawn again.
//
// Everything of a frame gets a number made of all its bytes (and of what cuts it). What has its
// number in both frames, in the same order, stays as it is on the screen; the boxes of everything
// else are the places to draw again.
import {
	NO_CLIP,
	QUAD,
	QUAD_CLIP_INDEX,
	ROLE,
	STRIDE,
	STROKE,
} from "../ui/abi.js";
import { isSuppressedQuad } from "../ui/render.js";
import { BOX, IMAGE, LINE, PICTURE, TEXT } from "./frame.js";

/** More places than this are not worth it: the whole canvas is drawn. */
const MOST_PLACES = 24;
/**
 * So is more of the canvas than this: a part is drawn beside and copied over (canvas.js), which
 * costs more than it saves when most things are in it anyway, as while the timeline scrolls.
 */
const MOST_SHARE = 0.25;
/** Soft edges and shadows reach this far out of a box, in pixels. */
const REACH = 2;

const words = (bytes, count, stride) =>
	new Uint32Array(bytes.buffer, bytes.byteOffset, (count * stride) >> 2);

/** Mixes `count` words into the two halves of a number. */
function mix(pair, list, from, count) {
	let [a, b] = pair;
	for (let i = from; i < from + count; i++) {
		a = Math.imul(a ^ list[i], 0x9e3779b1);
		a ^= a >>> 15;
		b = Math.imul(b + list[i], 0x85ebca6b);
		b ^= b >>> 13;
	}
	pair[0] = a;
	pair[1] = b;
}

const scratch = new Uint32Array(8);
const floats = new Float32Array(scratch.buffer);

function mixText(pair, text) {
	let [a, b] = pair;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		a = Math.imul(a ^ code, 0x9e3779b1);
		a ^= a >>> 15;
		b = Math.imul(b + code, 0x85ebca6b);
		b ^= b >>> 13;
	}
	pair[0] = a;
	pair[1] = b;
}

function mixFloats(pair, list) {
	for (let i = 0; i < list.length; i += 8) {
		const count = Math.min(8, list.length - i);
		for (let k = 0; k < count; k++) floats[k] = list[i + k];
		mix(pair, scratch, 0, count);
	}
}

/** One number for each item: the same in two frames when the item is drawn the same. */
function numbers(frame, items) {
	const out = new Float64Array(items.length);
	const quads = words(frame.quads, frame.count, STRIDE.quad);
	const lines = words(frame.strokes, frame.strokeCount, STRIDE.stroke);
	const images = words(frame.images, frame.imageCount, STRIDE.image);
	const clips = words(frame.clips, frame.clipCount, STRIDE.clip);
	const [field, ring] = leftOut(frame);
	const bytes =
		field || ring
			? new DataView(frame.quads.buffer, frame.quads.byteOffset, frame.count * STRIDE.quad)
			: null;
	const pair = [0, 0];
	// A cut is named by its place in a table that changes from frame to frame: what counts is the cut.
	const cut = (slot) => mix(pair, clips, (slot * STRIDE.clip) >> 2, STRIDE.clip >> 2);
	items.forEach((item, i) => {
		pair[0] = item.kind + 1;
		pair[1] = item.order;
		if (item.kind === BOX || item.kind === PICTURE) {
			const [list, stride, flagsAt] =
				item.kind === BOX
					? [quads, STRIDE.quad >> 2, QUAD.flags >> 2]
					: [images, STRIDE.image >> 2, IMAGE.flags >> 2];
			const at = item.index * stride;
			const flags = list[at + flagsAt];
			mix(pair, list, at, flagsAt);
			mix(pair, list, at + flagsAt + 1, stride - flagsAt - 1);
			if (flags & QUAD_CLIP_INDEX) {
				scratch[0] = flags & 0xffff;
				mix(pair, scratch, 0, 1);
				cut(flags >>> 16);
			} else {
				scratch[0] = flags;
				mix(pair, scratch, 0, 1);
			}
			// The toolkit leaves these boxes out of its drawing.
			if (bytes && item.kind === BOX)
				if (isSuppressedQuad(bytes, item.index * STRIDE.quad, field, ring))
					pair[1] ^= 0x5bd1e995;
		} else if (item.kind === LINE) {
			const at = (item.index * STRIDE.stroke) >> 2;
			const slotAt = at + (STROKE.meta >> 2);
			mix(pair, lines, at, slotAt - at);
			mix(pair, lines, slotAt + 1, (STRIDE.stroke >> 2) - (slotAt - at) - 1);
			if (lines[slotAt] !== NO_CLIP) cut(lines[slotAt]);
		} else if (item.kind === TEXT) {
			const { run } = item;
			mixText(pair, run.text);
			mixText(pair, run.ink);
			mixFloats(pair, [
				run.x,
				run.y,
				run.w,
				run.h,
				run.size,
				run.scaleY,
				run.face,
				run.align,
				...run.bounds,
				...(run.radii ?? []),
			]);
		}
		// 52 bits, which a number holds exactly.
		out[i] = (pair[0] >>> 0) * 0x100000 + (pair[1] & 0xfffff);
	});
	return out;
}

/**
 * The toolkit's drawing leaves out the marks of the field in focus and the ring of a focus that
 * came from the pointer: `[field, ring]`, what it looks for to do that, or null. As
 * `suppressionTargets` in ui/render.js.
 */
function leftOut(frame) {
	const focus =
		frame.focus && frame.controls.find((control) => control.id === frame.focus);
	if (!focus) return [null, null];
	const target = { rect: focus.rect, overlay: !!focus.overlay };
	return [
		focus.role === ROLE.textField ? target : null,
		frame.pointerFocus ? target : null,
	];
}

/** Remembers the frames of one canvas. */
export class Changes {
	#mood = null;
	#numbers = new Float64Array(0);
	#boxes = [];

	/** The next frame is drawn whole. */
	forget() {
		this.#mood = null;
	}

	/**
	 * Where `items` differ from those of the frame before: a list of `[left, top, right, bottom]`
	 * in whole pixels that don't touch each other, or null when the whole canvas is to be drawn.
	 * `size` is the canvas in pixels, `look` anything else the picture depends on.
	 */
	places(frame, items, scale, [width, height], look) {
		const mood = `${scale}/${width}/${height}/${look}`;
		const before = this.#numbers;
		const boxesBefore = this.#boxes;
		const now = numbers(frame, items);
		const whole = this.#mood !== mood;
		this.#mood = mood;
		this.#numbers = now;
		this.#boxes = items.map((item) => item.box);
		if (whole) return null;

		// For each number, the first item before that had it; `next` leads to the others.
		const first = new Map();
		const next = new Int32Array(before.length);
		for (let i = before.length - 1; i >= 0; i--) {
			next[i] = first.get(before[i]) ?? -1;
			first.set(before[i], i);
		}
		const stayed = new Uint8Array(before.length);
		const out = [];
		const add = (box) => {
			let place = [
				Math.max(0, Math.floor(box[0] * scale) - REACH),
				Math.max(0, Math.floor(box[1] * scale) - REACH),
				Math.min(width, Math.ceil(box[2] * scale) + REACH),
				Math.min(height, Math.ceil(box[3] * scale) + REACH),
			];
			if (place[2] <= place[0] || place[3] <= place[1]) return true;
			// Places that touch become one, which may touch more.
			for (let i = 0; i < out.length; ) {
				const other = out[i];
				const apart =
					other[0] > place[2] ||
					place[0] > other[2] ||
					other[1] > place[3] ||
					place[1] > other[3];
				if (apart) {
					i++;
					continue;
				}
				place = [
					Math.min(place[0], other[0]),
					Math.min(place[1], other[1]),
					Math.max(place[2], other[2]),
					Math.max(place[3], other[3]),
				];
				out.splice(i, 1);
				i = 0;
			}
			out.push(place);
			return out.length <= MOST_PLACES;
		};
		let last = -1;
		for (let i = 0; i < now.length; i++) {
			const was = first.get(now[i]) ?? -1;
			if (was < 0) {
				if (!add(items[i].box)) return null;
				continue;
			}
			// Things that changed places are not looked for: that is rare.
			if (was < last) return null;
			last = was;
			stayed[was] = 1;
			first.set(now[i], next[was]);
		}
		for (let i = 0; i < before.length; i++)
			if (!stayed[i] && !add(boxesBefore[i])) return null;
		const area = out.reduce(
			(sum, [left, top, right, bottom]) => sum + (right - left) * (bottom - top),
			0,
		);
		return area > MOST_SHARE * width * height ? null : out;
	}
}

/** Whether a box in points touches one of the places in pixels. */
export function touches(box, places, scale) {
	const left = box[0] * scale - REACH;
	const top = box[1] * scale - REACH;
	const right = box[2] * scale + REACH;
	const bottom = box[3] * scale + REACH;
	for (const place of places)
		if (left < place[2] && place[0] < right && top < place[3] && place[1] < bottom)
			return true;
	return false;
}
