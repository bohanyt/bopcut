import { describe, expect, test } from "bun:test";
import { areaOf, type Outline, traceOutlines } from "./trace";

/** A shape as a canvas draws it: how much of each pixel is in it, from 16 × 16 spots of it. */
function drawn(width: number, height: number, inside: (x: number, y: number) => boolean) {
	const data = new Uint8Array(width * height);
	for (let i = 0; i < data.length; i++) {
		let sum = 0;
		for (let spot = 0; spot < 256; spot++) if (inside((i % width) + ((spot % 16) + 0.5) / 16, Math.floor(i / width) + (Math.floor(spot / 16) + 0.5) / 16)) sum++;
		data[i] = Math.round((sum / 256) * 255);
	}
	return { data, width, height };
}
const corners = (outline: Outline) => outline.filter(({ corner }) => corner);
/** How far the farthest of some points is from a circle. */
const offCircle = (outline: Outline, x: number, y: number, radius: number) => Math.max(...outline.map((point) => Math.abs(Math.hypot(point.x - x, point.y - y) - radius)));

describe("the outline of what is drawn", () => {
	test("of a box is its four corners, to a small part of a pixel", () => {
		const [outline, ...rest] = traceOutlines(drawn(120, 100, (x, y) => x > 20.3 && x < 90.7 && y > 15.5 && y < 80.2));
		expect(rest).toEqual([]);
		expect(outline).toHaveLength(4);
		expect(outline.every(({ corner }) => corner)).toBe(true);
		for (const [x, y] of [[20.3, 15.5], [90.7, 15.5], [90.7, 80.2], [20.3, 80.2]]) {
			expect(Math.min(...outline.map((point) => Math.hypot(point.x - x, point.y - y)))).toBeLessThan(0.15);
		}
	});

	test("of a slanted triangle is its three corners", () => {
		const [one, two, three] = [[60, 12], [108, 90], [14, 70]];
		const right = ([ax, ay]: number[], [bx, by]: number[], x: number, y: number) => (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0;
		const [outline] = traceOutlines(drawn(120, 100, (x, y) => right(one, two, x, y) && right(two, three, x, y) && right(three, one, x, y)));
		expect(corners(outline)).toHaveLength(3);
		for (const [x, y] of [one, two, three]) expect(Math.min(...corners(outline).map((point) => Math.hypot(point.x - x, point.y - y)))).toBeLessThan(0.5);
		expect(outline.length).toBeLessThan(8);
	});

	test("of a circle is round: no corner, points near it and turning little", () => {
		const [outline] = traceOutlines(drawn(130, 130, (x, y) => Math.hypot(x - 64, y - 66) < 50));
		expect(corners(outline)).toEqual([]);
		expect(offCircle(outline, 64, 66, 50)).toBeLessThan(0.3);
		expect(outline.length).toBeGreaterThan(40);
		expect(outline.length).toBeLessThan(120);
		expect(Math.abs(areaOf(outline))).toBeCloseTo(Math.PI * 2500, -2);
	});

	test("of a ring are two, that go opposite ways; two shapes apart go the same way", () => {
		const ring = traceOutlines(drawn(130, 130, (x, y) => { const far = Math.hypot(x - 65, y - 65); return far < 50 && far > 25; }));
		expect(ring).toHaveLength(2);
		const [large, small] = [...ring].sort((one, other) => Math.abs(areaOf(other)) - Math.abs(areaOf(one)));
		expect(Math.sign(areaOf(large))).toBe(-Math.sign(areaOf(small)));
		expect([offCircle(large, 65, 65, 50), offCircle(small, 65, 65, 25)].every((off) => off < 0.3)).toBe(true);
		const dots = traceOutlines(drawn(130, 60, (x, y) => Math.hypot(x - 30, y - 30) < 20 || Math.hypot(x - 95, y - 30) < 20));
		expect(dots.map((outline) => Math.sign(areaOf(outline)))).toEqual([Math.sign(areaOf(large)), Math.sign(areaOf(large))]);
	});

	test("leaves out specks, and nothing drawn has none; a shape at the edge of the picture still closes", () => {
		expect(traceOutlines(drawn(40, 40, (x, y) => Math.hypot(x - 20, y - 20) < 1.5))).toEqual([]);
		expect(traceOutlines(drawn(40, 40, () => false))).toEqual([]);
		const [full] = traceOutlines(drawn(40, 30, () => true));
		expect(Math.abs(areaOf(full))).toBeCloseTo(1200, -2);
	});
});
