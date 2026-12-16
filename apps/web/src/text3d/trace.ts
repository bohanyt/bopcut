// The outline of a drawn letter, from its pixels: the browser draws text with any font but does not give
// its shapes. A letter drawn large has soft edges that tell where the edge is to a fraction of a pixel; straight
// sides, curves and corners are found again from those, so the outline is as sharp as the font's own.

export type Pixels = { data: ArrayLike<number>; width: number; height: number };
/** A point of an outline; `corner`: the sides on it are not one smooth curve. */
export type OutlinePoint = { x: number; y: number; corner: boolean };
/** A closed line with what it goes around on its left as seen with y down: outer lines and holes go opposite ways. */
export type Outline = OutlinePoint[];

type Point = { x: number; y: number };

/** How far back and ahead of a point its two sides are looked at for a corner, in pixels along the line; the nearest ones are rounded by the pixels. */
const AHEAD = 12;
const ROUNDED = 2.5;
/** Two sides that turn more than this at a point make a corner. */
const CORNER = (28 * Math.PI) / 180;
/** How far from the edge in the pixels a curve may be. */
const OFF = 0.22;
/** A curve turns this much from one point to the next at most. */
const TURN = (7 * Math.PI) / 180;
/** Specks smaller than this many pixels are not part of a letter. */
const SPECK = 12;

const minus = (one: Point, other: Point): Point => ({ x: one.x - other.x, y: one.y - other.y });
const dot = (one: Point, other: Point): number => one.x * other.x + one.y * other.y;
const cross = (one: Point, other: Point): number => one.x * other.y - one.y * other.x;
const unit = ({ x, y }: Point): Point => { const length = Math.hypot(x, y) || 1; return { x: x / length, y: y / length }; };

export const areaOf = (outline: readonly Point[]): number =>
	outline.reduce((sum, point, i) => sum + cross(point, outline[(i + 1) % outline.length]), 0) / 2;

/** The lines along which the alpha of the pixels is half, between the middles of the pixels. */
function edgesOf({ data, width, height }: Pixels): Point[][] {
	// One empty pixel around, so that every line closes.
	const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x]);
	const half = 127.5;
	// Each crossing is on a side between two pixels: (x, y, across or down) as one number.
	const row = width + 2;
	const sideId = (x: number, y: number, down: 0 | 1) => ((y + 1) * row + x + 1) * 2 + down;
	const next = new Map<number, number>();
	const points = new Map<number, Point>();
	const cut = (x: number, y: number, down: 0 | 1) => {
		const id = sideId(x, y, down);
		if (!points.has(id)) {
			const [one, other] = [at(x, y), down ? at(x, y + 1) : at(x + 1, y)];
			const share = (half - one) / (other - one);
			points.set(id, down ? { x: x + 0.5, y: y + 0.5 + share } : { x: x + 0.5 + share, y: y + 0.5 });
		}
		return id;
	};
	for (let y = -1; y < height; y++) {
		for (let x = -1; x < width; x++) {
			const [a, b, c, d] = [at(x, y) > half, at(x + 1, y) > half, at(x + 1, y + 1) > half, at(x, y + 1) > half];
			const kind = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0);
			if (kind === 0 || kind === 15) continue;
			const [top, right, bottom, left] = [() => cut(x, y, 0), () => cut(x + 1, y, 1), () => cut(x, y + 1, 0), () => cut(x, y, 1)];
			const link = (from: () => number, to: () => number) => next.set(from(), to());
			// The inside on the right of the way, as seen with y down.
			if (kind === 1) link(top, left);
			else if (kind === 2) link(right, top);
			else if (kind === 3) link(right, left);
			else if (kind === 4) link(bottom, right);
			else if (kind === 6) link(bottom, top);
			else if (kind === 7) link(bottom, left);
			else if (kind === 8) link(left, bottom);
			else if (kind === 9) link(top, bottom);
			else if (kind === 11) link(right, bottom);
			else if (kind === 12) link(left, right);
			else if (kind === 13) link(top, right);
			else if (kind === 14) link(left, top);
			// Two corners opposite each other: joined when the middle is inside.
			else if (kind === 5) { const joined = at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1) > 2 * 255; link(top, joined ? right : left); link(bottom, joined ? left : right); }
			else { const joined = at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1) > 2 * 255; link(right, joined ? bottom : top); link(left, joined ? top : bottom); }
		}
	}
	const loops: Point[][] = [];
	for (const first of [...next.keys()]) {
		if (!next.has(first)) continue;
		const loop: Point[] = [];
		for (let id = first; next.has(id);) {
			loop.push(points.get(id)!);
			const to = next.get(id)!;
			next.delete(id);
			id = to;
		}
		if (Math.abs(areaOf(loop)) >= SPECK) loops.push(loop);
	}
	return loops;
}

/** The straight line nearest to some points, through their middle. */
function lineOf(points: readonly Point[]): { at: Point; way: Point } {
	const at = { x: points.reduce((sum, { x }) => sum + x, 0) / points.length, y: points.reduce((sum, { y }) => sum + y, 0) / points.length };
	let [xx, xy, yy] = [0, 0, 0];
	for (const point of points) {
		const { x, y } = minus(point, at);
		xx += x * x; xy += x * y; yy += y * y;
	}
	const angle = Math.atan2(2 * xy, xx - yy) / 2;
	const way = { x: Math.cos(angle), y: Math.sin(angle) };
	return { at, way: dot(way, minus(points[points.length - 1], points[0])) < 0 ? { x: -way.x, y: -way.y } : way };
}

/** The corners of an edge: where in it, and where the two sides meet. */
function cornersOf(edge: readonly Point[]): { index: number; at: Point }[] {
	const n = edge.length;
	const far = [0];
	for (let i = 1; i <= n; i++) far.push(far[i - 1] + Math.hypot(edge[i % n].x - edge[i - 1].x, edge[i % n].y - edge[i - 1].y));
	const around = far[n];
	// Smaller letters' lines have shorter sides.
	const ahead = Math.min(AHEAD, around / 8);
	const side = (index: number, way: 1 | -1, reach: number): Point[] => {
		const found: Point[] = [];
		for (let step = 1; step < n; step++) {
			const i = index + way * step;
			const wrapped = ((i % n) + n) % n;
			const away = Math.abs(far[wrapped] + (Math.floor(i / n)) * around - far[index]);
			if (away > reach) break;
			if (away >= ROUNDED) found.push(edge[wrapped]);
		}
		return way === 1 ? found : found.reverse();
	};
	const turns = edge.map((_, index) => {
		const [before, after] = [side(index, -1, ahead), side(index, 1, ahead)];
		if (before.length < 3 || after.length < 3) return { turn: 0, at: edge[index] };
		const [one, other] = [lineOf(before), lineOf(after)];
		const angle = (from: Point, to: Point) => Math.atan2(cross(from, to), dot(from, to));
		const wide = angle(one.way, other.way);
		// A tight curve turns less the nearer its sides are looked at, a corner does not: what is left right at the point counts.
		const [close, closer] = [side(index, -1, ahead / 2), side(index, 1, ahead / 2)];
		const narrow = close.length < 2 || closer.length < 2 ? wide : angle(lineOf(close).way, lineOf(closer).way);
		const turn = Math.max(0, Math.sign(wide) * (wide - (wide - narrow) * ((ROUNDED + ahead) / (ahead / 2))));
		const slant = cross(one.way, other.way);
		const along = Math.abs(slant) < 1e-6 ? 0 : cross(minus(other.at, one.at), other.way) / slant;
		return { turn, at: { x: one.at.x + one.way.x * along, y: one.at.y + one.way.y * along } };
	});
	const corners: { index: number; at: Point }[] = [];
	for (let i = 0; i < n; i++) {
		if (turns[i].turn < CORNER) continue;
		// The sharpest of its neighbours, the first of equal ones.
		let sharpest = true;
		for (let step = 1; step < n && sharpest; step++) {
			const [after, before] = [(i + step) % n, (i - step + n) % n];
			const near = (index: number) => { const away = Math.abs(far[index] - far[i]); return Math.min(away, around - away) <= ahead * 0.6; };
			if (!near(after) && !near(before)) break;
			if ((near(after) && turns[after].turn > turns[i].turn) || (near(before) && turns[before].turn >= turns[i].turn)) sharpest = false;
		}
		// The sides of a tight curve meet far outside it.
		if (sharpest && Math.hypot(turns[i].at.x - edge[i].x, turns[i].at.y - edge[i].y) < ahead * 0.5) corners.push({ index: i, at: turns[i].at });
	}
	return corners;
}

/** Points of a cubic curve at `t`, with its first point, its last one, and the ones that pull it. */
const curveAt = ([a, b, c, d]: readonly Point[], t: number): Point => {
	const s = 1 - t;
	const [p, q, r, u] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
	return { x: a.x * p + b.x * q + c.x * r + d.x * u, y: a.y * p + b.y * q + c.y * r + d.y * u };
};

/** Fits curves to points, each as far as it stays near them. `ends`: which way the line goes at its first and last point, if that is known. */
function curvesThrough(points: readonly Point[], first: Point, last: Point): Point[][] {
	const far = [0];
	for (let i = 1; i < points.length; i++) far.push(far[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
	const total = far[far.length - 1];
	if (points.length < 4 || total < 2) return [[points[0], points[0], points[points.length - 1], points[points.length - 1]]];
	let places = far.map((value) => value / total);
	const [start, end] = [points[0], points[points.length - 1]];
	let worst = 0, at = 0, curve: Point[] = [];
	for (let pass = 0; pass < 6; pass++) {
		// Least squares for how far the two pulling points are along the ends' directions.
		let [aa, ab, bb, ar, br] = [0, 0, 0, 0, 0];
		for (const [i, point] of points.entries()) {
			const t = places[i], s = 1 - t;
			const [p, q] = [3 * s * s * t, 3 * s * t * t];
			const base = curveAt([start, start, end, end], t);
			const rest = minus(point, base);
			aa += p * p; ab += p * q * dot(first, last); bb += q * q; ar += p * dot(first, rest); br += q * dot(last, rest);
		}
		const size = aa * bb - ab * ab;
		let [one, two] = size > 1e-9 ? [(ar * bb - br * ab) / size, (br * aa - ar * ab) / size] : [0, 0];
		const span = Math.hypot(end.x - start.x, end.y - start.y);
		if (!(one > span * 1e-3) || !(two > span * 1e-3) || one > total * 2 || two > total * 2) [one, two] = [span / 3, span / 3];
		curve = [start, { x: start.x + first.x * one, y: start.y + first.y * one }, { x: end.x + last.x * two, y: end.y + last.y * two }, end];
		[worst, at] = [0, 0];
		// Each point's nearest place on the curve, one step closer every pass.
		places = places.map((t, i) => {
			const on = curveAt(curve, t), off = minus(on, points[i]);
			const away = Math.hypot(off.x, off.y);
			if (away > worst) [worst, at] = [away, i];
			const s = 1 - t;
			const [a, b, c, d] = curve;
			const speed = { x: 3 * (s * s * (b.x - a.x) + 2 * s * t * (c.x - b.x) + t * t * (d.x - c.x)), y: 3 * (s * s * (b.y - a.y) + 2 * s * t * (c.y - b.y) + t * t * (d.y - c.y)) };
			const bend = { x: 6 * (s * (c.x - 2 * b.x + a.x) + t * (d.x - 2 * c.x + b.x)), y: 6 * (s * (c.y - 2 * b.y + a.y) + t * (d.y - 2 * c.y + b.y)) };
			const below = dot(speed, speed) + dot(off, bend);
			return Math.abs(below) < 1e-9 ? t : Math.max(0, Math.min(1, t - dot(off, speed) / below));
		});
		if (worst <= OFF) return [curve];
	}
	at = Math.max(1, Math.min(points.length - 2, at));
	const near = points.slice(Math.max(0, at - 4), at + 5);
	const way = lineOf(near).way;
	return [...curvesThrough(points.slice(0, at + 1), first, { x: -way.x, y: -way.y }), ...curvesThrough(points.slice(at), way, last)];
}

/** A part of an edge between two corners (or a whole edge without one), as points that turn little from one to the next. */
function smoothed(points: readonly Point[], closed: boolean): Point[] {
	const straight = lineOf(points);
	const isStraight = !closed && points.every((point) => Math.abs(cross(straight.way, minus(point, straight.at))) <= OFF * 1.5);
	if (isStraight) return [points[0]];
	const count = Math.min(6, Math.floor(points.length / 3));
	const first = closed ? lineOf([...points.slice(-5, -1), ...points.slice(0, 5)]).way : lineOf(points.slice(0, Math.max(2, count))).way;
	const back = closed ? first : lineOf(points.slice(-Math.max(2, count))).way;
	return curvesThrough(points, first, { x: -back.x, y: -back.y }).flatMap((curve) => {
		const [a, b, c, d] = curve;
		const ways = [minus(b, a), minus(c, b), minus(d, c)].filter((way) => Math.hypot(way.x, way.y) > 1e-6).map(unit);
		const turn = ways.slice(1).reduce((sum, way, i) => sum + Math.abs(Math.atan2(cross(ways[i], way), dot(ways[i], way))), 0);
		const steps = Math.max(1, Math.min(48, Math.ceil(turn / TURN)));
		return Array.from({ length: steps }, (_, i) => curveAt(curve, i / steps));
	});
}

/** The outlines of what is drawn in the pixels (one alpha value each), in pixels from their top left corner. */
export function traceOutlines(pixels: Pixels): Outline[] {
	return edgesOf(pixels).map((edge) => {
		const corners = cornersOf(edge);
		if (corners.length === 0) return smoothed([...edge, edge[0]], true).map((point) => ({ ...point, corner: false }));
		const n = edge.length;
		return corners.flatMap(({ index, at }, i) => {
			const to = corners[(i + 1) % corners.length];
			const length = ((to.index - index + n - 1) % n) + 1;
			// The pixels round a corner: there the sides go on to where they meet.
			const between = Array.from({ length: length - 1 }, (_, step) => edge[(index + 1 + step) % n])
				.filter((point) => Math.hypot(point.x - at.x, point.y - at.y) >= ROUNDED && Math.hypot(point.x - to.at.x, point.y - to.at.y) >= ROUNDED);
			return smoothed([at, ...between, to.at], false).map((point, step) => ({ ...point, corner: step === 0 }));
		});
	}).filter((outline) => outline.length > 2);
}
