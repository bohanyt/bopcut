import { expect, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm";
import { limitsOf } from "./limits";
import { getRule, setRule } from "./rule-edits";
import type { ElementAnimations, PropertyRule, ScalarAnimationKey } from "./types";
import { curvePath, valueCurveOf } from "./value-curve";

const S = TICKS_PER_SECOND;
const path = "transform.positionX";
const keyed = (points: [seconds: number, value: number][], rule?: PropertyRule, smooth = false): ElementAnimations => ({
	[path]: { keys: points.map(([seconds, value], index): ScalarAnimationKey => ({ id: `k${index}`, time: (seconds * S) as never, value, segmentToNext: smooth ? "bezier" : "linear", tangentMode: "flat" })), ...(rule && { rule }) },
});
const curveOf = (animations: ElementAnimations | undefined, { value = 0, seconds = 10 } = {}) => valueCurveOf({ animations, propertyPath: path, value, limits: undefined, duration: seconds * S })!;
const valueAt = (curve: ReturnType<typeof curveOf>, seconds: number) => curve.points.reduce((near, point) => (Math.abs(point[0] - seconds * S) < Math.abs(near[0] - seconds * S) ? point : near))[1];

test("a movement is drawn over the whole clip, from its lowest to its highest value", () => {
	const sway = curveOf(setRule({ animations: undefined, propertyPath: path, rule: { kind: "sway", amount: 10, seconds: 2 } }), { value: 100 });
	expect([sway.points[0], sway.points.at(-1)![0]]).toEqual([[0, 100], 10 * S]);
	expect(sway.low).toBeCloseTo(90, 1);
	expect(sway.high).toBeCloseTo(110, 1);
	expect([sway.round, sway.rounds]).toEqual([2 * S, []]);
	expect(sway.points.length).toBeGreaterThanOrEqual(120);
	expect(sway.points.length).toBeLessThan(130);
	// The lowest value is at the bottom, and the line goes from edge to edge.
	const drawn = curvePath(sway).slice(1).split("L").map((point) => point.split(" ").map(Number));
	expect([drawn[0][0], drawn.at(-1)![0]]).toEqual([0, 1000]);
	expect([Math.min(...drawn.map(([, y]) => y)), Math.max(...drawn.map(([, y]) => y))]).toEqual([8, 92]);
});

test("the rounds of a loop begin where it starts over, and a jump is drawn as a jump", () => {
	const points: [number, number][] = [[1, 0], [3, 60]];
	const over = curveOf(keyed(points, { kind: "loop", mode: "repeat" }));
	expect([over.round, over.rounds.map((time) => time / S)]).toEqual([2 * S, [3, 5, 7, 9]]);
	const at = over.points.findIndex(([time]) => time === 5 * S);
	expect([over.points[at][1], over.points[at + 1][1]].map(Math.round).sort((one, other) => one - other)).toEqual([0, 60]);
	const back = curveOf(keyed(points, { kind: "loop", mode: "mirror" }));
	expect([back.round, back.rounds.map((time) => time / S)]).toEqual([4 * S, [5, 9]]);
	expect([3, 5, 7].map((seconds) => valueAt(back, seconds))).toEqual([60, 0, 60]);
	// A round as long as the clip repeats nothing.
	expect(curveOf(keyed([[0, 0], [10, 60]], { kind: "loop", mode: "repeat" })).rounds).toEqual([]);
});

test("a spring is drawn past the value it arrives at, however long the clip", () => {
	const rule = { kind: "spring", past: 0.5, settle: 0.4 } as const;
	const long = curveOf(keyed([[0, 0], [0.5, 100]], rule, true), { seconds: 600 });
	expect(long.high).toBeGreaterThan(115);
	expect(long.points.at(-1)![1]).toBeCloseTo(100, 3);
	expect(long.points.length).toBeLessThan(200);
});

test("a fast movement of a long clip is drawn with a limited number of values that still reach its ends", () => {
	const fast = curveOf(setRule({ animations: undefined, propertyPath: path, rule: { kind: "sway", amount: 10, seconds: 0.1 } }), { seconds: 3600 });
	expect(fast.points.length).toBeLessThan(1300);
	expect([fast.low, fast.high].map(Math.round)).toEqual([-10, 10]);
	const blink = curveOf(keyed([[0, 0], [0.1, 60]], { kind: "loop", mode: "mirror" }), { seconds: 3600 });
	expect(blink.points.length).toBeLessThan(1300);
	expect(blink.rounds).toEqual([]);
});

test("it stays within what the property can be, and one that stands still or is a color has none", () => {
	const opacity = setRule({ animations: undefined, propertyPath: "opacity", rule: { kind: "sway", amount: 0.5, seconds: 2 } });
	const curve = valueCurveOf({ animations: opacity, propertyPath: "opacity", value: 0.8, limits: limitsOf("opacity"), duration: 4 * S })!;
	expect([curve.low, curve.high].map((value) => Math.round(value * 100))).toEqual([30, 100]);
	expect(valueCurveOf({ animations: undefined, propertyPath: path, value: 0, limits: undefined, duration: S })).toBeNull();
	const part = keyed([[0, 0], [1, 1]])[path];
	expect(valueCurveOf({ animations: { color: { r: part, g: part, b: part, a: part } } as never, propertyPath: "color", value: 0, limits: undefined, duration: S })).toBeNull();
});

test("a curve is made once, until its own movement, value, limits or clip length changes", () => {
	const animations = keyed([[0, 0], [1, 60]], { kind: "loop", mode: "repeat" });
	const first = curveOf(animations);
	expect(curveOf({ ...animations, opacity: keyed([[0, 0]])[path] })).toBe(first);
	expect(curvePath(first)).toBe(curvePath(first));
	expect(curveOf(animations, { seconds: 5 })).not.toBe(first);
	expect(curveOf(animations, { value: 3 })).not.toBe(first);
	const within = (max: number) => valueCurveOf({ animations, propertyPath: path, value: 0, limits: { min: 0, max }, duration: 10 * S });
	expect(within(40)).not.toBe(first);
	expect(within(40)).toBe(within(40));
	expect(getRule({ animations, propertyPath: path })?.kind).toBe("loop");
});
