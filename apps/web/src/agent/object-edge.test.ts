import { expect, test } from "bun:test";
import { drawnTimes, hasMost, objectMask } from "./object-edge";

const SIDE = 256, CELL = 12;
/** A ball of one colour with a shaded side, before a wall with stripes; `off` moves the coarse shape beside it. */
function scene(off: number, { ball = [200, 90, 60], wall = [60, 90, 140] } = {}) {
	const colors = new Uint8ClampedArray(SIDE * SIDE * 4), truth = new Float32Array(SIDE * SIDE), shape = new Float32Array(SIDE * SIDE);
	const inBall = (x: number, y: number) => Math.hypot(x - 128, y - 120) < 70;
	for (let y = 0, i = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, i++) {
		truth[i] = +inBall(x, y);
		const light = truth[i] ? 0.8 + (x + y) / 1200 : 0.85 + 0.15 * Math.sin(x / 5);
		for (let c = 0; c < 3; c++) colors[i * 4 + c] = (truth[i] ? ball : wall)[c] * light;
		// As the coarse shape is: blocks, softened between their middles.
		const [u, v] = [(x + off) / CELL - 0.5, y / CELL - 0.5], [left, top] = [Math.floor(u), Math.floor(v)], [s, t] = [u - left, v - top];
		const block = (a: number, b: number) => +inBall((left + a + 0.5) * CELL, (top + b + 0.5) * CELL);
		shape[i] = (block(0, 0) * (1 - s) + block(1, 0) * s) * (1 - t) + (block(0, 1) * (1 - s) + block(1, 1) * s) * t;
	}
	return { colors, truth, shape };
}
const wrong = (mask: Float32Array, truth: Float32Array) => mask.reduce((sum, value, i) => sum + +((value >= 0.5 ? 1 : 0) !== truth[i]), 0);

test("the edge of a coarse shape goes to where the colours change", () => {
	for (const off of [0, 5]) {
		const { colors, truth, shape } = scene(off);
		const mask = objectMask(colors, shape, SIDE, CELL * 1.5);
		// Around the ball there are 440 pixels of edge: less than a third of a pixel off, and the coarse shape is over 2 off.
		expect(wrong(mask, truth)).toBeLessThan(150);
		expect(wrong(shape, truth)).toBeGreaterThan(off ? 900 : 400);
		// Whole inside, nothing far outside.
		expect([mask[120 * SIDE + 128], mask[120 * SIDE + 90], mask[10 * SIDE + 10], mask[240 * SIDE + 240]]).toEqual([1, 1, 0, 0]);
	}
});

test("only the part near the shape is worked out, and it is as in the whole picture", () => {
	const { colors, shape } = scene(5);
	// A trace in two corners, far too little to see, has the whole picture worked out.
	const whole = shape.slice();
	whole[0] = whole[whole.length - 1] = 1e-9;
	const [near, all] = [objectMask(colors, shape, SIDE, 6), objectMask(colors, whole, SIDE, 6)];
	expect(Math.max(...near.map((value, i) => Math.abs(value - all[i])))).toBeLessThan(1e-3);
	expect(objectMask(colors, new Float32Array(SIDE * SIDE), SIDE, 6).every((value) => value === 0)).toBe(true);
});

test("where the colours do not tell it apart, the coarse edge stays", () => {
	const { colors, truth, shape } = scene(0, { ball: [90, 90, 90], wall: [90, 90, 90] });
	expect(wrong(objectMask(colors.fill(90), shape, SIDE, CELL * 1.5), truth)).toBeLessThan(1.3 * wrong(shape, truth));
});

test("a mask has most of a thing by the share of it that it has; more around it does not matter", () => {
	const thing = new Float32Array(100).fill(1, 0, 10), mask = (from: number, to: number) => new Float32Array(100).fill(1, from, to);
	expect([mask(3, 100), mask(4, 100), mask(0, 10)].map((each) => hasMost(each, thing, 0.7))).toEqual([true, false, true]);
	expect(hasMost(mask(0, 0), new Float32Array(100), 0.7)).toBe(true);
});

test("the more an edge is blurred in the picture, the softer it is in the mask", () => {
	const soft = [1, 8, 16, 24].map((blur) => {
		const colors = new Uint8ClampedArray(SIDE * SIDE * 4), shape = new Float32Array(SIDE * SIDE);
		for (let i = 0; i < SIDE * SIDE; i++) {
			const x = i % SIDE, part = Math.min(1, Math.max(0, (128 + blur / 2 - x) / blur));
			for (let c = 0; c < 3; c++) colors[i * 4 + c] = [200, 90, 60][c] * part + [60, 90, 140][c] * (1 - part);
			shape[i] = Math.min(1, Math.max(0, (134 - x) / 12));
		}
		const row = objectMask(colors, shape, SIDE, CELL * 1.5).slice(100 * SIDE, 101 * SIDE);
		expect([row[110], row[146]]).toEqual([1, 0]);
		return row.filter((value) => value > 0.05 && value < 0.95).length;
	});
	expect(soft).toEqual([1, 3, 5, 7]);
});

test("whether a thing is a drawn character is looked at first where it was picked, then all over the range", () => {
	// In sight for less than a second around 1 s of 10: none of the ten moments would see it.
	expect(drawnTimes(1, 0, 10)).toEqual([1, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5]);
	expect(drawnTimes(5, 5, 5)).toEqual([5]);
});
