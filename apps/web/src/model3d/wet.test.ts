import { expect, test } from "bun:test";
import { mirrorsFor, wetTaps } from "./wet";

test("the mirror picture is looked at in the same places every time, spread evenly about the point", () => {
	const taps = wetTaps(12);
	expect(taps).toEqual(wetTaps(12));
	expect(taps).toHaveLength(12);
	for (const [x, y] of taps) expect(Math.hypot(x, y)).toBeLessThanOrEqual(1);
	// As many to each side: a blurred mirror picture does not move.
	const [sumX, sumY] = taps.reduce(([a, b], [x, y]) => [a + x, b + y], [0, 0]);
	expect(Math.abs(sumX / 12)).toBeLessThan(0.08);
	expect(Math.abs(sumY / 12)).toBeLessThan(0.08);
	expect(new Set(taps.map(([x, y]) => `${x > 0},${y > 0}`)).size).toBe(4);
});

test("wet surfaces at one height share a mirror picture, and a scene has only so many", () => {
	expect(mirrorsFor([0, 0.004, 1.5, 0], 2, 0.01)).toEqual({ heights: [0, 1.5], of: [0, 0, 1, 0] });
	// A third height gets none: it shows the surroundings.
	expect(mirrorsFor([0, 1.5, 3, 1.5], 2, 0.01)).toEqual({ heights: [0, 1.5], of: [0, 1, -1, 1] });
	expect(mirrorsFor([], 2, 0.01)).toEqual({ heights: [], of: [] });
});
