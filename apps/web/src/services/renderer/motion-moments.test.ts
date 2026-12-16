import { describe, expect, test } from "bun:test";
import { carry, carryQuad, type Matrix, momentShares, neededArea, shutterTime, travel } from "./motion-moments";

const moved = (x: number, y = 0, scale = 1): Matrix => [scale, 0, 0, scale, x, y];

describe("the moments of a frame", () => {
	test("the shutter is open around the frame's time, and no moment is out of the clip", () => {
		const at = shutterTime({ time: 10_000, ticksPerFrame: 4000, angle: 180, start: 0, end: 10_400 });
		expect([at(0), at(0.5), at(1)]).toEqual([9000, 10_000, 10_399]);
		const start = shutterTime({ time: 0, ticksPerFrame: 4000, angle: 360, start: 0, end: 10_000 });
		expect([start(0), start(0.5), start(1)]).toEqual([0, 0, 2000]);
	});

	test("there are as many as the way is long, up to what a clip of its kind gets", () => {
		const count = (travelled: number, more: Partial<Parameters<typeof momentShares>[0]> = {}) => {
			const { shares, reduced } = momentShares({ travelled, cost: "placed", quick: false, reshaped: false, ...more });
			return [shares.length, reduced];
		};
		expect([0, 0.4, 0.6, 5, 41, 900, Number.NaN].map((travelled) => count(travelled)[0])).toEqual([0, 0, 2, 3, 21, 64, 0]);
		expect([count(900, { quick: true }), count(8, { quick: true })]).toEqual([[16, true], [4, false]]);
		expect([count(900, { cost: "layered" }), count(900, { cost: "masked" })]).toEqual([[32, false], [16, false]]);
		// A mask that changes its shape is not told by the clip's way.
		expect([count(0, { cost: "masked", reshaped: true }), count(0, { cost: "masked", reshaped: true, quick: true })]).toEqual([[16, false], [4, true]]);
	});

	test("the way is that of the corner that goes furthest, there and back", () => {
		const box = { left: -10, top: -5, width: 20, height: 10 };
		expect(travel(box, [moved(0), moved(30), moved(0)])).toBe(60);
		expect(travel(box, [moved(0), [0, 1, -1, 0, 0, 0]])).toBeCloseTo(Math.hypot(10, 5) * Math.SQRT2, 6);
		expect(travel(box, [moved(5)])).toBe(0);
	});
});

describe("a picture carried to another moment", () => {
	const quad = { centerX: 110, centerY: 50, width: 40, height: 20, rotationDegrees: 30, flipX: true, flipY: false };

	test("goes, turns and grows with the clip", () => {
		const move = carry(moved(100, 50), [0, 2, -2, 0, 160, 80])!;
		const { rotationDegrees, ...rest } = carryQuad(quad, move);
		expect(rotationDegrees).toBeCloseTo(120, 6);
		for (const [key, value] of Object.entries({ centerX: 160, centerY: 100, width: 80, height: 40 })) expect(rest[key as keyof typeof rest] as number).toBeCloseTo(value, 6);
		expect([rest.flipX, rest.flipY]).toEqual([true, false]);
	});

	test("is mirrored when the clip is", () => {
		expect(carryQuad({ ...quad, rotationDegrees: 0 }, [-1, 0, 0, 1, 220, 0])).toMatchObject({ centerX: 110, centerY: 50, rotationDegrees: 180, flipX: true, flipY: true });
	});

	test("cannot stand for a clip that was nothing, or next to nothing, at the frame's time", () => {
		expect(carry([0, 0, 0, 0, 5, 5], moved(5, 5))).toBeUndefined();
		expect(carry(moved(0, 0, 0.1), moved(0))).toBeUndefined();
		expect(carry(moved(0, 0, 0.2), moved(0))).toBeDefined();
	});

	test("is needed as far around the output as it is moved, within reason", () => {
		const output = { width: 400, height: 200 };
		expect(neededArea(output, [])).toEqual({ left: 0, top: 0, width: 400, height: 200 });
		expect(neededArea(output, [moved(30), moved(-20, 10)])).toEqual({ left: -30, top: -10, width: 450, height: 210 });
		expect(neededArea(output, [moved(9000)])).toEqual({ left: -200, top: 0, width: 600, height: 200 });
		expect(neededArea(output, [moved(9000)], 500)).toEqual({ left: -50, top: 0, width: 450, height: 200 });
		expect(neededArea(output, [moved(9000)], 300)).toEqual({ left: 0, top: 0, width: 400, height: 200 });
	});
});
