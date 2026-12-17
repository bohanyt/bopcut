import { describe, expect, test } from "bun:test";
import { cloneAnimations, hasKeyframesForPath, removeElementKeyframe, resolveAnimationPathValueAtTime, scaleAnimationTimes, setSegmentEasing, setSegmentKind, shiftAnimationTimes, splitAnimationsAtTime, updateScalarKeyframeCurve, upsertPathKeyframe } from "@/animation";
import { getParamChannelLayout, NUMBER_CHANNEL_LAYOUT } from "@/params";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { isScalarChannel } from "./interpolation";
import { mapKeyValues } from "./map-key-values";
import { bakeRule, getRule, isPathAnimated, ruleRefusal, setRule } from "./rule-edits";
import type { ElementAnimations, PropertyRule, ScalarAnimationKey, ScalarSegmentType } from "./types";

const at = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const PATH = "transform.positionX";

type Point = [seconds: number, value: number, segment?: ScalarSegmentType];
const keysOf = (points: Point[]): ScalarAnimationKey[] => points.map(([seconds, value, segmentToNext = "linear"], index) => ({ id: `k${index}`, time: at(seconds), value, segmentToNext, tangentMode: "flat" }));
const withRule = (points: Point[], rule: PropertyRule, path = PATH): ElementAnimations => ({ [path]: { keys: keysOf(points), rule } });
const read = (animations: ElementAnimations | undefined, seconds: number, fallbackValue = 0, path = PATH) =>
	resolveAnimationPathValueAtTime({ animations, propertyPath: path, localTime: seconds * TICKS_PER_SECOND, fallbackValue });
const channelOf = (animations: ElementAnimations | undefined, path = PATH) => {
	const channel = animations?.[path];
	if (!channel || !("keys" in channel) || !Array.isArray(channel.keys) || !isScalarChannel(channel as never)) throw new Error("no number");
	return channel as { keys: ScalarAnimationKey[]; rule?: PropertyRule };
};

const REPEAT: PropertyRule = { kind: "loop", mode: "repeat" };
const MIRROR: PropertyRule = { kind: "loop", mode: "mirror" };
const WIGGLE: PropertyRule = { kind: "wiggle", amount: 20, perSecond: 2, seed: 7 };
const SWAY: PropertyRule = { kind: "sway", amount: 20, seconds: 2 };
const SPRING: PropertyRule = { kind: "spring", past: 0.4, settle: 0.44 };

describe("a loop", () => {
	test("plays the keys again from the first", () => {
		const animations = withRule([[0.5, 0], [1.5, 100]], REPEAT);
		expect([0, 0.5, 1, 1.5, 2, 2.25, 9].map((time) => read(animations, time))).toEqual([0, 0, 50, 100, 50, 75, 50]);
	});

	test("plays them back and forth", () => {
		const animations = withRule([[0, 0], [1, 100]], MIRROR);
		expect([0.25, 1, 1.25, 2, 2.25, 3, 3.5].map((time) => read(animations, time))).toEqual([25, 100, 75, 0, 25, 100, 50]);
	});

	test("with one key left it does nothing, and works again with two", () => {
		const one = withRule([[0, 40]], REPEAT);
		expect(read(one, 3)).toBe(40);
		const two = upsertPathKeyframe({ animations: one, propertyPath: PATH, time: at(1), value: 80, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value });
		expect(getRule({ animations: two, propertyPath: PATH })).toEqual(REPEAT);
		expect(read(two, 1.5)).toBe(60);
	});

	test("a color loops in all its parts", () => {
		const layout = getParamChannelLayout({ param: { type: "color", key: "color", labelKey: "properties.model", default: "#000000" } });
		const key = (animations: ElementAnimations | undefined, seconds: number, value: string) => upsertPathKeyframe({ animations, propertyPath: "color", time: at(seconds), value, channelLayout: layout, coerceValue: ({ value: color }) => color });
		const keyed = key(key(undefined, 0, "#000000"), 1, "#ffffff");
		expect(ruleRefusal({ animations: keyed, propertyPath: "color", rule: REPEAT, value: "#000000" })).toBeUndefined();
		const looped = setRule({ animations: keyed, propertyPath: "color", rule: REPEAT });
		const colorAt = (animations: ElementAnimations | undefined, seconds: number) => resolveAnimationPathValueAtTime({ animations, propertyPath: "color", localTime: seconds * TICKS_PER_SECOND, fallbackValue: "#000000" });
		expect(colorAt(looped, 2.25)).toBe(colorAt(keyed, 0.25));
		const baked = bakeRule({ animations: looped, propertyPath: "color", value: "#000000", duration: at(4) });
		expect(getRule({ animations: baked, propertyPath: "color" })).toBeUndefined();
		for (const time of [0.2, 1, 1.4, 2.25, 3.9]) expect(colorAt(baked, time)).toBe(colorAt(looped, time));
		// One key at a time for the whole color: its channels share their names.
		const channels = Object.values(baked!.color as Record<string, { keys: { id: string }[] }>).map(({ keys }) => keys.map(({ id }) => id));
		for (const ids of channels) expect(ids).toEqual(channels[0]);
	});
});

describe("a wiggle", () => {
	test("moves around the value, without keys", () => {
		const animations = setRule({ animations: undefined, propertyPath: PATH, rule: WIGGLE });
		expect(hasKeyframesForPath({ animations, propertyPath: PATH })).toBe(false);
		expect(isPathAnimated({ animations, propertyPath: PATH })).toBe(true);
		const values = Array.from({ length: 300 }, (_, frame) => read(animations, frame / 30, 500));
		expect(Math.max(...values)).toBeGreaterThan(508);
		expect(Math.min(...values)).toBeLessThan(492);
		expect(Math.max(...values.map((value) => Math.abs(value - 500)))).toBeLessThan(26);
		// Smooth: no step from one picture to the next.
		expect(Math.max(...values.slice(1).map((value, index) => Math.abs(value - values[index])))).toBeLessThan(6);
	});

	test("the same seed always moves the same way, another one does not", () => {
		const path = (seed: number) => [0.3, 1.1, 2.7].map((time) => read(setRule({ animations: undefined, propertyPath: PATH, rule: { ...WIGGLE, seed } }), time));
		expect(path(7)).toEqual(path(7));
		expect(path(7)).not.toEqual(path(8));
	});

	test("goes on top of keyframes, and stays when they go", () => {
		const alone = setRule({ animations: undefined, propertyPath: PATH, rule: WIGGLE });
		const keyed = withRule([[0, 0], [2, 100]], WIGGLE);
		expect(read(keyed, 1)).toBeCloseTo(50 + read(alone, 1), 9);
		const without = removeElementKeyframe({ animations: removeElementKeyframe({ animations: keyed, propertyPath: PATH, keyframeId: "k0" }), propertyPath: PATH, keyframeId: "k1" });
		expect(read(without, 1)).toBeCloseTo(read(alone, 1), 9);
		expect(removeElementKeyframe({ animations: withRule([[0, 5]], SPRING), propertyPath: PATH, keyframeId: "k0" })).toBeUndefined();
	});
});

describe("a sway", () => {
	test("swings evenly around the value, or around its keyframes", () => {
		const animations = setRule({ animations: undefined, propertyPath: PATH, rule: SWAY });
		expect(isPathAnimated({ animations, propertyPath: PATH })).toBe(true);
		for (const [time, value] of [[0, 500], [0.25, 500 + 20 * Math.SQRT1_2], [0.5, 520], [1, 500], [1.5, 480], [2, 500], [8.5, 520]]) expect(read(animations, time, 500)).toBeCloseTo(value, 9);
		expect(read(withRule([[0, 0], [2, 100]], SWAY), 0.5)).toBeCloseTo(45, 9);
	});
});

describe("a spring", () => {
	test("goes past the target, swings and rests", () => {
		const animations = withRule([[0, 0], [0.1, 100]], SPRING);
		const after = Array.from({ length: 4400 }, (_, index) => read(animations, 0.1 + index / 10_000));
		expect(read(animations, 0.05)).toBe(50);
		expect(Math.max(...after)).toBeCloseTo(140, 1);
		expect(Math.min(...after)).toBeCloseTo(100 - 40 * 0.45, 1);
		// Swings 0.11 s apart.
		expect(after.indexOf(Math.min(...after)) - after.indexOf(Math.max(...after))).toBeCloseTo(1100, -1);
		expect(read(animations, 0.54)).toBe(100);
		expect(read(animations, 3)).toBe(100);
	});

	test("only where the value stops, for the whole way it came", () => {
		const through = withRule([[0, 0], [0.5, 50], [1, 100], [2, 100], [2.1, 60]], SPRING);
		expect(read(through, 0.6)).toBeCloseTo(60, 9);
		const peak = (from: number) => Math.max(...Array.from({ length: 200 }, (_, index) => Math.abs(read(through, from + index / 1000) - (from === 1 ? 100 : 60))));
		expect(peak(1)).toBeCloseTo(40, 1);
		expect(peak(2.1)).toBeCloseTo(16, 1);
		// A value that jumps and holds stops at every key.
		const held = withRule([[0, 0, "step"], [1, 50, "step"], [2, 100, "step"]], SPRING);
		expect(Math.max(...Array.from({ length: 200 }, (_, index) => read(held, 1 + index / 1000)))).toBeCloseTo(70, 1);
	});
});

describe("a clip with a rule", () => {
	const CASES: [string, ElementAnimations][] = [
		["repeat", withRule([[0.2, 0], [0.7, 60], [1.3, 100]], REPEAT)],
		["mirror", withRule([[0.2, 0], [0.7, 60], [1.3, 100]], MIRROR)],
		["wiggle", withRule([[0.5, 0], [3, 100]], WIGGLE)],
		["wiggle alone", { [PATH]: { keys: [], rule: WIGGLE } }],
		["sway", withRule([[0.5, 0], [3, 100]], SWAY)],
		["sway alone", { [PATH]: { keys: [], rule: SWAY } }],
		["spring", withRule([[0.5, 0], [2.4, 100]], { ...SPRING, settle: 1 })],
	];

	for (const [name, animations] of CASES) {
		test(`plays on over a split and a trim: ${name}`, () => {
			const { leftAnimations, rightAnimations } = splitAnimationsAtTime({ animations, splitTime: at(2.5) });
			for (const time of [0, 0.6, 1.9, 2.45]) expect(read(leftAnimations, time)).toBeCloseTo(read(animations, time), 9);
			for (const time of [0, 0.1, 0.8, 3.1]) expect(read(rightAnimations, time)).toBeCloseTo(read(animations, time + 2.5), 9);
			const again = splitAnimationsAtTime({ animations: rightAnimations, splitTime: at(1) }).rightAnimations;
			expect(read(again, 0.4)).toBeCloseTo(read(animations, 3.9), 9);
			const trimmed = shiftAnimationTimes({ animations, offset: -at(1.1) as MediaTime });
			expect(read(trimmed, 1)).toBeCloseTo(read(animations, 2.1), 9);
			expect(read(cloneAnimations({ animations, shouldRegenerateKeyframeIds: true }), 1.2)).toBeCloseTo(read(animations, 1.2), 9);
		});
	}

	test("a changed curve leaves the rule", () => {
		const animations = withRule([[0, 0], [1, 100]], MIRROR);
		const changed = [
			setSegmentEasing({ animations, propertyPath: PATH, time: at(0), curve: [0.42, 0, 0.1, 1.4] }),
			setSegmentKind({ animations, propertyPath: PATH, time: at(0), kind: "step" }),
			updateScalarKeyframeCurve({ animations, propertyPath: PATH, componentKey: "value", keyframeId: channelOf(animations).keys[0].id, patch: { segmentToNext: "bezier", rightHandle: { dt: at(0.3), dv: 0 } } }),
		];
		for (const after of changed) {
			expect(getRule({ animations: after, propertyPath: PATH })).toEqual(MIRROR);
			expect(read(after, 1.7)).not.toBe(read(animations, 1.7));
		}
	});

	test("at another speed its keys go along, and a wiggle or a sway stays as fast as it was", () => {
		expect(read(scaleAnimationTimes({ animations: withRule([[0, 0], [1, 100]], REPEAT), factor: 0.5 }), 1.75)).toBe(50);
		for (const rule of [WIGGLE, SWAY]) {
			const alone = setRule({ animations: undefined, propertyPath: PATH, rule });
			expect(read(scaleAnimationTimes({ animations: alone, factor: 0.5 }), 1.3)).toBe(read(alone, 1.3));
		}
	});

	test("made larger, it wiggles and sways as much larger, with keyframes or without", () => {
		const scaled = (animations: ElementAnimations, value?: number) => mapKeyValues({ animations, propertyPath: PATH, map: (number) => number * 3, slope: (from, to) => to / from, value });
		for (const rule of [WIGGLE, SWAY]) {
			expect(getRule({ animations: scaled(withRule([[0, 10], [1, 20]], rule)), propertyPath: PATH })).toEqual({ ...rule, amount: 60 });
			expect(getRule({ animations: scaled({ [PATH]: { keys: [], rule } }, 2), propertyPath: PATH })).toEqual({ ...rule, amount: 60 });
		}
		const spring = withRule([[0, 10], [1, 20]], SPRING);
		expect(getRule({ animations: scaled(spring), propertyPath: PATH })).toEqual(SPRING);
	});

	test("a mirrored size grows and shrinks as the one it mirrors, on its own, on keyframes, as keyframes and turned over", () => {
		const SCALE = "transform.scaleX";
		const size = (animations: ElementAnimations | undefined, seconds: number, value: number) => resolveAnimationPathValueAtTime({ animations, propertyPath: SCALE, localTime: at(seconds), fallbackValue: value });
		const times = [0, 0.4, 0.5, 1.3, 1.5, 3.1];
		for (const rule of [{ ...SWAY, amount: 0.2 }, { ...WIGGLE, amount: 0.2 }, { ...SWAY, amount: 3 }]) {
			const alone: ElementAnimations = { [SCALE]: { keys: [], rule } };
			const keyed = (sign: number): ElementAnimations => ({ [SCALE]: { keys: keysOf([[0, sign], [4, 2 * sign]]), rule } });
			const turned = mapKeyValues({ animations: alone, propertyPath: SCALE, map: (number) => -number, slope: () => -1, value: 1 });
			for (const time of times) {
				const right = size(alone, time, 1);
				expect(size(alone, time, -1)).toBeCloseTo(-right, 9);
				expect(size(turned, time, -1)).toBeCloseTo(-right, 9);
				expect(size(keyed(-1), time, 1)).toBeCloseTo(-size(keyed(1), time, 1), 9);
				expect(Math.abs(size(bakeRule({ animations: alone, propertyPath: SCALE, value: -1, duration: at(4) }), time, -1) + right)).toBeLessThan(0.01);
			}
		}
	});

	test("mirrored, a sway goes the other way at every moment, also after a cut, and back again", () => {
		const mirrored = (animations: ElementAnimations) => mapKeyValues({ animations, propertyPath: PATH, map: (number) => -number, slope: () => -1, value: 3 })!;
		const alone: ElementAnimations = { [PATH]: { keys: [], rule: SWAY } };
		for (const animations of [alone, withRule([[0, 10], [1, 20]], SWAY), splitAnimationsAtTime({ animations: alone, splitTime: at(1.3) }).rightAnimations!]) {
			const other = mirrored(animations);
			for (const time of [0, 0.3, 0.5, 1.2, 4.7]) {
				expect(read(other, time, -3)).toBeCloseTo(-read(animations, time, 3), 3);
				expect(read(mirrored(other), time, 3)).toBeCloseTo(read(animations, time, 3), 3);
			}
			expect(getRule({ animations: other, propertyPath: PATH })).toMatchObject({ amount: SWAY.amount });
		}
		expect(getRule({ animations: mirrored({ [PATH]: { keys: [], rule: WIGGLE } }), propertyPath: PATH })).toEqual(WIGGLE);
	});
});

describe("turned into keyframes", () => {
	const eased = (animations: ElementAnimations, seconds: number) => setSegmentEasing({ animations, propertyPath: PATH, time: at(seconds), curve: [0.42, 0, 0.1, 1.4] })!;
	const CASES: [string, ElementAnimations, number][] = [
		["repeat", withRule([[0, 0], [0.5, 60], [1, 0]], REPEAT), 0],
		["repeat, jumping back", withRule([[0.3, 0], [0.8, 60], [1.2, 100]], REPEAT), 0],
		["repeat with curves", eased(eased(withRule([[0, 0], [0.5, 60], [1, 0]], REPEAT), 0), 0.5), 0],
		["mirror", withRule([[0.2, 0], [0.7, 60], [1.3, 100]], MIRROR), 0],
		["mirror with curves", eased(eased(withRule([[0.2, 0], [0.7, 60], [1.3, 100]], MIRROR), 0.2), 0.7), 0],
		["mirror with held values", withRule([[0.2, 0, "step"], [0.7, 60], [1.3, 100, "step"], [1.5, 20]], MIRROR), 0],
		["a loop cut off at the front", splitAnimationsAtTime({ animations: eased(withRule([[0.3, 0], [0.8, 60], [1.2, 100]], REPEAT), 0.3), splitTime: at(2.1) }).rightAnimations!, 0],
		["a mirror cut off at the front", splitAnimationsAtTime({ animations: eased(withRule([[0.3, 0], [0.8, 60], [1.2, 100]], MIRROR), 0.3), splitTime: at(2.1) }).rightAnimations!, 0],
		["wiggle", { [PATH]: { keys: [], rule: WIGGLE } }, 300],
		["wiggle on keyframes", eased(withRule([[0.5, 0], [3, 100]], WIGGLE), 0.5), 0],
		["wiggle on held values", withRule([[0, 0, "step"], [1.25, 50, "step"], [2.5, 100]], WIGGLE), 0],
		["sway", { [PATH]: { keys: [], rule: SWAY } }, 300],
		["a sway cut off at the front", splitAnimationsAtTime({ animations: { [PATH]: { keys: [], rule: SWAY } }, splitTime: at(2.3) }).rightAnimations!, 300],
		["a sway longer than the clip", { [PATH]: { keys: [], rule: { ...SWAY, seconds: 40 } } }, 300],
		["sway on keyframes", eased(withRule([[0.5, 0], [3, 100]], SWAY), 0.5), 0],
		["spring", withRule([[0, 0], [0.1, 100], [1, 100], [1.2, 20]], SPRING), 0],
		["spring on a jump", withRule([[0, 0, "step"], [1, 50, "step"], [2, 100]], SPRING), 0],
	];

	for (const [name, animations, value] of CASES) {
		test(`it plays the same: ${name}`, () => {
			const seconds = 5;
			const baked = bakeRule({ animations, propertyPath: PATH, value, duration: at(seconds) });
			const { keys, rule } = channelOf(baked);
			expect(channelOf(animations).rule).toBeDefined();
			expect(rule).toBeUndefined();
			expect(new Set(keys.map(({ id }) => id)).size).toBe(keys.length);
			const seen = Array.from({ length: seconds * 30 + 1 }, (_, frame) => read(animations, frame / 30, value));
			const range = Math.max(...seen) - Math.min(...seen);
			for (const [frame, was] of seen.entries()) expect(Math.abs(read(baked, frame / 30, value) - was)).toBeLessThanOrEqual(range * 0.001 + 1e-6);
			// Far fewer than one for every picture.
			expect(keys.length).toBeLessThan(60);
		});
	}

	test("a loop of two ticks on an hour ends", () => {
		const tiny: ElementAnimations = { [PATH]: { keys: [0, 1].map((time): ScalarAnimationKey => ({ id: `${time}`, time: time as MediaTime, value: time, segmentToNext: "linear", tangentMode: "flat" })), rule: REPEAT } };
		expect(channelOf(bakeRule({ animations: tiny, propertyPath: PATH, value: 0, duration: at(3600) })).keys.length).toBeLessThan(60_000);
	});

	test("the fastest sway goes on to the end of an hour", () => {
		const baked = bakeRule({ animations: { [PATH]: { keys: [], rule: { ...SWAY, seconds: 0.1 } } }, propertyPath: PATH, value: 0, duration: at(3600) });
		expect(channelOf(baked).keys.at(-1)!.time).toBeGreaterThanOrEqual(at(3600));
	});

	test("a sway is a key at each end of its swing, from before the clip to after it", () => {
		const baked = bakeRule({ animations: { [PATH]: { keys: [], rule: SWAY } }, propertyPath: PATH, value: 100, duration: at(4) });
		expect(channelOf(baked).keys.map(({ time, value }) => [time / TICKS_PER_SECOND, value])).toEqual([[-0.5, 80], [0.5, 120], [1.5, 80], [2.5, 120], [3.5, 80], [4.5, 120]]);
	});

	test("a wiggle is one curve between its random points", () => {
		const baked = bakeRule({ animations: { [PATH]: { keys: [], rule: WIGGLE } }, propertyPath: PATH, value: 0, duration: at(4) });
		expect(channelOf(baked).keys.map(({ time }) => time / TICKS_PER_SECOND)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
	});

	test("without a rule nothing changes", () => {
		const animations: ElementAnimations = { [PATH]: { keys: keysOf([[0, 0], [1, 1]]) } };
		expect(bakeRule({ animations, propertyPath: PATH, value: 0, duration: at(2) })).toBe(animations);
	});
});

describe("giving a rule", () => {
	test("a loop and a spring need two keyframes, a color only loops, a choice does nothing", () => {
		const one: ElementAnimations = { [PATH]: { keys: keysOf([[0, 0]]) } };
		expect(ruleRefusal({ animations: undefined, propertyPath: PATH, rule: REPEAT, value: 0 })).toBe("keys");
		expect(ruleRefusal({ animations: one, propertyPath: PATH, rule: SPRING, value: 0 })).toBe("keys");
		expect(ruleRefusal({ animations: one, propertyPath: PATH, rule: WIGGLE, value: 0 })).toBeUndefined();
		expect(ruleRefusal({ animations: undefined, propertyPath: PATH, rule: SWAY, value: 0 })).toBeUndefined();
		expect(ruleRefusal({ animations: undefined, propertyPath: "color", rule: SWAY, value: "#ffffff" })).toBe("color");
		expect(ruleRefusal({ animations: undefined, propertyPath: "color", rule: WIGGLE, value: "#ffffff" })).toBe("color");
		expect(ruleRefusal({ animations: undefined, propertyPath: "color", rule: REPEAT, value: "#ffffff" })).toBe("keys");
		expect(ruleRefusal({ animations: undefined, propertyPath: "params.shape", rule: REPEAT, value: "round" })).toBe("choice");
	});

	test("taken off, the keyframes are as they were", () => {
		const animations: ElementAnimations = { [PATH]: { keys: keysOf([[0, 0], [1, 1]]) } };
		const ruled = setRule({ animations, propertyPath: PATH, rule: SPRING });
		expect(channelOf(setRule({ animations: ruled, propertyPath: PATH, rule: undefined })).keys.map(({ id, time, value }) => [id, time, value])).toEqual(keysOf([[0, 0], [1, 1]]).map(({ id, time, value }) => [id, time, value]));
		expect(setRule({ animations: setRule({ animations: undefined, propertyPath: PATH, rule: WIGGLE }), propertyPath: PATH, rule: undefined })).toBeUndefined();
	});
});
