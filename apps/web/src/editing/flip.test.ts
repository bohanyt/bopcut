import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { flipUpdates } = await import("./flip");
const { getElementKeyframes, resolveAnimationPathValueAtTime, upsertPathKeyframe } = await import("@/animation");
const { NUMBER_CHANNEL_LAYOUT } = await import("@/params");
const { getElementBounds } = await import("@/preview/element-bounds");
const { mediaTime } = await import("@/wasm");

const key = (animations: unknown, propertyPath: string, ticks: number, value: number) => upsertPathKeyframe({
	animations: animations as never, propertyPath: propertyPath as never, time: mediaTime({ ticks }), value,
	channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value,
}) as Record<string, unknown>;
const clip = (id: string, type: string, params: Record<string, unknown> = {}, animations?: Record<string, unknown>) =>
	({ id, type, name: id, startTime: 0, duration: 240_000, trimStart: 0, trimEnd: 0, params, mediaId: `media-${id}`, ...(animations ? { animations } : {}) }) as unknown as TimelineElement;
const applied = (element: TimelineElement, [update]: ReturnType<typeof flipUpdates>) =>
	({ ...element, ...update.patch, params: { ...element.params, ...update.patch.params } }) as TimelineElement;
const scaleAt = (element: TimelineElement, propertyPath: string, ticks: number) => Number(resolveAnimationPathValueAtTime({
	animations: element.animations, propertyPath: propertyPath as never, localTime: mediaTime({ ticks }), fallbackValue: element.params[propertyPath] ?? 1,
}));

test("a flip turns the sign of the scale on one axis, and a second flip brings it back", () => {
	const video = clip("v", "video", { "transform.scaleX": 0.5, "transform.scaleY": 0.5 });
	const once = applied(video, flipUpdates([{ trackId: "t", element: video }], "x"));
	expect([once.params["transform.scaleX"], once.params["transform.scaleY"]]).toEqual([-0.5, 0.5]);
	const back = applied(once, flipUpdates([{ trackId: "t", element: once }], "x"));
	expect(back.params["transform.scaleX"]).toBe(0.5);
	const upside = applied(video, flipUpdates([{ trackId: "t", element: video }], "y"));
	expect([upside.params["transform.scaleX"], upside.params["transform.scaleY"]]).toEqual([0.5, -0.5]);
	// A clip that never had its scale set flips from the default.
	const plain = clip("p", "image");
	expect(applied(plain, flipUpdates([{ trackId: "t", element: plain }], "x")).params["transform.scaleX"]).toBe(-1);
});

test("a clip whose scale has keyframes stays mirrored all the way through", () => {
	const growing = clip("g", "video", { "transform.scaleX": 1 }, key(key(undefined, "transform.scaleX", 0, 1), "transform.scaleX", 240_000, 2));
	const flipped = applied(growing, flipUpdates([{ trackId: "t", element: growing }], "x"));
	expect(getElementKeyframes({ animations: flipped.animations }).filter(({ propertyPath }) => propertyPath === "transform.scaleX").map(({ value }) => value)).toEqual([-1, -2]);
	for (const ticks of [0, 60_000, 120_000, 240_000]) expect(scaleAt(flipped, "transform.scaleX", ticks)).toBeCloseTo(-scaleAt(growing, "transform.scaleX", ticks));
});

test("a mirrored clip takes the same place in the frame, and sound and effect clips are left out", () => {
	const canvasSize = { width: 1920, height: 1080 };
	const photo = clip("ph", "image", { "transform.scaleX": 0.4, "transform.scaleY": 0.4, "transform.positionX": 300 });
	const mediaAsset = { id: "media-ph", width: 1000, height: 800 } as never;
	const flipped = applied(photo, flipUpdates([{ trackId: "t", element: photo }], "x"));
	const box = (element: TimelineElement) => {
		const bounds = getElementBounds({ element, canvasSize, mediaAsset, localTime: mediaTime({ ticks: 0 }) })!;
		return { cx: bounds.cx, cy: bounds.cy, width: Math.abs(bounds.width), height: Math.abs(bounds.height) };
	};
	expect(box(photo).width).toBeGreaterThan(0);
	expect(box(flipped)).toEqual(box(photo));
	expect(flipUpdates([{ trackId: "a", element: clip("s", "audio", { volume: 0 }) }, { trackId: "e", element: clip("fx", "effect") }], "x")).toEqual([]);
});
