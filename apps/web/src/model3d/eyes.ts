// Pupils that slide over an eye. The white of an eye is a piece of a ball, so a pupil that goes straight to the side goes
// behind it: how far it has to come forward, or go back, for that is read from the two surfaces once.
import type { Vec3 } from "./own-character";

/** How far a pupil comes to the front when it is moved by x and y, in units. */
export type Follows = (x: number, y: number) => number;
/** How far pupils go, and at how many places between it is looked at. */
const [WIDE, HIGH, STEPS] = [0.012, 0.006, 4];
/** Points of a pupil that are looked at; and how far behind it the white is at most. */
const POINTS = 60, BEHIND = 0.05;

/** `pupil`: its points; `surfaces`: the triangles of all that may be behind it, nine numbers each, by the piece they belong to. Both as the character stands: x to its left, y up, z to the front. */
export function followsEye(pupil: readonly Vec3[], surfaces: readonly Float32Array[], [wide, high]: readonly [number, number] = [WIDE, HIGH]): Follows | undefined {
	const every = Math.ceil(pupil.length / POINTS), points = pupil.filter((_, i) => i % every === 0);
	if (points.length < 3) return undefined;
	const [left, right, bottom, top] = [0, 1].flatMap((axis) => { const own = points.map((point) => point[axis]), room = axis ? high : wide; return [Math.min(...own) - room, Math.max(...own) + room]; });
	// Only what is within reach.
	const near = surfaces.map((triangles) => {
		const kept: number[] = [];
		for (let at = 0; at < triangles.length; at += 9) {
			const [ax, bx, cx, ay, by, cy] = [0, 3, 6, 1, 4, 7].map((corner) => triangles[at + corner]);
			if (Math.max(ax, bx, cx) >= left && Math.min(ax, bx, cx) <= right && Math.max(ay, by, cy) >= bottom && Math.min(ay, by, cy) <= top) kept.push(at);
		}
		return { triangles, kept };
	});
	/** How far to the front a piece is at x and y, not before `most`. */
	const front = ({ triangles: t, kept }: (typeof near)[number], x: number, y: number, most = Number.POSITIVE_INFINITY): number => {
		let best = Number.NEGATIVE_INFINITY;
		for (const at of kept) {
			const [bx, by, cx, cy, px, py] = [t[at + 3] - t[at], t[at + 4] - t[at + 1], t[at + 6] - t[at], t[at + 7] - t[at + 1], x - t[at], y - t[at + 1]], area = bx * cy - cx * by;
			if (Math.abs(area) < 1e-14) continue;
			const u = (px * cy - cx * py) / area, v = (bx * py - px * by) / area;
			if (u < 0 || v < 0 || u + v > 1) continue;
			const z = t[at + 2] + u * (t[at + 5] - t[at + 2]) + v * (t[at + 8] - t[at + 2]);
			if (z > best && z <= most) best = z;
		}
		return best;
	};
	// The white is what lies behind most of it.
	const behind = near.map(() => 0);
	for (const [x, y, z] of points) {
		const depths = near.map((piece) => front(piece, x, y, z)), best = Math.max(...depths);
		if (z - best < BEHIND) behind[depths.indexOf(best)]++;
	}
	const most = Math.max(0, ...behind);
	if (most < points.length / 2) return undefined;
	const white = near[behind.indexOf(most)], lacks = (x: number, y: number) => Math.max(...points.map(([px, py, pz]) => front(white, px + x, py + y) - pz)), rest = lacks(0, 0);
	const table = Array.from({ length: STEPS + 1 }, (_, i) => Array.from({ length: STEPS + 1 }, (_, j) => { const by = lacks(((2 * i) / STEPS - 1) * wide, ((2 * j) / STEPS - 1) * high) - rest; return Number.isFinite(by) ? by : 0; }));
	return (x, y) => {
		const [across, up] = [[x, wide], [y, high]].map(([value, room]) => ((Math.min(1, Math.max(-1, value / room)) + 1) / 2) * STEPS), [i, j] = [across, up].map((value) => Math.min(STEPS - 1, Math.floor(value))), [a, b] = [across - i, up - j];
		return (table[i][j] * (1 - a) + table[i + 1][j] * a) * (1 - b) + (table[i][j + 1] * (1 - a) + table[i + 1][j + 1] * a) * b;
	};
}
