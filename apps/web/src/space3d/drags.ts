// Dragging a clip of a 3D scene by its handles in the preview: what its numbers are with the pointer
// somewhere else in the picture. Each starts where the pointer is pressed and answers for every point after.
import type { SceneObject } from "./scene-objects";
import { along, axesOf, cross, dot, eyeOf, meets, minus, type Point, project, rayAt, type Sight, unit, turned, type Vec } from "./sight";

/** The scene's own directions: to the right, down, and toward the viewer. */
export const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } as const satisfies Record<string, Vec>;
export type Axis = keyof typeof AXES;

/** How much a direction points along the camera's line of sight at a place: 1 is right at it, where a drag along it cannot be seen. */
export const endOn = (sight: Sight, at: Vec, way: Vec): number => Math.abs(dot(unit(minus(at, eyeOf(sight))), unit(way)));

/** More than this along the line of sight, an arrow is too short to take and a drag along it jumps. */
const SEEN = 0.92;
const DIAGONAL = { x: Math.SQRT1_2, y: -Math.SQRT1_2 };

/**
 * Where an arrow along a direction ends in the picture, this many pixels long; null behind the camera. One
 * that points at the camera or away from it is drawn aside, as on paper: toward the viewer is down and to
 * the left. `aside` is then the line of the picture it is dragged along (see asideDrag).
 */
export function arrowOf(sight: Sight, at: Vec, way: Vec, pixels: number): { tip: Point; aside?: Point } | null {
	const middle = project(sight, at);
	if (!middle) return null;
	if (endOn(sight, at, way) <= SEEN) {
		const tip = project(sight, along(at, way, pixels / middle.near));
		return tip && { tip };
	}
	const away = dot(minus(at, eyeOf(sight)), way) > 0 ? 1 : -1;
	const aside = { x: DIAGONAL.x * away, y: DIAGONAL.y * away };
	return { tip: { x: middle.x + aside.x * pixels, y: middle.y + aside.y * pixels }, aside };
}

/** Moves a place along a direction that points at the camera, by as much as the pointer goes along a line of the picture. */
export function asideDrag(sight: Sight, at: Vec, start: Point, way: Vec, aside: Point): (to: Point) => Vec {
	const near = project(sight, at)?.near;
	return ({ x, y }) => (near ? along(at, way, ((x - start.x) * aside.x + (y - start.y) * aside.y) / near) : at);
}

/** Moves a place with the pointer: as far from the camera as it is, or along one direction only. */
export function moveDrag(sight: Sight, at: Vec, start: Point, way?: Vec): (to: Point) => Vec {
	const { toward: front } = axesOf(sight.camera);
	const spot = (point: Point): number | Vec | null => {
		const ray = rayAt(sight, point);
		if (!way) {
			const far = meets(ray, at, front);
			return far === null ? null : along(ray.from, ray.toward, far);
		}
		// The point of the line that is nearest to the pointer's line.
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
		if (from === null || to === null) return last;
		last = typeof from === "number" ? along(at, way!, (to as number) - from) : at.map((value, i) => value + (to as Vec)[i] - from[i]);
		return last;
	};
}

/** Seen flatter than this (the sine of the angle), a few pixels up or down would be all the way across a floor. */
const FLAT = 0.1;

/**
 * Moves what stands on a floor along it: its foot goes with the pointer, near and far too. On a floor seen
 * from its side it only goes to the left and right. One drag takes it at most four times as far from the camera.
 */
export function floorDrag(sight: Sight, foot: Vec, start: Point): (to: Point) => Vec {
	const seen = project(sight, foot);
	const slope = seen ? rayAt(sight, seen).toward[1] : 0;
	if (!seen || Math.abs(slope) < FLAT) return moveDrag(sight, foot, start, axesOf({ ...sight.camera, roll: 0 }).right);
	return ({ x, y }) => {
		const { from, toward } = rayAt(sight, { x: seen.x + x - start.x, y: seen.y + y - start.y });
		// Up to where the floor ends in the picture, and over it.
		const down = slope > 0 ? Math.max(toward[1], slope / 4) : Math.min(toward[1], slope / 4);
		const far = (foot[1] - from[1]) / down;
		return [from[0] + toward[0] * far, foot[1], from[2] + toward[2] * far];
	};
}

/** One of a clip's turns: the number it is, and the axis a larger number turns it about, clockwise as seen along it. */
export type Turn = { path: string; value: number; axis: Vec };

/**
 * The turns of a card or a model, each about the axis that its number turns it about as it stands: a drag of one
 * changes one number, so it makes one keyframe. A card that faces the camera only turns in the picture.
 */
export function turnsOf({ kind, place, axes, rotation, turnsAbout, scale }: SceneObject): Turn[] {
	if (kind === "card") {
		const own = { path: "transform.rotate", value: place.rotate, axis: axes.toward };
		if (place.faceCamera) return [own];
		return [
			{ path: "transform.rotateX", value: place.rotateX, axis: turned([1, 0, 0], { rotate: 0, rotateX: 0, rotateY: place.rotateY }) },
			{ path: "transform.rotateY", value: place.rotateY, axis: [0, 1, 0] },
			own,
		];
	}
	if (kind !== "model" || !rotation || !turnsAbout) return [];
	const [x, y] = rotation;
	// A model turns in its file's directions (y up), x last; a mirrored one the other way around.
	const mirror = [Math.sign(scale.x) || 1, Math.sign(scale.y) || 1, 1];
	const way = mirror[0] * mirror[1];
	const [sx, cx, sy, cy] = [x, y].flatMap((degrees) => [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]);
	// Each in the model's own directions (y up): y is tipped by the turn about x, and z by both.
	const own: Vec[] = [[1, 0, 0], [0, cx, sx], [sy, -sx * cy, cx * cy]];
	return ["rotationX", "rotationY", "rotationZ"].map((path, i) => {
		const [right, up, toward] = own[i].reduce<Vec>((sum, value, j) => along(sum, turnsAbout[j], value), [0, 0, 0]);
		return { path, value: rotation[i], axis: turned([-right, up, -toward].map((value, j) => value * mirror[j] * way), place) };
	});
}

/** Two directions square to an axis and each other: from the first to the second is a quarter turn, clockwise as seen along the axis. */
function aroundOf(axis: Vec): [Vec, Vec] {
	const second = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
	return [cross(second, axis), second];
}
const onRing = (at: Vec, [first, second]: [Vec, Vec], radius: number, angle: number): Vec =>
	along(along(at, first, Math.cos(angle) * radius), second, Math.sin(angle) * radius);

/** A circle about an axis, in the direction a larger number turns. */
export function ringOf(at: Vec, axis: Vec, radius: number, points = 72): Vec[] {
	const around = aroundOf(axis);
	return Array.from({ length: points }, (_, i) => onRing(at, around, radius, (i / points) * 2 * Math.PI));
}

/** Seen from more of a side than this, a ring is dragged along its line in the picture in place of around its middle. */
const FACING = 0.35;

/** Turns about an axis by a ring of this radius around a place: how many degrees more, also past a full turn. */
export function turnDrag(sight: Sight, at: Vec, axis: Vec, radius: number, start: Point): (to: Point) => number {
	const around = aroundOf(axis);
	if (endOn(sight, at, axis) > FACING) {
		const angleAt = (point: Point): number | null => {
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
			if (now === null || before === null) return (turn * 180) / Math.PI;
			// The shorter way from the last point, so that turns add up.
			turn += Math.atan2(Math.sin(now - before), Math.cos(now - before));
			before = now;
			return (turn * 180) / Math.PI;
		};
	}
	// Where the ring was taken: its nearest point in the picture, the one in front of two.
	const steps = Array.from({ length: 144 }, (_, i) => (i / 144) * 2 * Math.PI).flatMap((angle) => {
		const seen = project(sight, onRing(at, around, radius, angle));
		return seen ? [{ angle, seen, away: Math.hypot(seen.x - start.x, seen.y - start.y) }] : [];
	});
	const closest = Math.min(...steps.map(({ away }) => away));
	const taken = steps.filter(({ away }) => away <= closest + 4).reduce<(typeof steps)[number] | undefined>((one, other) => (one && one.seen.near >= other.seen.near ? one : other), undefined);
	const next = taken && project(sight, onRing(at, around, radius, taken.angle + 1e-3));
	if (!taken || !next) return () => 0;
	const way = { x: (next.x - taken.seen.x) / 1e-3, y: (next.y - taken.seen.y) / 1e-3 };
	const square = way.x ** 2 + way.y ** 2 || 1;
	return ({ x, y }) => ((((x - start.x) * way.x + (y - start.y) * way.y) / square) * 180) / Math.PI;
}

/** Makes larger or smaller by dragging away from or toward the middle: how many times as large. */
export function scaleDrag(sight: Sight, at: Vec, start: Point): (to: Point) => number {
	const middle = project(sight, at);
	const from = middle ? Math.hypot(start.x - middle.x, start.y - middle.y) : 0;
	if (!middle || from < 1) return () => 1;
	// The other side of the middle is as small as it gets, not mirrored.
	return ({ x, y }) => Math.max(0, ((x - middle.x) * (start.x - middle.x) + (y - middle.y) * (start.y - middle.y)) / from ** 2);
}

/** How large a handle is in the scene to be this large in the picture, at a place. */
export function sizeFor(sight: Sight, at: Vec, pixels: number): number {
	const seen = project(sight, at);
	return seen ? pixels / seen.near : 0;
}

