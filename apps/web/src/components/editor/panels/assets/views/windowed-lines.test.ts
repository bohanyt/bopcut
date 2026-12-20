import { describe, expect, test } from "bun:test";
import { RowHeights } from "./windowed-lines";

describe("rows of different heights", () => {
	test("start where the ones above end, and are found by place", () => {
		const heights = new RowHeights(1000, (row) => 20 + (row % 3) * 10);
		expect([0, 1, 2, 3, 1000].map((row) => heights.top(row))).toEqual([0, 20, 50, 90, 29_990]);
		for (const y of [0, 19, 20, 49, 50, 12_345, 29_989, 1e9]) {
			const row = heights.at(y);
			expect(heights.top(row)).toBeLessThanOrEqual(y);
			if (row < 999) expect(heights.top(row + 1)).toBeGreaterThan(y);
		}
		expect(new RowHeights(0, () => 1).top(0)).toBe(0);
	});

	test("measured rows above the one at the top are told, so the text can stay where it is", () => {
		const heights = new RowHeights(100, () => 20);
		expect(heights.measure([[3, 40], [4, 20], [50, 60]], 10)).toEqual({ changed: true, above: 20 });
		expect(heights.top(10)).toBe(220);
		expect(heights.top(51)).toBe(51 * 20 + 20 + 40);
		// Not laid out (0), or the same again: nothing changes, so nothing is drawn again.
		expect(heights.measure([[3, 40.2], [5, 0]], 10)).toEqual({ changed: false, above: 0 });
	});
});
