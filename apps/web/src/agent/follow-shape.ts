// The arithmetic of following one picked character through a video (character-follow.ts): when the model looks, what it
// remembers, and the shape it saw. A shape is SHAPE_SIDE by SHAPE_SIDE over the whole picture, stretched to a square:
// above 0 is the character, below is not, and the further from 0 the surer. A step of 1 in the model is SURE here.
import { type Area, type Box, characterView, near, patches, type Square } from "./matte-shape";

/** The model's files: each is a part of it, run on its own. */
export const FOLLOW_FILES = ["vision_encoder", "memory_attention", "memory_encoder", "mask_decoder"] as const;
export type FollowFile = (typeof FOLLOW_FILES)[number];

export const SHAPE_SIDE = 256;
const SURE = 20, MOST = 127;
/** Times a second the character is followed; the fine mask is made for every frame. */
export const FOLLOW_RATE = 15;
/** The model keeps the last 6 shapes, and pointers to the last 15. */
const SHAPES_KEPT = 6;
export const POINTERS_KEPT = 15;
const TOKENS = 512, WIDE = 64, POINTER = 256;

/** What one look leaves for the next ones: 512 × 64 numbers of what was there and where, and 256 that point to the character. */
export type Memory = { tokens: Float32Array; places: Float32Array; pointer: Float32Array };
/** The shapes of a video, FOLLOW_RATE a second; the first is at the second `from`. */
export type Followed = { from: number; shapes: Int8Array[] };

/** The seconds to look at beside `at`: on from it until past `end`, and back from it until `first`. */
export function followTimes(at: number, first: number, end: number): { on: number[]; back: number[] } {
	const on: number[] = [], back: number[] = [];
	for (let k = 1; at + (k - 1) / FOLLOW_RATE < end; k++) on.push(at + k / FOLLOW_RATE);
	for (let k = 1; at - (k - 1) / FOLLOW_RATE > first; k++) back.push(Math.max(first, at - k / FOLLOW_RATE));
	return { on, back };
}

/** The picked look and the latest ones (oldest first), put in the order the model wants them. */
export function recalled(picked: Memory, later: readonly Memory[], time: Float32Array) {
	const looks: [Memory, number][] = [[picked, 6]];
	for (let ago = SHAPES_KEPT; ago >= 1; ago--) if (ago <= later.length) looks.push([later[later.length - ago], ago - 1]);
	const size = TOKENS * WIDE, tokens = new Float32Array(looks.length * size), places = new Float32Array(looks.length * size);
	looks.forEach(([memory, row], k) => {
		tokens.set(memory.tokens, k * size);
		for (let i = 0; i < size; i++) places[k * size + i] = memory.places[i] + time[row * WIDE + (i % WIDE)];
	});
	const pointed = [picked, ...later.slice(-POINTERS_KEPT).reverse()], pointers = new Float32Array(pointed.length * POINTER);
	pointed.forEach(({ pointer }, k) => pointers.set(pointer, k * POINTER));
	return { tokens, places, pointers, tokenCount: looks.length * TOKENS, pointerCount: pointed.length * (POINTER / WIDE) };
}

/** The model's numbers for a shape, kept in a byte each. */
export const packShape = (numbers: ArrayLike<number>) => Int8Array.from(numbers, (value) => Math.round(Math.min(MOST, Math.max(-MOST, value * SURE))));

/** The looks around a moment: the nearest on each side (one when it is at one, or past the first or last), and with one more on each side. */
export function shapesAt({ from, shapes }: Followed, time: number): { near: Int8Array[]; wide: Int8Array[] } {
	const at = Math.min(shapes.length - 1, Math.max(0, (time - from) * FOLLOW_RATE)), before = Math.floor(at + 1e-3), after = Math.ceil(at - 1e-3);
	return { near: shapes.slice(before, after + 1), wide: shapes.slice(Math.max(0, before - 1), after + 2) };
}

/** The shape at a moment, from the looks on both sides of it, as greys that can be drawn larger: 128 is the edge, and white is surely the thing. */
export function shapeGreys({ from, shapes }: Followed, time: number, rgba: Uint8ClampedArray) {
	const at = Math.min(shapes.length - 1, Math.max(0, (time - from) * FOLLOW_RATE)), before = shapes[Math.floor(at)], after = shapes[Math.ceil(at)], part = at - Math.floor(at);
	for (let i = 0; i < before.length; i++) {
		rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 128 + ((before[i] + (after[i] - before[i]) * part) / SURE) * 64;
		rgba[i * 4 + 3] = 255;
	}
}

/** Where the shape is, in the picture's pixels; null when the character is out of sight. */
export function shapeBox(shape: Int8Array, width: number, height: number): Box | null {
	const inside = shape.map((value) => (value > 0 ? 1 : 0)), found: { box: Box; size: number }[] = [];
	patches(new Uint8Array(inside.buffer), 1, SHAPE_SIDE, (pixels) => {
		let left = SHAPE_SIDE, top = SHAPE_SIDE, right = 0, bottom = 0;
		for (const pixel of pixels) {
			const x = pixel % SHAPE_SIDE, y = (pixel - x) / SHAPE_SIDE;
			left = Math.min(left, x);
			right = Math.max(right, x + 1);
			top = Math.min(top, y);
			bottom = Math.max(bottom, y + 1);
		}
		found.push({ size: pixels.length, box: { left, top, right, bottom } });
	});
	// A far speck is no part of the character.
	const least = Math.max(4, 0.05 * Math.max(0, ...found.map(({ size }) => size))), kept = found.filter(({ size }) => size >= least).map(({ box }) => box);
	if (!kept.length) return null;
	const across = width / SHAPE_SIDE, down = height / SHAPE_SIDE;
	return {
		left: Math.min(...kept.map((box) => box.left)) * across, right: Math.max(...kept.map((box) => box.right)) * across,
		top: Math.min(...kept.map((box) => box.top)) * down, bottom: Math.max(...kept.map((box) => box.bottom)) * down,
	};
}

/** A character whose whole way needs a square this much larger than its own is read in one that goes with it. */
const WALKS = 1.5;
/** Looks on each side that the moving square's way is smoothed over. */
const SMOOTH = 8;

/**
 * The square of the picture that the fine model reads at a moment: one for the whole video when the character stays about
 * where it is, else one as large that moves along with it. Null when it is never in sight.
 */
export function followViews({ from, shapes }: Followed, width: number, height: number): { moves: boolean; at(time: number): Square } | null {
	const boxes = shapes.map((shape) => shapeBox(shape, width, height)), seen = boxes.filter((box) => box !== null);
	const whole = characterView(seen, width, height);
	if (!whole) return null;
	const side = Math.max(...seen.map((box) => characterView([box], width, height)!.side));
	if (whole.side <= WALKS * side) return { moves: false, at: () => whole };
	// Out of sight, the square stays where the character was last, or waits where it comes in.
	let last = seen[0];
	const middles = boxes.map((box) => { last = box ?? last; return { x: (last.left + last.right) / 2, y: (last.top + last.bottom) / 2 }; });
	const ways = middles.map((_, i) => {
		const near = middles.slice(Math.max(0, i - SMOOTH), i + SMOOTH + 1);
		return { x: near.reduce((sum, { x }) => sum + x, 0) / near.length, y: near.reduce((sum, { y }) => sum + y, 0) / near.length };
	});
	return { moves: true, at(time) {
		const at = Math.min(ways.length - 1, Math.max(0, (time - from) * FOLLOW_RATE)), before = ways[Math.floor(at)], after = ways[Math.ceil(at)], part = at - Math.floor(at);
		return { x: before.x + (after.x - before.x) * part - side / 2, y: before.y + (after.y - before.y) * part - side / 2, side };
	} };
}

/**
 * The looks around a moment as a picture that can be drawn larger: red is what any of them saw, so a fast hand is in it all
 * the way and a leg that one look missed is too, and green what the nearest all saw. Black, where nothing is drawn, is surely not the character.
 */
export function shapeColors({ near, wide }: { near: Int8Array[]; wide: Int8Array[] }, rgba: Uint8ClampedArray) {
	for (let i = 0; i < near[0].length; i++) {
		let any = -MOST, all = MOST;
		for (const shape of wide) any = Math.max(any, shape[i]);
		for (const shape of near) all = Math.min(all, shape[i]);
		rgba[i * 4] = any + 128;
		rgba[i * 4 + 1] = all + 128;
		rgba[i * 4 + 3] = 255;
	}
}

/** A piece larger than this share of the shape that the fine mask leaves out is no gap in it, but background. */
const GAP = 0.04;

/**
 * Keeps of a fine mask what belongs to the followed shape, given as `shapeColors` drawn at the mask's size. The model is
 * sure that a character beside it is another one, and unsure at loose hair, so those edges stay the fine mask's. Where it is
 * sure of the character, what is half there is made whole, and small gaps (a shoe as dark as the floor) are filled. Changes the mask in place, and gives
 * how much of the shape the mask had, from 0 to 1; 1 when the character is out of sight.
 */
export function keepFollowed(mask: Float32Array, colors: ArrayLike<number>, side: number): number {
	const sure = (i: number) => Math.min(1, ((colors[i * 4 + 1] - 128) / SURE - 2) / 2), missing = new Uint8Array(mask.length), gaps = new Uint8Array(mask.length);
	let shape = 0, both = 0;
	for (let i = 0; i < mask.length; i++) {
		const value = (colors[i * 4] - 128) / SURE;
		if (value > 0) {
			shape++;
			if (mask[i] >= 0.5) {
				both++;
				mask[i] = Math.max(mask[i], sure(i));
			}
			else if (sure(i) >= 0.5) missing[i] = 1;
		} else mask[i] *= Math.max(0, 1 + value / 3);
	}
	patches(missing, 1, side, (pixels) => { if (pixels.length <= GAP * shape) for (const pixel of pixels) gaps[pixel] = 1; });
	for (let i = 0; i < mask.length; i++) if (sure(i) > mask[i] && near(gaps, i, side)) mask[i] = sure(i);
	return shape ? both / shape : 1;
}

/** The corners of the person's box in the model's picture, `side` pixels square. */
export const boxPoints = ({ x, y, width, height }: Area, side: number) => new Float32Array([x * side, y * side, (x + width) * side, (y + height) * side]);
