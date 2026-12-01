import { describe, expect, test } from "bun:test";
import { gridColumns, visibleRows } from "./windowing";

describe("windowed media bin", () => {
	test("columns match a CSS grid of repeat(auto-fill, 7rem) with gap-4", () => {
		// 112 px items with 16 px gaps: n items need n×112 + (n−1)×16 px.
		expect(gridColumns(368, 112, 16)).toBe(3);
		expect(gridColumns(367, 112, 16)).toBe(2);
		expect(gridColumns(50, 112, 16)).toBe(1);
	});

	test("the rows on screen plus a few around them, clamped to the list", () => {
		// 100 px rows, a 300 px window starting 1000 px into the list: rows 10–12 are visible.
		expect(visibleRows({ top: 1000, height: 300, rowHeight: 100, rows: 50, overscan: 2 })).toEqual({ first: 8, last: 14 });
		// The list starts below the top of the window (top negative): from the first row.
		expect(visibleRows({ top: -200, height: 900, rowHeight: 100, rows: 50, overscan: 0 })).toEqual({ first: 0, last: 6 });
		// Near the end, and a list scrolled past entirely, never beyond the last row.
		expect(visibleRows({ top: 4800, height: 900, rowHeight: 100, rows: 50, overscan: 3 })).toEqual({ first: 45, last: 49 });
		expect(visibleRows({ top: 9000, height: 900, rowHeight: 100, rows: 50, overscan: 3 })).toEqual({ first: 49, last: 49 });
		expect(visibleRows({ top: 0, height: 900, rowHeight: 100, rows: 0 })).toEqual({ first: 0, last: -1 });
	});
});
