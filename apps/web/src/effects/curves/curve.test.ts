import { describe, expect, test } from "bun:test";
import { curveLine, curvePoints, curvesTable, isStraight, MAX_CURVE_POINTS, readCurveInput, STRAIGHT_CURVE, tidyPoints } from "./curve";

const line = (text: string) => curveLine(curvePoints(text));
const round = (value: number) => Math.round(value * 1e4) / 1e4;

describe("a curve's line", () => {
	test("goes through its points, stays between them, and is level outside them", () => {
		const s = line("0.1/0 0.25/0.15 0.75/0.87 0.9/1");
		expect([0.1, 0.25, 0.75, 0.9].map(s).map(round)).toEqual([0, 0.15, 0.87, 1]);
		expect([s(0), s(1)]).toEqual([0, 1]);
		let before = 0;
		for (let x = 0; x <= 1; x += 0.005) {
			expect(s(x)).toBeGreaterThanOrEqual(before - 1e-9);
			before = s(x);
		}
	});

	// SciPy's PchipInterpolator of the same points.
	test("is the monotone cubic other tools draw", () => {
		const s = line("0/0 0.25/0.15 0.75/0.87 1/1");
		expect([0.1, 0.4, 0.5, 0.9].map(s).map(round)).toEqual([0.0449, 0.3422, 0.5152, 0.964]);
	});

	test("a point dragged up does not push the line down beside it", () => {
		const bump = line("0/0 0.5/0.9 0.6/0.9 1/1");
		for (let x = 0.5; x <= 0.6; x += 0.01) expect(round(bump(x))).toBe(0.9);
		for (let x = 0; x <= 1; x += 0.01) expect(bump(x)).toBeLessThanOrEqual(1);
	});

	test("two points make a straight line", () => {
		const raised = line("0/0.2 1/0.8");
		expect([0, 0.5, 1].map(raised).map(round)).toEqual([0.2, 0.5, 0.8]);
	});
});

describe("a curve as it is stored", () => {
	test("text and a list of points read as the same curve, sorted", () => {
		expect(readCurveInput([[1, 1], [0, 0], [0.25, 0.18]])).toBe("0/0 0.25/0.18 1/1");
		expect(readCurveInput("  0/0   0.25/0.18 1/1 ")).toBe("0/0 0.25/0.18 1/1");
		expect(readCurveInput(STRAIGHT_CURVE)).toBe(STRAIGHT_CURVE);
	});

	test("anything that is no curve from 0 to 1 is refused", () => {
		for (const value of [null, 5, "", "0/0", "0/0 1", "0/0 1/2", "a/b c/d", "/ 1/1", [[0, 0]], [[0, 0], [1]], [[0, 0], [1, "1"]], [[-0.1, 0], [1, 1]], [[0.5, 0], [0.5, 1]],
			Array.from({ length: MAX_CURVE_POINTS + 1 }, (_, index) => [index / MAX_CURVE_POINTS, 0.5])]) expect(readCurveInput(value)).toBeNull();
	});

	test("points at one place become one, and a stored text nobody can read draws a straight line", () => {
		expect(tidyPoints([{ x: 0, y: 0 }, { x: 0.5, y: 0.2 }, { x: 0.501, y: 0.9 }, { x: 1, y: 1 }])).toEqual([{ x: 0, y: 0 }, { x: 0.5, y: 0.2 }, { x: 1, y: 1 }]);
		// Beside an end, the end stays: white must not become what the point next to it is.
		expect(tidyPoints([{ x: 0, y: 0 }, { x: 0.999, y: 0.5 }, { x: 1, y: 1 }])).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
		expect(tidyPoints([{ x: 0, y: 0 }, { x: 0.001, y: 0.5 }, { x: 1, y: 1 }])).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
		expect(curvePoints("nonsense")).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
	});

	test("straight is every point on the diagonal from black to white", () => {
		expect(isStraight(curvePoints("0/0 0.4/0.4 1/1"))).toBe(true);
		expect(isStraight(curvePoints("0.1/0.1 1/1"))).toBe(false);
		expect(isStraight(curvePoints("0/0 0.4/0.5 1/1"))).toBe(false);
	});
});

describe("the table of four curves", () => {
	const set = (curves: Partial<Record<"master" | "red" | "green" | "blue", string>>) =>
		curvesTable({ master: STRAIGHT_CURVE, red: STRAIGHT_CURVE, green: STRAIGHT_CURVE, blue: STRAIGHT_CURVE, ...curves });

	test("straight curves need none", () => {
		expect(set({})).toBeNull();
		expect(curvesTable({ master: undefined, red: undefined, green: undefined, blue: undefined })).toBeNull();
	});

	test("each channel goes through its own curve, then through the one for all", () => {
		const table = set({ master: "0/0 1/0.5", red: "0/1 1/0" });
		expect(table).toMatchObject({ width: 256, height: 1, depth: 1 });
		const at = (step: number) => [...(table?.values.slice(step * 4, step * 4 + 3) ?? [])].map(round);
		expect(at(0)).toEqual([0.5, 0, 0]);
		expect(at(255)).toEqual([0, 0.5, 0.5]);
	});

	test("the same curves give the same table, others another", () => {
		const table = set({ blue: "0/0 0.5/0.6 1/1" });
		expect(set({ blue: " 0/0 0.5/0.6  1/1" })).toBe(table);
		expect(set({ green: "0/0 0.5/0.6 1/1" })?.id).not.toBe(table?.id);
	});
});
