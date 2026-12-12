import { expect, mock, test } from "bun:test";
import type { VisualElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { buildTransformGesturePatch, captureTransformGestureTarget } = await import("./transform-gesture");
const { getChannel, getElementKeyframes, setChannel, upsertPathKeyframe } = await import("@/animation");
const { NUMBER_CHANNEL_LAYOUT } = await import("@/params");
const { mediaTime } = await import("@/wasm");

const key = (animations: unknown, propertyPath: string, ticks: number, value: number) => upsertPathKeyframe({
	animations: animations as never, propertyPath: propertyPath as never, time: mediaTime({ ticks }), value,
	channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value,
}) as Record<string, unknown>;
const clip = (animations: Record<string, unknown>) => ({
	id: "a", type: "video", name: "a", startTime: 0, duration: 120_000,
	params: { "transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0 },
	animations,
}) as unknown as VisualElement;
const values = (animations: unknown, propertyPath: string) => getElementKeyframes({ animations: animations as never })
	.filter((entry) => entry.propertyPath === propertyPath).map((entry) => entry.value);

test("a canvas drag of several clips changes all the keys of a keyframed clip the playhead is not in (its end included)", () => {
	// A pan from 50 to 150, and a mirrored push-in from -2 to -4 whose first key has a curve handle.
	let animations = key(key(undefined, "transform.positionX", 0, 50), "transform.positionX", 60_000, 150);
	animations = key(key(animations, "transform.scaleX", 0, -2), "transform.scaleX", 60_000, -4);
	const channel = getChannel({ animations: animations as never, propertyPath: "transform.scaleX" as never }) as { keys: object[] };
	animations = setChannel({ animations: animations as never, propertyPath: "transform.scaleX" as never, channel: {
		...channel, keys: channel.keys.map((entry, index) => index === 0 ? { ...entry, rightHandle: { dt: 10_000, dv: -1 } } : entry),
	} as never }) as Record<string, unknown>;
	const element = clip(animations);
	// The playhead at the clip's end: the canvas shows the next clip there.
	const target = captureTransformGestureTarget({ element, timelineTime: 120_000 });
	expect(target.isWithinRange).toBe(false);
	const patch = buildTransformGesturePatch({ target, values: {
		"transform.positionX": target.values["transform.positionX"] + 40,
		"transform.scaleX": target.values["transform.scaleX"] * 1.5,
		"transform.positionY": 12,
	} });
	expect(values(patch.animations, "transform.positionX")).toEqual([90, 190]);
	expect(values(patch.animations, "transform.scaleX")).toEqual([-3, -6]);
	const handle = (getChannel({ animations: patch.animations as never, propertyPath: "transform.scaleX" as never }) as { keys: { rightHandle?: { dv: number } }[] }).keys[0].rightHandle;
	expect(handle?.dv).toBeCloseTo(-1.5, 9);
	// What has no keys is written as before.
	expect(patch.params).toEqual({ "transform.positionY": 12 });
	// Scaled to nothing, a key stops at the smallest size, still mirrored.
	const shrunk = buildTransformGesturePatch({ target, values: { "transform.scaleX": 0 } });
	expect(values(shrunk.animations, "transform.scaleX")).toEqual([-0.01, -0.01]);
	// Inside the clip it is still one key at the playhead, the others as they were.
	const inside = captureTransformGestureTarget({ element, timelineTime: 30_000 });
	const keyed = buildTransformGesturePatch({ target: inside, values: { "transform.positionX": inside.values["transform.positionX"] + 5 } });
	expect(values(keyed.animations, "transform.positionX")).toEqual([50, 105, 150]);
	expect(keyed.params).toEqual({});
});
