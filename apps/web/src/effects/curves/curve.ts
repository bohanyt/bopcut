// Curves: what each brightness becomes, as points from 0 (black) to 1 (white) with a smooth line through
// them. A curve is stored as text ("0/0 0.25/0.18 1/1", an x and a y for each point) like any other setting,
// and the four of a clip are baked into one small table for the GPU.
import type { EffectTable } from "@/effects/table";

export interface CurvePoint { x: number; y: number }

/** The curve that changes nothing. */
export const STRAIGHT_CURVE = "0/0 1/1";
export const MAX_CURVE_POINTS = 16;
/** Points closer together than this are one point: less than half a step of 255. */
export const MIN_POINT_GAP = 0.002;
/** One step for each brightness an 8-bit picture can have, so none falls between two steps. */
const CURVE_STEPS = 256;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** The points sorted, inside 0 to 1, one for each place (the two ends of the curve always stay); null when fewer than two are left. */
export function tidyPoints(points: readonly CurvePoint[]): CurvePoint[] | null {
	const sorted = points.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
		.map(({ x, y }) => ({ x: round(clamp01(x)), y: round(clamp01(y)) }))
		.sort((a, b) => a.x - b.x);
	const kept: CurvePoint[] = [];
	const last = sorted[sorted.length - 1];
	for (const point of sorted) {
		if (!kept.length || point.x - kept[kept.length - 1].x >= MIN_POINT_GAP) kept.push(point);
		// Too close to the last point: that one says what white becomes, so the other goes.
		else if (point === last && kept.length > 1) kept[kept.length - 1] = point;
	}
	return kept.length >= 2 && kept.length <= MAX_CURVE_POINTS ? kept : null;
}

export const curveText = (points: readonly CurvePoint[]): string => points.map(({ x, y }) => `${round(x)}/${round(y)}`).join(" ");

/**
 * A curve as someone gave it, as it is stored: text, or a list of `[x, y]` points (how agents give one).
 * Null when it is not at least two points from 0 to 1.
 */
export function readCurveInput(value: unknown): string | null {
	const pairs: unknown = typeof value === "string" ? value.trim().split(/\s+/).map((pair) => pair.split("/").map((part) => (part ? Number(part) : Number.NaN))) : value;
	if (!Array.isArray(pairs)) return null;
	const points: CurvePoint[] = [];
	for (const pair of pairs) {
		if (!Array.isArray(pair) || pair.length !== 2) return null;
		const [x, y] = pair as unknown[];
		if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
		points.push({ x, y });
	}
	const tidy = tidyPoints(points);
	return tidy && curveText(tidy);
}

/** The points of a stored curve; a straight line when what is stored cannot be read. */
export function curvePoints(value: unknown): CurvePoint[] {
	const text = readCurveInput(value) ?? STRAIGHT_CURVE;
	return text.split(" ").map((pair) => {
		const [x, y] = pair.split("/").map(Number);
		return { x, y };
	});
}

/** Whether the curve changes nothing: every point on the diagonal, from black to white. */
export function isStraight(points: readonly CurvePoint[]): boolean {
	return points[0].x === 0 && points[points.length - 1].x === 1 && points.every(({ x, y }) => x === y);
}

/**
 * The smooth line through the points. It never turns between two points (a monotone cubic, as PCHIP), so
 * dragging one up does not push the line down somewhere else. Before the first point and after the last
 * it stays level.
 */
export function curveLine(points: readonly CurvePoint[]): (x: number) => number {
	const last = points.length - 1;
	const width = points.slice(1).map((point, index) => point.x - points[index].x);
	const slope = points.slice(1).map((point, index) => (point.y - points[index].y) / width[index]);
	const tangent = points.map((_, index) => {
		if (last === 1) return slope[0];
		if (index > 0 && index < last) {
			const before = slope[index - 1], after = slope[index];
			if (before * after <= 0) return 0;
			const a = 2 * width[index] + width[index - 1], b = width[index] + 2 * width[index - 1];
			return (a + b) / (a / before + b / after);
		}
		// The ends follow their two nearest pieces, held back so the line does not overshoot.
		const [near, far, nearWidth, farWidth] = index === 0
			? [slope[0], slope[1], width[0], width[1]]
			: [slope[last - 1], slope[last - 2], width[last - 1], width[last - 2]];
		const end = ((2 * nearWidth + farWidth) * near - nearWidth * far) / (nearWidth + farWidth);
		if (end * near <= 0) return 0;
		return near * far <= 0 && Math.abs(end) > Math.abs(3 * near) ? 3 * near : end;
	});
	return (x) => {
		if (x <= points[0].x) return points[0].y;
		if (x >= points[last].x) return points[last].y;
		let piece = 0;
		while (x > points[piece + 1].x) piece++;
		const h = width[piece];
		const t = (x - points[piece].x) / h;
		const value = (2 * t ** 3 - 3 * t ** 2 + 1) * points[piece].y + (t ** 3 - 2 * t ** 2 + t) * h * tangent[piece]
			+ (3 * t ** 2 - 2 * t ** 3) * points[piece + 1].y + (t ** 3 - t ** 2) * h * tangent[piece + 1];
		return clamp01(value);
	};
}

export type CurveSet = { master: unknown; red: unknown; green: unknown; blue: unknown };

/** The last tables baked, the one asked for longest ago first: the clips that play ask for the same ones for every frame. */
const baked = new Map<string, EffectTable | null>();
const KEPT_TABLES = 32;

/** The four curves as one table, each channel's own curve first and the master after it; null when they change nothing. */
export function curvesTable(curves: CurveSet): EffectTable | null {
	const [master, red, green, blue] = [curves.master, curves.red, curves.green, curves.blue].map(curvePoints);
	const key = [master, red, green, blue].map(curveText).join("|");
	let table = baked.get(key) ?? null;
	if (baked.has(key)) {
		baked.delete(key);
		baked.set(key, table);
		return table;
	}
	if (![master, red, green, blue].every(isStraight)) {
		const all = curveLine(master);
		const lines = [red, green, blue].map(curveLine);
		const values = new Float32Array(CURVE_STEPS * 4);
		for (let step = 0; step < CURVE_STEPS; step++) {
			for (const [channel, line] of lines.entries()) values[step * 4 + channel] = all(line(step / (CURVE_STEPS - 1)));
		}
		table = { id: `curves:${key}`, width: CURVE_STEPS, height: 1, depth: 1, values };
	}
	baked.set(key, table);
	if (baked.size > KEPT_TABLES) baked.delete(baked.keys().next().value as string);
	return table;
}
