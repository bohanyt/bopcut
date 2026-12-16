import { describe, expect, test } from "bun:test";
import { getRule, setRule, upsertPathKeyframe } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import { video } from "@/timeline/__tests__/compound-fixtures";
import type { TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { type Follow, followOf, ownPoseAt, shownPose } from "./follow";
import { type Pose, POSE_KEYS, POSE_PATHS } from "./pose";
import { settled } from "./settle";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const REST: Pose = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 };
const keys = (path: string, values: [number, number][], animations?: ElementAnimations, interpolation: "linear" | "hold" | "bezier" = "linear") =>
	values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
		animations: all, propertyPath: path, time: T(seconds), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation,
	}), animations);
const clip = (id: string, start: number, duration: number, params: object = {}, animations?: ElementAnimations): TimelineElement => {
	const made = video(id, start, duration);
	return { ...made, params: { ...made.params, ...params }, ...(animations && { animations }) } as TimelineElement;
};
const followed = (element: TimelineElement, ...holders: TimelineElement[]): Follow =>
	followOf({ ...element, attachedTo: { to: holders.map(({ id }) => id), rest: REST } } as TimelineElement, new Map(holders.map((holder) => [holder.id, holder])))!;
/** The free clip is seen where the attached one was, at every frame and between them. */
function staysPut(element: TimelineElement, follow: Follow, free: TimelineElement, { space = false, close = 0.11 } = {}) {
	for (let time = 0; time <= element.duration; time += TICKS_PER_SECOND / 50) {
		const was = shownPose(ownPoseAt(element, time), follow, element.startTime + time, space, false);
		const now = ownPoseAt(free, time);
		for (const key of POSE_KEYS) if (Math.abs(now[key] - was[key]) > close) throw new Error(`${key} at ${time / TICKS_PER_SECOND}: ${now[key]}, was ${was[key]}`);
	}
}
const keyCount = (element: TimelineElement) => Object.fromEntries(Object.values(POSE_PATHS).flatMap((path) => {
	const channel = element.animations?.[path] as { keys: unknown[] } | undefined;
	return channel ? [[path, channel.keys.length]] : [];
}));

describe("a clip let go", () => {
	test("has the place it was at as its own, when nothing moved", () => {
		const child = clip("c", 0, 4, { "transform.positionX": 100 });
		const free = settled(child, { follow: followed(child, clip("h", 0, 4, { "transform.positionX": 40, "transform.scaleX": 2, "transform.scaleY": 2, "transform.rotate": 90 })), space: false });
		expect(free.params).toMatchObject({ "transform.positionX": 40, "transform.positionY": 200, "transform.rotate": 90, "transform.scaleX": 2, "transform.scaleY": 2 });
		expect(free.animations).toBeUndefined();
		expect(free).not.toHaveProperty("attachedTo");
	});

	test("takes over the keyframes of what it followed, with their easing, at their moments", () => {
		const child = clip("c", 1, 4, { "transform.positionX": 100 });
		const holder = clip("h", 0, 6, {}, keys("transform.positionX", [[2, 0], [3, 500]], undefined, "bezier"));
		const follow = followed(child, holder);
		const free = settled(child, { follow, space: false });
		expect(keyCount(free)).toEqual({ "transform.positionX": 2 });
		expect((free.animations!["transform.positionX"] as { keys: { time: number; value: number }[] }).keys.map(({ time, value }) => [time, value])).toEqual([[T(1), 100], [T(2), 600]]);
		staysPut(child, follow, free, { close: 0.001 });
	});

	test("away from the middle of what grows, its place gets that movement's keyframes too", () => {
		const child = clip("c", 0, 4, { "transform.positionX": 100 });
		const grown = keys("transform.scaleY", [[0, 1], [2, 3]], keys("transform.scaleX", [[0, 1], [2, 3]]));
		const follow = followed(child, clip("h", 0, 4, {}, grown));
		const free = settled(child, { follow, space: false });
		expect(keyCount(free)).toEqual({ "transform.positionX": 2, "transform.scaleX": 2, "transform.scaleY": 2 });
		staysPut(child, follow, free, { close: 0.001 });
	});

	test("round something that turns, and with keyframes of its own, it goes the same way in a few straight pieces", () => {
		const child = clip("c", 0.5, 3, { "transform.positionX": 300 }, keys("transform.positionY", [[0, 0], [2, 80]]));
		const follow = followed(child, clip("h", 0, 4, {}, keys("transform.rotate", [[0, 0], [2, 180]])));
		const free = settled(child, { follow, space: false });
		staysPut(child, follow, free);
		expect(keyCount(free)["transform.rotate"]).toBe(2);
		expect(keyCount(free)["transform.positionX"]).toBeLessThan(90);
	});

	test("a jump stays one, between two pieces and at a held keyframe", () => {
		const child = clip("c", 0, 4);
		const held = clip("one", 0, 2, {}, keys("transform.positionX", [[0, 10], [1.01, 300]], undefined, "hold"));
		const follow = followed(child, held, clip("two", 2, 2, { "transform.positionX": -50 }));
		const free = settled(child, { follow, space: false });
		for (const [seconds, x] of [[0, 10], [1.009, 10], [1.01, 300], [1.999, 300], [2, -50], [4, -50]]) expect(ownPoseAt(free, T(seconds)).x).toBeCloseTo(x, 3);
	});

	test("before what it followed starts and after its end it is where that started and ended", () => {
		const child = clip("c", 0, 6);
		// The last keyframe is past the clip's end: it never got there.
		const follow = followed(child, clip("h", 2, 2, {}, keys("transform.positionX", [[0, 0], [4, 400]])));
		const free = settled(child, { follow, space: false });
		expect([0, 2, 3, 4, 6].map((seconds) => ownPoseAt(free, T(seconds)).x)).toEqual([0, 0, 100, 200, 200]);
		expect(keyCount(free)).toEqual({ "transform.positionX": 2 });
	});

	test("through two that follow each other", () => {
		const child = clip("c", 0, 4, { "transform.positionX": 50 });
		const top = clip("top", 0, 4, {}, keys("transform.rotate", [[0, 0], [3, 90]]));
		const middle = { ...clip("middle", 0, 4, { "transform.positionY": 100 }), attachedTo: { to: ["top"], rest: REST } } as TimelineElement;
		const follow = followOf({ ...child, attachedTo: { to: ["middle"], rest: REST } } as TimelineElement, new Map([["top", top], ["middle", middle]]))!;
		staysPut(child, follow, settled(child, { follow, space: false }));
	});

	test("in a 3D scene it keeps its depth and its turns", () => {
		const child = clip("c", 0, 4, { "transform.positionX": 200, "transform.positionZ": 50 });
		const follow = followed(child, clip("h", 0, 4, { "transform.rotateX": 20 }, keys("transform.rotateY", [[0, 0], [3, 120]])));
		const free = settled(child, { follow, space: true });
		staysPut(child, follow, free, { space: true });
		expect(ownPoseAt(free, T(3)).z).not.toBeCloseTo(50, 0);
	});

	test("held at a moment it stays where it is then, and keeps its own keyframes", () => {
		const child = clip("c", 0, 4, {}, keys("transform.positionX", [[0, 0], [4, 100]]));
		const follow = followed(child, clip("h", 0, 4, {}, keys("transform.positionY", [[0, 0], [4, 400]])));
		const free = settled(child, { follow, space: false, heldAt: T(1) });
		expect(keyCount(free)).toEqual({ "transform.positionX": 2 });
		expect(ownPoseAt(free, T(1))).toMatchObject({ x: 25, y: 100 });
		expect(ownPoseAt(free, T(3))).toMatchObject({ x: 75, y: 100 });
	});

	describe("with rules", () => {
		const wiggle = { kind: "wiggle", amount: 30, perSecond: 2, seed: 4 } as const;
		const ruleOf = (element: TimelineElement, path: string) => getRule({ animations: element.animations, propertyPath: path });

		test("its own goes on the same way around its new place, also without keyframes", () => {
			for (const animations of [setRule({ animations: undefined, propertyPath: "transform.positionX", rule: wiggle }), setRule({ animations: keys("transform.positionX", [[0, 0], [3, 100]]), propertyPath: "transform.positionX", rule: wiggle })]) {
				const child = clip("c", 0, 4, { "transform.positionX": 100 }, animations);
				const follow = followed(child, clip("h", 0, 4, { "transform.positionX": 40, "transform.scaleX": 2, "transform.scaleY": 2 }));
				const free = settled(child, { follow, space: false });
				expect(ruleOf(free, "transform.positionX")).toEqual({ ...wiggle, amount: 60 });
				expect(keyCount(free)["transform.positionX"]).toBe(keyCount(child)["transform.positionX"]);
				staysPut(child, follow, free, { close: 0.001 });
			}
		});

		test("what it followed by one goes on as keyframes", () => {
			const child = clip("c", 1, 3, { "transform.positionX": 100 });
			for (const holder of [
				clip("h", 0, 6, { "transform.positionX": 20 }, setRule({ animations: undefined, propertyPath: "transform.positionX", rule: wiggle })),
				clip("h", 0, 6, {}, setRule({ animations: keys("transform.positionY", [[0, 0], [0.8, 200]]), propertyPath: "transform.positionY", rule: { kind: "loop", mode: "mirror" } })),
				clip("h", 0, 6, {}, setRule({ animations: keys("transform.rotate", [[0, 0], [0.6, 40], [2, 40], [2.5, 0]]), propertyPath: "transform.rotate", rule: { kind: "spring", past: 0.4, settle: 0.8 } })),
			]) {
				const follow = followed(child, holder);
				const free = settled(child, { follow, space: false });
				for (const path of Object.values(POSE_PATHS)) expect(ruleOf(free, path)).toBeUndefined();
				staysPut(child, follow, free, { close: 0.4 });
			}
		});
	});
});
