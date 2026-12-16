import { describe, expect, test } from "bun:test";
import { curveLine, curvePoints, curveText, MAX_CURVE_POINTS, readCurveInput, STRAIGHT_CURVE } from "./curve";
import {
	addPoint, addPointBeside, curvePath, dragPoint, firstPoint, fromLevel, isEndPoint, movePoint, nudgePoint, pressedLine, removePoint, toLevel,
} from "./curve-view";

const straight = curvePoints(STRAIGHT_CURVE);
const bent = curvePoints("0/0 0.4/0.2 0.6/0.8 1/1");
const levels = (points: readonly { x: number; y: number }[]) => points.map(({ x, y }) => [toLevel(x), toLevel(y)]);
const drag = { points: bent, index: 1, start: bent[1], dx: 0, dy: 0, width: 255, height: 255, fine: false };

describe("moving a point", () => {
	test("it stays between its neighbours, a level away from each, and on the graph", () => {
		expect(levels(movePoint({ points: bent, index: 1, to: { x: 0.9, y: 2 } }))[1]).toEqual([152, 255]);
		expect(levels(movePoint({ points: bent, index: 2, to: { x: 0.1, y: -1 } }))[2]).toEqual([103, 0]);
	});

	test("the ends move too, up to the point beside them", () => {
		expect(levels(movePoint({ points: bent, index: 0, to: { x: 0.9 } }))[0]).toEqual([101, 0]);
		expect(levels(movePoint({ points: straight, index: 1, to: { x: 0.5, y: 0.5 } }))[1]).toEqual([128, 128]);
	});

	test("points a level apart are all still there once the curve is stored", () => {
		const close = movePoint({ points: bent, index: 1, to: { x: 1 } });
		expect(curvePoints(readCurveInput(curveText(close)))).toHaveLength(bent.length);
	});

	test("a drag moves it in whole levels, a fifth as far with Shift", () => {
		expect(levels(dragPoint({ ...drag, dx: 10, dy: -20 }).points)[1]).toEqual([112, 71]);
		expect(levels(dragPoint({ ...drag, dx: 10, dy: -20, fine: true }).points)[1]).toEqual([104, 55]);
	});

	test("dragged well off the graph it is let go of; past the edge by a little, or an end, it stays", () => {
		expect(dragPoint({ ...drag, dy: 80 }).off).toBe(false);
		expect(dragPoint({ ...drag, dy: 90 }).off).toBe(true);
		expect(dragPoint({ ...drag, dx: -150 }).off).toBe(true);
		expect(dragPoint({ ...drag, index: 3, start: bent[3], dy: -200 })).toMatchObject({ off: false });
	});

	test("arrows move it a level, or ten with Shift; other keys do nothing", () => {
		const press = (key: string, shift = false) => nudgePoint({ points: bent, index: 1, key, shift });
		expect(levels(press("ArrowUp") ?? [])[1]).toEqual([102, 52]);
		expect(levels(press("ArrowDown", true) ?? [])[1]).toEqual([102, 41]);
		expect(levels(press("ArrowLeft", true) ?? [])[1]).toEqual([92, 51]);
		expect(levels(press("ArrowRight") ?? [])[1]).toEqual([103, 51]);
		expect(press("a")).toBeNull();
	});
});

describe("adding and removing", () => {
	test("a new point sits on the line and is in order", () => {
		const added = addPoint(bent, 0.5);
		expect(added?.index).toBe(2);
		expect(added?.points).toHaveLength(5);
		expect(added?.points[2].y).toBeCloseTo(curveLine(bent)(fromLevel(127.5)), 6);
	});

	test("where a point is already, that one is picked", () => {
		expect(addPoint(bent, 0.401)).toEqual({ points: bent, index: 1 });
	});

	test("without pointing: halfway to the next one, from the last to the one before, or where there is room", () => {
		expect(levels(addPointBeside(straight, 0)?.points ?? [])[1]).toEqual([128, 128]);
		expect(addPointBeside(bent, 3)).toMatchObject({ index: 3 });
		const tight = curvePoints("0/0 0.004/0.1 1/1");
		expect(addPointBeside(tight, 0)).toMatchObject({ index: 2 });
	});

	test("a full curve takes no more", () => {
		const full = Array.from({ length: MAX_CURVE_POINTS }, (_, at) => ({ x: at / (MAX_CURVE_POINTS - 1), y: 0.5 }));
		expect([addPoint(full, 0.03), addPointBeside(full, 2)]).toEqual([null, null]);
	});

	test("a point between the ends can go, an end cannot", () => {
		expect(removePoint(bent, 1)).toEqual([bent[0], bent[2], bent[3]]);
		expect([removePoint(bent, 0), removePoint(bent, 3)]).toEqual([null, null]);
		expect([0, 1, 2, 3].map((index) => isEndPoint(bent, index))).toEqual([true, false, false, true]);
		expect([firstPoint(straight), firstPoint(bent)]).toEqual([0, 1]);
	});
});

describe("the line on the graph", () => {
	const press = (points: typeof bent, x: number, y: number) => pressedLine({ points, x, y, width: 200, height: 200, reach: 10 });

	test("a press near it lands on it, one away from it does not", () => {
		expect(press(straight, 100, 100)).toBeCloseTo(0.5, 2);
		expect(press(straight, 105, 95 + 10)).toBeCloseTo(0.5, 2);
		expect(press(straight, 100, 60)).toBeNull();
		expect(press(straight, 0, 200)).toBeCloseTo(0, 2);
	});

	test("a steep part is as easy to hit as a flat one", () => {
		const step = curvePoints("0/0 0.5/0 0.504/1 1/1");
		expect(press(step, 104, 100)).toBeCloseTo(0.5, 1);
	});

	test("its drawing starts and ends with it, level before the first point", () => {
		const raised = curvePath(curvePoints("0.5/0.25 1/1"), 100);
		expect(raised.startsWith("M0.0 75.0")).toBe(true);
		expect(raised.endsWith("L100.0 0.0")).toBe(true);
		expect(raised).toContain("L50.0 75.0");
	});
});
