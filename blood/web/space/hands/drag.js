// Dragging something of a 3D scene by its handles: where it is with the pointer somewhere else in the picture. Each of
// these starts where the pointer is pressed, and answers for every point after that. Places and points as in view.js.
import { along, axesOf, cross, dot, eyeOf, meets, minus, project, rayAt, unit } from "./view.js";

/** The scene's own ways: to the right, down, and toward the viewer. */
export const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
/** The arrows. That of y points up, as things stand; its number grows downward. */
export const ARROWS = { ...AXES, y: [0, -1, 0] };

/** How much a way points along the line of sight at a place: 1 is right at the camera, where a drag along it can't be seen. */
export const endOn = (sight, at, way) => Math.abs(dot(unit(minus(at, eyeOf(sight))), unit(way)));
/** Above this an arrow is too short to take, and a drag along it jumps. */
const SEEN = 0.92;

/**
 * Where an arrow along a way ends in the picture, so many pixels long; null behind the camera. One that points at the
 * camera is drawn aside, as on paper, where toward the viewer is down and to the left: `aside` is the line of the
 * picture it is dragged along then.
 */
export function arrowOf(sight, at, way, pixels) {
	const middle = project(sight, at);
	if (!middle) return null;
	if (endOn(sight, at, way) <= SEEN) {
		const tip = project(sight, along(at, way, pixels / middle.near));
		return tip && { tip };
	}
	const away = Math.SQRT1_2 * (dot(minus(at, eyeOf(sight)), way) > 0 ? 1 : -1);
	return { tip: { x: middle.x + away * pixels, y: middle.y - away * pixels }, aside: { x: away, y: -away } };
}

/** Moves a place along a way that points at the camera, by as much as the pointer goes along a line of the picture. */
export function asideDrag(sight, at, start, way, aside) {
	const near = project(sight, at)?.near;
	return ({ x, y }) => (near ? along(at, way, ((x - start.x) * aside.x + (y - start.y) * aside.y) / near) : at);
}

/** Moves a place with the pointer: as far from the camera as it is, or along one way only. */
export function moveDrag(sight, at, start, way) {
	const { toward: front } = axesOf(sight.camera);
	const spot = (point) => {
		const ray = rayAt(sight, point);
		if (!way) {
			const far = meets(ray, at, front);
			return far === null ? null : along(ray.from, ray.toward, far);
		}
		// The place on the line that is nearest to the pointer's line.
		const apart = minus(at, ray.from);
		const slant = dot(way, ray.toward);
		const square = 1 - slant * slant;
		if (square < 1e-3) return null;
		const far = (slant * dot(ray.toward, apart) - dot(way, apart)) / square;
		// Past the horizon the lines are nearest behind the camera.
		return dot(minus(along(at, way, far), ray.from), ray.toward) > 0 ? far : null;
	};
	const from = spot(start);
	let last = at;
	return (point) => {
		const to = spot(point);
		if (from !== null && to !== null) last = way ? along(at, way, to - from) : at.map((value, i) => value + to[i] - from[i]);
		return last;
	};
}

/** Seen flatter than this, the sine of the angle, a few pixels up or down would be all the way across a floor. */
const FLAT = 0.1;

/**
 * Moves what stands on a floor along it: its foot goes with the pointer, near and far too. On a floor that is seen from
 * its side it goes to the left and right only. One drag takes it at most four times as far from the camera.
 */
export function floorDrag(sight, foot, start) {
	const seen = project(sight, foot);
	const slope = seen ? rayAt(sight, seen).toward[1] : 0;
	if (!seen || Math.abs(slope) < FLAT) return moveDrag(sight, foot, start, axesOf({ ...sight.camera, roll: 0 }).right);
	return ({ x, y }) => {
		const { from, toward } = rayAt(sight, { x: seen.x + x - start.x, y: seen.y + y - start.y });
		const down = slope > 0 ? Math.max(toward[1], slope / 4) : Math.min(toward[1], slope / 4);
		const far = (foot[1] - from[1]) / down;
		return [from[0] + toward[0] * far, foot[1], from[2] + toward[2] * far];
	};
}

/** Two ways square to an axis and each other. From the first to the second is a quarter turn, clockwise along the axis. */
function aroundOf(axis) {
	const second = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
	return [cross(second, axis), second];
}
const onRing = (at, [first, second], radius, angle) => along(along(at, first, Math.cos(angle) * radius), second, Math.sin(angle) * radius);

/** The places of a circle about an axis, in the direction a larger number turns. */
export function ringOf(at, axis, radius, many = 72) {
	const around = aroundOf(axis);
	return Array.from({ length: many }, (_, i) => onRing(at, around, radius, (i / many) * 2 * Math.PI));
}

/** Seen from more of a side than this, a ring is dragged along its line in the picture in place of around its middle. */
const FACING = 0.35;

/** Turns about an axis by a ring of this radius around a place: how many degrees more, also past a full turn. */
export function turnDrag(sight, at, axis, radius, start) {
	const around = aroundOf(axis);
	if (endOn(sight, at, axis) > FACING) {
		const angleAt = (point) => {
			const ray = rayAt(sight, point);
			const far = meets(ray, at, axis);
			if (far === null) return null;
			const from = minus(along(ray.from, ray.toward, far), at);
			return Math.atan2(dot(from, around[1]), dot(from, around[0]));
		};
		let before = angleAt(start);
		let turn = 0;
		return (point) => {
			const now = angleAt(point);
			if (now !== null && before !== null) {
				// The shorter way from the last point, so that turns add up.
				turn += Math.atan2(Math.sin(now - before), Math.cos(now - before));
				before = now;
			}
			return (turn * 180) / Math.PI;
		};
	}
	// Where the ring was taken: its nearest place in the picture, the one in front of two.
	const steps = Array.from({ length: 144 }, (_, i) => (i / 144) * 2 * Math.PI).flatMap((angle) => {
		const seen = project(sight, onRing(at, around, radius, angle));
		return seen ? [{ angle, seen, away: Math.hypot(seen.x - start.x, seen.y - start.y) }] : [];
	});
	const least = Math.min(...steps.map(({ away }) => away));
	const [taken] = steps.filter(({ away }) => away <= least + 4).sort((one, other) => other.seen.near - one.seen.near);
	const next = taken && project(sight, onRing(at, around, radius, taken.angle + 1e-3));
	if (!next) return () => 0;
	const way = { x: (next.x - taken.seen.x) / 1e-3, y: (next.y - taken.seen.y) / 1e-3 };
	const square = way.x ** 2 + way.y ** 2 || 1;
	return ({ x, y }) => ((((x - start.x) * way.x + (y - start.y) * way.y) / square) * 180) / Math.PI;
}

/** Larger or smaller by dragging away from the middle or toward it: how many times as large. */
export function scaleDrag(sight, at, start) {
	const middle = project(sight, at);
	const from = middle ? Math.hypot(start.x - middle.x, start.y - middle.y) : 0;
	if (from < 1) return () => 1;
	// The other side of the middle is as small as it gets, not mirrored.
	return ({ x, y }) => Math.max(0, ((x - middle.x) * (start.x - middle.x) + (y - middle.y) * (start.y - middle.y)) / from ** 2);
}

/** How large something is in the scene to be this large in the picture, at a place. */
export function sizeFor(sight, at, pixels) {
	const seen = project(sight, at);
	return seen ? pixels / seen.near : 0;
}

const NAMES = ["x", "y", "z"];
/** The way the line of a caught one goes: the one it is easiest seen against. */
const LINE = { x: AXES.y, y: AXES.x, z: AXES.x };

/**
 * A moved place, caught where it is within so many pixels of the picture of the middle of the scene, or of standing on
 * the ground, with the lines that show it. Only ways it moved in catch. `below`: how far its lowest place is under it.
 */
export function caught({ sight, from, to, pixels, ground, below = 0 }) {
	const near = project(sight, to)?.near;
	if (!near) return { place: to, lines: [] };
	const place = [...to];
	const stops = [];
	for (const [i, axis] of NAMES.entries()) {
		if (Math.abs(to[i] - from[i]) < 1e-6) continue;
		const spots = [{ value: 0 }];
		if (axis === "y" && ground !== undefined) spots.push({ value: ground - below, at: ground });
		const [best] = spots.sort((one, other) => Math.abs(one.value - to[i]) - Math.abs(other.value - to[i]));
		if (Math.abs(best.value - to[i]) * near > pixels) continue;
		place[i] = best.value;
		stops.push({ axis, at: best.at });
	}
	const half = sight.canvas.height / 2;
	return {
		place,
		lines: stops.map(({ axis, at }) => {
			const middle = at === undefined ? place : [place[0], at, place[2]];
			return [along(middle, LINE[axis], -half), along(middle, LINE[axis], half)];
		}),
	};
}

/** A foot this share of the height over the floor, or into it, still stands on it: files are never exact. And so many pixels at least. */
const [LOOSE, LEAST] = [0.05, 4];
const rangesOf = (corners) => [0, 1, 2].map((i) => [Math.min(...corners.map((corner) => corner[i])), Math.max(...corners.map((corner) => corner[i]))]);

/**
 * The middle under a model that stands on the ground or on another model; null for one in the air and for anything else.
 * `others` don't move along with it, and `hits(thing, ray)` says how far along a line the surface of a model is.
 */
export function footOf({ kind, corners }, others, hits) {
	if (kind !== "model" || !corners.length) return null;
	const [x, y, z] = rangesOf(corners);
	const foot = [(x[0] + x[1]) / 2, y[1], (z[0] + z[1]) / 2];
	const loose = Math.max((y[1] - y[0]) * LOOSE, LEAST);
	const isUnder = (other) => {
		if (other.kind === "ground") return Math.abs(other.at[1] - foot[1]) <= loose;
		if (other.kind !== "model" || !other.corners.length) return false;
		const around = rangesOf(other.corners);
		if (foot.some((value, i) => value < around[i][0] - loose || value > around[i][1] + loose)) return false;
		const far = hits(other, { from: [foot[0], foot[1] - loose, foot[2]], toward: AXES.y });
		return far !== null && far <= 2 * loose;
	};
	return others.some(isUnder) ? foot : null;
}
