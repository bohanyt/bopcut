// Where the handles of something in a 3D scene are in the preview, and what is under the pointer there. A view is
// `{ sight, scale, on(point) }`: `on` gives a point of the picture in points of the page, of which `scale` are a pixel.
import { arrowOf, ARROWS, ringOf, sizeFor } from "./drag.js";
import { along, clamp, depthOf, dot, lengthOf, meets, minus, project, rayAt } from "./view.js";
import { unitsPerPixel } from "../scene.js";

/** Handles keep their size however large the clip is. A finger needs more room, and a small picture has less. */
export function handleSizes({ width, height }, isTouch) {
	const arrow = clamp(Math.min(width, height) * 0.3, 54, isTouch ? 88 : 76);
	return { arrow, ring: arrow * 0.9, badge: isTouch ? 11 : 9, hit: isTouch ? 22 : 13 };
}

const apart = (one, other) => Math.hypot(one.x - other.x, one.y - other.y);
const toward = (from, to) => {
	const length = apart(from, to) || 1;
	return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
};
const moved = (from, way, by) => ({ x: from.x + way.x * by, y: from.y + way.y * by });

/** Nearer than this, in units, counts as behind the camera. */
const NEAR = 0.01;
/** Above 0 when `point` is to the right of the way from one point to the other, as seen in the picture. */
const side = (from, to, point) => (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);

/** The shape around places of the scene in the picture, clockwise. What is behind the camera is cut off; empty when all of it is. */
export function outlineOf(sight, corners) {
	const depths = corners.map((corner) => depthOf(sight, corner) - NEAR);
	const shown = [];
	for (const [i, corner] of corners.entries()) {
		if (depths[i] >= 0) shown.push(corner);
		for (let j = 0; j < i; j++)
			if (depths[i] >= 0 !== depths[j] >= 0) shown.push(along(corner, minus(corners[j], corner), depths[i] / (depths[i] - depths[j])));
	}
	const points = shown.map((corner) => project(sight, corner)).filter(Boolean).sort((one, other) => one.x - other.x || one.y - other.y);
	if (points.length < 3) return points;
	const half = (from) => {
		const hull = [];
		for (const point of from) {
			while (hull.length > 1 && side(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
			hull.push(point);
		}
		return hull.slice(0, -1);
	};
	return [...half(points), ...half(points.reverse())];
}
export const isInside = (outline, point) => outline.length > 2 && outline.every((from, i) => side(from, outline[(i + 1) % outline.length], point) >= 0);

/** The parts of a line of the picture that are out of an outline: before it goes in, and after it comes out. */
export function outsideOf(outline, from, to) {
	const STEPS = 32;
	const at = (i) => ({ x: from.x + ((to.x - from.x) * i) / STEPS, y: from.y + ((to.y - from.y) * i) / STEPS });
	const within = Array.from({ length: STEPS + 1 }, (_, i) => i).filter((i) => isInside(outline, at(i)));
	if (!within.length) return [[from, to]];
	return [...(within[0] > 0 ? [[from, at(within[0])]] : []), ...(within.at(-1) < STEPS ? [[at(within.at(-1)), to]] : [])];
}

/** A line of the scene in the preview; null where all of it is behind the camera. */
export function lineBetween({ sight, on }, from, to) {
	const ends = outlineOf(sight, [from, to]);
	return ends.length === 2 ? ends.map(on) : null;
}
export const spotOf = ({ sight, on }, at) => {
	const seen = project(sight, at);
	return seen && on(seen);
};

/** The arrows at a place, each from `gap` points off its middle. Where one covers another, the shorter one is half as long and comes last, on top. */
export function arrowsAt(view, at, axes, { arrow, badge }, gap) {
	const middle = spotOf(view, at);
	if (!middle) return [];
	const arrows = axes
		.flatMap((axis) => {
			const end = arrowOf(view.sight, at, ARROWS[axis], arrow / view.scale);
			if (!end) return [];
			const to = view.on(end.tip);
			const way = toward(middle, to);
			return [{ axis, from: moved(middle, way, gap), to, way, isAside: !!end.aside }];
		})
		.sort((one, other) => apart(middle, other.to) - apart(middle, one.to));
	return arrows.map((each, i) => {
		const covers = arrows.slice(0, i).some(({ to }) => apart(to, each.to) < badge * 2 + 4);
		return covers ? { ...each, to: moved(middle, each.way, Math.max(gap + badge, apart(middle, each.to) - badge * 2 - 8)) } : each;
	});
}

/** The rings at a place: the half in front, which is taken, the half behind, and a spot for the letter clear of the others. */
export function ringsAt(view, at, turns, { ring }) {
	const { sight } = view;
	const radius = sizeFor(sight, at, ring / view.scale);
	if (!radius) return [];
	// A ring that faces the camera is in front all around.
	const edge = depthOf(sight, at) + radius * unitsPerPixel(sight.canvas.height) * 0.12;
	const rings = turns.map((turn) => ({
		turn,
		points: ringOf(at, turn.axis, radius).flatMap((place) => {
			const spot = spotOf(view, place);
			return spot ? [{ ...spot, front: depthOf(sight, place) <= edge }] : [];
		}),
	}));
	const badges = [];
	return rings.map(({ turn: { key, axis: _, name }, points }, i) => {
		const others = rings.flatMap(({ points: those }, j) => (j === i ? [] : those.filter((_, k) => k % 3 === 0)));
		const clear = (spot) => Math.min(...others.map((other) => apart(spot, other)), ...badges.map((other) => apart(spot, other) / 2));
		const spots = points.filter(({ front }, k) => front && k % 3 === 0);
		const badge = spots.reduce((best, spot) => (clear(spot) > clear(best) + 0.5 ? spot : best), spots[0] ?? points[0] ?? { x: 0, y: 0 });
		badges.push(badge);
		return { key, name, front: pathOf(points, true), back: pathOf(points, false), badge };
	});
}

/** The stretches of a closed line that are in front, or behind, as an SVG path. */
function pathOf(points, front) {
	return points
		.map((from, i) => {
			const to = points[(i + 1) % points.length];
			if (from.front !== front) return "";
			const joined = i > 0 && points[i - 1].front === front;
			return `${joined ? "" : `M${from.x.toFixed(1)} ${from.y.toFixed(1)}`}L${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
		})
		.join("");
}

/** Up to four corners to size a clip by: those of its outline, off its middle when it is small, and inside the preview when it is larger than that. */
export function cornersOf(outline, middle, room, least) {
	if (!outline.length) return [];
	const farthest = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => outline.reduce((best, point) => (point.x * x + point.y * y > best.x * x + best.y * y ? point : best)));
	const margin = 12;
	const isIn = middle.x >= margin && middle.y >= margin && middle.x <= room.width - margin && middle.y <= room.height - margin;
	return [...new Set(farthest)].map((corner) => {
		const way = toward(middle, corner);
		const far = Math.max(apart(middle, corner), least);
		if (!isIn) return moved(middle, way, far);
		const reach = (from, by, size) => (by > 0 ? (size - margin - from) / by : by < 0 ? (margin - from) / by : Infinity);
		return moved(middle, way, Math.max(least, Math.min(far, reach(middle.x, way.x, room.width), reach(middle.y, way.y, room.height))));
	});
}

/**
 * The flat clips and models under a point of the picture, the nearest first. `hits(thing, ray)` says how far along the
 * line the surface of a model is, or null when it goes past it.
 */
export function thingsAt(sight, things, point, hits) {
	const ray = rayAt(sight, point);
	const farTo = (thing) => {
		if (thing.kind === "card" && thing.corners.length === 4) {
			const [corner, right, , down] = thing.corners;
			const far = meets(ray, corner, thing.axes.toward);
			if (far === null) return null;
			const from = minus(along(ray.from, ray.toward, far), corner);
			const isOn = (end) => {
				const edge = minus(end, corner);
				const share = dot(from, edge) / (lengthOf(edge) ** 2 || 1);
				return share >= 0 && share <= 1;
			};
			return isOn(right) && isOn(down) ? far : null;
		}
		if (!thing.corners.length) return null;
		if (thing.kind === "model") return hits(thing, ray);
		// Letters in 3D are taken anywhere in their box, as flat ones are.
		return isInside(outlineOf(sight, thing.corners), point) ? lengthOf(minus(thing.at, ray.from)) : null;
	};
	return things
		.map((thing, order) => ({ thing, order, far: farTo(thing) }))
		.filter(({ far }) => far !== null)
		.sort((one, other) => one.far - other.far || other.order - one.order)
		.map(({ thing }) => thing);
}
