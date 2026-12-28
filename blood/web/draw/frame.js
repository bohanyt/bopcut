// Reads a frame of the toolkit into a list of things to draw, each with its place in the order and
// the box it can touch.
//
// The interface gives everything a band, and inside a band the order is boxes, pictures, lines,
// text. Menus and dialogs are a layer of their own above everything (the overlay).
import {
	CLIP,
	NO_CLIP,
	QUAD,
	QUAD_CLIP_INDEX,
	QUAD_KIND,
	QUAD_OVERLAY,
	STRIDE,
	STROKE,
	STROKE_KIND,
} from "../host/abi.js";
import { decodeHalf } from "../host/render.js";

export const BOX = 0;
export const PICTURE = 1;
export const LINE = 2;
export const TEXT = 3;

// `ImageInst` in pkg/ui/gpu/abi.blood; host/abi.js does not list it. `alpha` is the last part of its tint.
export const IMAGE = { rect: 0, clip: 16, uv: 32, alpha: 54, id: 56, flags: 60 };

/** `{ base, overlay }`: what to draw in each layer, lowest first. */
export function readFrame(frame) {
	const base = [];
	const overlay = [];
	const add = (item, flags) => {
		if (item.box) (flags & QUAD_OVERLAY ? overlay : base).push(item);
	};
	readBoxes(frame, add);
	readPictures(frame, add);
	readLines(frame, add);
	for (const run of frame.runs) {
		// A text of the page is an element there, see page-text.js.
		if (run.page || !run.text.trim()) continue;
		const box = visible([run.x, run.y, run.w, run.h], run.bounds);
		const item = { kind: TEXT, order: run.band * 4 + TEXT, box, run };
		add(item, run.overlay ? QUAD_OVERLAY : 0);
	}
	const byOrder = (a, b) => a.order - b.order;
	return { base: base.sort(byOrder), overlay: overlay.sort(byOrder) };
}

/** The frame with only the boxes and lines of some items, for the toolkit to draw. */
export function onlyShapes(frame, shapes) {
	const boxes = shapes.filter((item) => item.kind === BOX);
	const lines = shapes.filter((item) => item.kind === LINE);
	const [quads, count] = pick(frame.quads, frame.count, STRIDE.quad, boxes);
	const [strokes, strokeCount] = pick(
		frame.strokes,
		frame.strokeCount,
		STRIDE.stroke,
		lines,
	);
	return { ...frame, quads, count, strokes, strokeCount, runs: [] };
}

function pick(bytes, count, stride, items) {
	if (items.length === count) return [bytes, count];
	const out = new Uint8Array(items.length * stride);
	items.forEach(({ index }, i) => {
		out.set(bytes.subarray(index * stride, (index + 1) * stride), i * stride);
	});
	return [out, items.length];
}

const band = (flags) => (flags >>> 8) & 255;
const view = (bytes, count, stride) =>
	new DataView(bytes.buffer, bytes.byteOffset, count * stride);
const four = (data, at) => [
	data.getFloat32(at, true),
	data.getFloat32(at + 4, true),
	data.getFloat32(at + 8, true),
	data.getFloat32(at + 12, true),
];
const allZero = (list) => list.every((value) => value === 0);

function readBoxes(frame, add) {
	if (!frame.count) return;
	const data = view(frame.quads, frame.count, STRIDE.quad);
	for (let index = 0; index < frame.count; index++) {
		const at = index * STRIDE.quad;
		const flags = data.getUint32(at + QUAD.flags, true);
		const clip = readClip(frame, data, at + QUAD.clip, flags);
		if (!clip) continue;
		const [x, y, w, h] = four(data, at + QUAD.rect);
		const out = shadowSize(data, at);
		const box = visible(
			[x - out, y - out, w + 2 * out, h + 2 * out],
			clip.rect,
		);
		add({ kind: BOX, order: band(flags) * 4 + BOX, box, index }, flags);
	}
}

function shadowSize(data, at) {
	if (data.getUint32(at + QUAD.kind, true) !== QUAD_KIND.rect) return 0;
	const blur = decodeHalf(data.getUint16(at + QUAD.shadow, true));
	const down = decodeHalf(data.getUint16(at + QUAD.shadow + 2, true));
	return blur > 0 ? 2 * blur + Math.abs(down || 0) : 0;
}

function readPictures(frame, add) {
	if (!frame.imageCount) return;
	const data = view(frame.images, frame.imageCount, STRIDE.image);
	for (let index = 0; index < frame.imageCount; index++) {
		const at = index * STRIDE.image;
		const flags = data.getUint32(at + IMAGE.flags, true);
		const clip = readClip(frame, data, at + IMAGE.clip, flags);
		if (!clip) continue;
		const rect = four(data, at + IMAGE.rect);
		const alpha = decodeHalf(data.getUint16(at + IMAGE.alpha, true)) || 0;
		const item = {
			kind: PICTURE,
			order: band(flags) * 4 + PICTURE,
			box: visible(rect, clip.rect),
			index,
			id: data.getUint32(at + IMAGE.id, true),
			rect,
			uv: four(data, at + IMAGE.uv),
			alpha: Math.min(1, Math.max(0, alpha)),
			clip,
		};
		add(item, flags);
	}
}

function readLines(frame, add) {
	if (!frame.strokeCount) return;
	const data = view(frame.strokes, frame.strokeCount, STRIDE.stroke);
	for (let index = 0; index < frame.strokeCount; index++) {
		const at = index * STRIDE.stroke;
		const flags = data.getUint32(at + STROKE.meta + 8, true);
		const slot = data.getUint32(at + STROKE.meta, true);
		const clip = slot === NO_CLIP ? { rect: null } : clipFromTable(frame, slot);
		if (!clip) continue;
		const box = visible(lineBounds(data, at), clip.rect);
		add({ kind: LINE, order: band(flags) * 4 + LINE, box, index }, flags);
	}
}

/** A box around a line, a curve (inside its three points) or an arc (inside its circle). */
function lineBounds(data, at) {
	const [x0, y0, cx, cy] = four(data, at + STROKE.ctrl);
	const [x1, y1, half] = four(data, at + STROKE.endW);
	if (data.getUint32(at + STROKE.meta + 12, true) === STROKE_KIND.arc) {
		const reach = x1 + half + 1;
		return [x0 - reach, y0 - reach, 2 * reach, 2 * reach];
	}
	const left = Math.min(x0, cx, x1) - half - 1;
	const top = Math.min(y0, cy, y1) - half - 1;
	const right = Math.max(x0, cx, x1) + half + 1;
	const bottom = Math.max(y0, cy, y1) + half + 1;
	return [left, top, right - left, bottom - top];
}

/** What cuts an item, or null for an item that must not show. A rect of zeros cuts nothing. */
function readClip(frame, data, at, flags) {
	if (flags & QUAD_CLIP_INDEX) return clipFromTable(frame, flags >>> 16);
	return { rect: four(data, at), radii: null };
}

function clipFromTable(frame, slot) {
	if (slot >= frame.clipCount) return null;
	const data = view(frame.clips, frame.clipCount, STRIDE.clip);
	const at = slot * STRIDE.clip;
	const radii = four(data, at + CLIP.radii).map((r) => (r > 0 ? r : 0));
	return {
		rect: four(data, at + CLIP.rect),
		radii: allZero(radii) ? null : radii,
	};
}

/** The part of a rect inside `clip` as [left, top, right, bottom], or null when nothing is left. */
function visible([x, y, w, h], clip) {
	let left = x;
	let top = y;
	let right = x + w;
	let bottom = y + h;
	if (clip && !allZero(Array.from(clip))) {
		left = Math.max(left, clip[0]);
		top = Math.max(top, clip[1]);
		right = Math.min(right, clip[0] + clip[2]);
		bottom = Math.min(bottom, clip[1] + clip[3]);
	}
	return right > left && bottom > top ? [left, top, right, bottom] : null;
}
