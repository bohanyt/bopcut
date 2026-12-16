// Where the handles of a clip in an open 3D scene are in the preview, in its own pixels (pure).
import { type Axis, arrowOf, ringOf, sizeFor, type Turn } from "@/space3d/drags";
import { outlineOf } from "@/space3d/scene-objects";
import { depthOf, type Point, project, type Sight, type Vec } from "@/space3d/sight";
import { unitsPerPixel } from "@/space3d/units";
import { clamp } from "@/utils/math";
import { ARROWS } from "./controllers/scene3d-controller";

export type View = {
	sight: Sight;
	/** Screen pixels in a canvas pixel. */
	scale: number;
	toScreen: (point: Point) => Point;
};
export type HandleSizes = { arrow: number; ring: number; badge: number; hit: number };

/** Handles keep their size however large the clip is; a finger needs more room, a small picture has less. */
export function handleSizes(picture: { width: number; height: number }, coarse: boolean): HandleSizes {
	const arrow = clamp({ value: Math.min(picture.width, picture.height) * 0.3, min: 54, max: coarse ? 88 : 76 });
	return { arrow, ring: arrow * 0.9, badge: coarse ? 11 : 9, hit: coarse ? 22 : 13 };
}

const apart = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.y - other.y);
const toward = (from: Point, to: Point): Point => {
	const length = apart(from, to) || 1;
	return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
};
const moved = (from: Point, way: Point, by: number): Point => ({ x: from.x + way.x * by, y: from.y + way.y * by });

/** A line of the scene in the preview; null where all of it is behind the camera. */
export function lineBetween({ sight, toScreen }: View, from: Vec, to: Vec): [Point, Point] | null {
	const ends = outlineOf(sight, [from, to]);
	return ends.length === 2 ? [toScreen(ends[0]), toScreen(ends[1])] : null;
}

export const spotOf = ({ sight, toScreen }: View, at: Vec): Point | null => {
	const seen = project(sight, at);
	return seen && toScreen(seen);
};

export type Arrow = { axis: Axis; from: Point; to: Point; way: Point; aside: boolean };

/** The arrows at a place, each from `gap` pixels off its middle. */
export function arrowsAt(view: View, at: Vec, axes: readonly Axis[], { arrow }: HandleSizes, gap: number): Arrow[] {
	const middle = spotOf(view, at);
	if (!middle) return [];
	return axes.flatMap((axis) => {
		const end = arrowOf(view.sight, at, ARROWS[axis], arrow / view.scale);
		if (!end) return [];
		const to = view.toScreen(end.tip);
		const way = toward(middle, to);
		return [{ axis, from: moved(middle, way, gap), to, way, aside: end.aside !== undefined }];
	});
}

export type Ring = { path: string; name: Axis; front: string; back: string; badge: Point };

const NAMES: Readonly<Record<string, Axis>> = { rotateX: "x", rotateY: "y", rotate: "z", rotationX: "x", rotationY: "y", rotationZ: "z" };
export const axisOfTurn = (path: string): Axis => NAMES[path.split(".").at(-1) ?? ""] ?? "z";

/** The turn rings at a place: the half in front, which is taken, the half behind, and a spot for its letter clear of the others. */
export function ringsAt(view: View, at: Vec, turns: readonly Turn[], { ring }: HandleSizes): Ring[] {
	const { sight } = view;
	const radius = sizeFor(sight, at, ring / view.scale);
	if (!radius) return [];
	// A ring that faces the camera is in front all around.
	const edge = depthOf(sight, at) + radius * unitsPerPixel(sight.canvas.height) * 0.12;
	const rings = turns.map((turn) => ({
		turn,
		points: ringOf(at, turn.axis, radius).flatMap((point) => {
			const spot = spotOf(view, point);
			return spot ? [{ ...spot, front: depthOf(sight, point) <= edge }] : [];
		}),
	}));
	const badges: Point[] = [];
	return rings.map(({ turn: { path }, points }, i) => {
		const others = rings.flatMap(({ points: those }, j) => (j === i ? [] : those.filter((_, k) => k % 3 === 0)));
		const clear = (spot: Point) => Math.min(...others.map((other) => apart(spot, other)), ...badges.map((other) => apart(spot, other) / 2));
		const spots = points.filter(({ front }, k) => front && k % 3 === 0);
		const badge = spots.reduce((best, spot) => (clear(spot) > clear(best) + 0.5 ? spot : best), spots[0] ?? points[0] ?? { x: 0, y: 0 });
		badges.push(badge);
		return { path, name: axisOfTurn(path), front: pathOf(points, true), back: pathOf(points, false), badge };
	});
}

/** The stretches of a closed line that are in front, or behind, as an SVG path. */
function pathOf(points: readonly (Point & { front: boolean })[], front: boolean): string {
	return points.map((from, i) => {
		const to = points[(i + 1) % points.length];
		if (from.front !== front) return "";
		const joined = i > 0 && points[i - 1].front === front;
		return `${joined ? "" : `M${from.x.toFixed(1)} ${from.y.toFixed(1)}`}L${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
	}).join("");
}

/**
 * Up to four corners to scale a clip by: those of its outline, off its middle when it is small and inside
 * the preview when it is larger than that.
 */
export function cornersOf(outline: readonly Point[], middle: Point, room: { width: number; height: number }, least: number): Point[] {
	const ways = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
	const farthest = ways.flatMap(([x, y]) => (outline.length ? [outline.reduce((best, point) => (point.x * x + point.y * y > best.x * x + best.y * y ? point : best))] : []));
	const margin = 12;
	const isInside = ({ x, y }: Point) => x >= margin && y >= margin && x <= room.width - margin && y <= room.height - margin;
	return [...new Set(farthest)].map((corner) => {
		const way = toward(middle, corner);
		const far = Math.max(apart(middle, corner), least);
		if (!isInside(middle)) return moved(middle, way, far);
		const reach = (from: number, by: number, size: number) => (by > 0 ? (size - margin - from) / by : by < 0 ? (margin - from) / by : Infinity);
		return moved(middle, way, Math.max(least, Math.min(far, reach(middle.x, way.x, room.width), reach(middle.y, way.y, room.height))));
	});
}

/** Where the edge of the preview is toward something that is not in it; null when it is. */
export function edgeToward(spot: Point | null, room: { width: number; height: number }, margin: number): Point | null {
	if (spot && spot.x >= 0 && spot.y >= 0 && spot.x <= room.width && spot.y <= room.height) return null;
	const { x, y } = spot ?? { x: room.width / 2, y: room.height };
	return { x: clamp({ value: x, min: margin, max: room.width - margin }), y: clamp({ value: y, min: margin, max: room.height - margin }) };
}
