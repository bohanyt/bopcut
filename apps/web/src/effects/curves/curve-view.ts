// How the curves graph draws a curve and moves its points: across, the brightness that goes in; up, the one
// that comes out. People read and type both as 0 to 255, the levels photo and video editors count in.
import { curveLine, type CurvePoint, MAX_CURVE_POINTS } from "./curve";

export const LEVELS = 255;
/** The least two points are apart across: one level, so each stays a point of its own when the curve is stored. */
const GAP = 1 / LEVELS;
/** Shift with an arrow key moves a point this many levels. */
const COARSE_LEVELS = 10;
/** Dragged this far off the graph, a point is let go of: far enough that reaching for the top or a corner keeps it. */
export const OFF_GRAPH_PX = 32;
const SAMPLES = 128;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A part of the graph, 0 to 1, as a level from 0 to 255. */
export const toLevel = (value: number): number => Math.round(clamp(value, 0, 1) * LEVELS);
export const fromLevel = (level: number): number => clamp(Math.round(level), 0, LEVELS) / LEVELS;

/** The curve after a change, and the point it was about. */
export interface PointChange { points: CurvePoint[]; index: number }

/** The two end points hold the curve at both sides: they move, but stay. */
export const isEndPoint = (points: readonly CurvePoint[], index: number): boolean => index <= 0 || index >= points.length - 1;

/** The point picked when a curve is opened: its first one between the ends, else the dark end. */
export const firstPoint = (points: readonly CurvePoint[]): number => (points.length > 2 ? 1 : 0);

/** The points with one moved. It stays on the graph and between its neighbours, so points never cross. */
export function movePoint({ points, index, to }: { points: readonly CurvePoint[]; index: number; to: Partial<CurvePoint> }): CurvePoint[] {
	const point = points[index];
	// A neighbour already closer than the gap (a curve from elsewhere) does not push the point away.
	const from = Math.min(point.x, index > 0 ? points[index - 1].x + GAP : 0);
	const until = Math.max(point.x, index < points.length - 1 ? points[index + 1].x - GAP : 1);
	const moved = { x: clamp(to.x ?? point.x, from, until), y: clamp(to.y ?? point.y, 0, 1) };
	return points.map((other, at) => (at === index ? moved : other));
}

/**
 * A point dragged `dx`, `dy` pixels on a graph `width` by `height` from where it was (`start`), in whole levels.
 * `fine` (Shift) moves it a fifth as far. `off` says it is far enough off the graph to be taken out; an end never is.
 */
export function dragPoint({ points, index, start, dx, dy, width, height, fine }: {
	points: readonly CurvePoint[];
	index: number;
	start: CurvePoint;
	dx: number;
	dy: number;
	width: number;
	height: number;
	fine: boolean;
}): { points: CurvePoint[]; off: boolean } {
	const scale = fine ? 0.2 : 1;
	const x = start.x + (dx * scale) / Math.max(1, width);
	const y = start.y - (dy * scale) / Math.max(1, height);
	const past = Math.max(-x * width, (x - 1) * width, -y * height, (y - 1) * height);
	return {
		points: movePoint({ points, index, to: { x: fromLevel(x * LEVELS), y: fromLevel(y * LEVELS) } }),
		off: !isEndPoint(points, index) && past > OFF_GRAPH_PX,
	};
}

/** The points after an arrow key on one: a level at a time, or ten with Shift. Null for other keys. */
export function nudgePoint({ points, index, key, shift }: { points: readonly CurvePoint[]; index: number; key: string; shift: boolean }): CurvePoint[] | null {
	const step = shift ? COARSE_LEVELS : 1;
	const { x, y } = points[index];
	switch (key) {
		case "ArrowLeft": return movePoint({ points, index, to: { x: fromLevel(toLevel(x) - step) } });
		case "ArrowRight": return movePoint({ points, index, to: { x: fromLevel(toLevel(x) + step) } });
		case "ArrowUp": return movePoint({ points, index, to: { y: fromLevel(toLevel(y) + step) } });
		case "ArrowDown": return movePoint({ points, index, to: { y: fromLevel(toLevel(y) - step) } });
		default: return null;
	}
}

/** A new point on the line at `x`, so the curve keeps its shape; the point already there if there is one. Null when the curve is full. */
export function addPoint(points: readonly CurvePoint[], x: number): PointChange | null {
	const at = fromLevel(x * LEVELS);
	const known = points.findIndex((point) => Math.abs(point.x - at) < GAP * 0.999);
	if (known !== -1) return { points: [...points], index: known };
	if (points.length >= MAX_CURVE_POINTS) return null;
	const before = points.filter((point) => point.x < at).length;
	return { points: [...points.slice(0, before), { x: at, y: curveLine(points)(at) }, ...points.slice(before)], index: before };
}

/**
 * A new point without pointing at the line: halfway from the picked one to the next (from the last one, to the
 * one before it), or in the widest space when there is no room there. Null when the curve is full.
 */
export function addPointBeside(points: readonly CurvePoint[], index: number): PointChange | null {
	if (points.length >= MAX_CURVE_POINTS) return null;
	const width = (piece: number) => points[piece + 1].x - points[piece].x;
	const beside = Math.min(index, points.length - 2);
	let piece = beside;
	if (width(beside) < 2 * GAP) for (let other = 0; other < points.length - 1; other++) if (width(other) > width(piece)) piece = other;
	return width(piece) < 2 * GAP ? null : addPoint(points, points[piece].x + width(piece) / 2);
}

/** The points without one; null for an end, which stays. */
export function removePoint(points: readonly CurvePoint[], index: number): CurvePoint[] | null {
	return isEndPoint(points, index) ? null : points.filter((_, at) => at !== index);
}

/**
 * Where a press at `x`, `y` (pixels on a graph `width` by `height`) meets the line, 0 to 1 across; null when the
 * line is more than `reach` pixels away. Measured to the line itself, so a steep part is as easy to hit as a flat one.
 */
export function pressedLine({ points, x, y, width, height, reach }: {
	points: readonly CurvePoint[]; x: number; y: number; width: number; height: number; reach: number;
}): number | null {
	const line = curveLine(points);
	const at = (px: number) => ({ x: px, y: (1 - line(px / Math.max(1, width))) * height });
	const [from, until] = [clamp(x - reach, 0, width), clamp(x + reach, 0, width)];
	let best: number | null = null;
	let nearest = reach;
	let last = at(from);
	for (let px = from; px <= until; px += 1) {
		const next = at(Math.min(until, px + 1));
		// The nearest spot on this short piece of the line.
		const [dx, dy] = [next.x - last.x, next.y - last.y];
		const length = dx * dx + dy * dy;
		const along = length ? clamp(((x - last.x) * dx + (y - last.y) * dy) / length, 0, 1) : 0;
		const away = Math.hypot(last.x + along * dx - x, last.y + along * dy - y);
		if (away <= nearest) {
			nearest = away;
			best = (last.x + along * dx) / Math.max(1, width);
		}
		last = next;
	}
	return best;
}

/** The curve as an SVG path in a box `size` wide and high. */
export function curvePath(points: readonly CurvePoint[], size: number): string {
	const line = curveLine(points);
	// Its own points too, so the line runs through each even where it turns sharply.
	const across = [...Array.from({ length: SAMPLES + 1 }, (_, step) => step / SAMPLES), ...points.map(({ x }) => x)].sort((a, b) => a - b);
	return across.map((x, step) => `${step === 0 ? "M" : "L"}${(x * size).toFixed(1)} ${((1 - line(x)) * size).toFixed(1)}`).join(" ");
}
