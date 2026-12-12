import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { hasTransform, relativeTransformUpdates, transformStart } = await import("./multi-transform");
const { getChannel, getElementKeyframes, setChannel, upsertPathKeyframe } = await import("@/animation");
const { NUMBER_CHANNEL_LAYOUT } = await import("@/params");
const { mediaTime } = await import("@/wasm");

/** Keyframes on these properties, one key each at the clip's start. */
const keyed = (values: Record<string, number>) => Object.entries(values).reduce<unknown>((animations, [propertyPath, value]) => upsertPathKeyframe({
	animations: animations as never, propertyPath: propertyPath as never, time: mediaTime({ ticks: 0 }), value,
	channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value,
}), undefined) as Record<string, unknown>;

const clip = (id: string, type: string, params: Record<string, unknown> = {}, animations?: Record<string, unknown>) =>
	({ id, type, name: id, startTime: 0, duration: 120_000, params, ...(animations ? { animations } : {}) }) as unknown as TimelineElement;

test("zoom and place clips with a picture, not sound, effect clips or transition parts (#1450)", () => {
	expect(["video", "image", "text", "sticker", "graphic", "compound", "audio", "effect"].filter((type) => hasTransform(clip("x", type))))
		.toEqual(["video", "image", "text", "sticker", "graphic", "compound"]);
	expect(hasTransform({ ...clip("p", "video"), transitionOf: "b" } as TimelineElement)).toBe(false);
});

test("every clip zooms by the same percent and moves by the same distance, each from its own (#1450)", () => {
	const clips = [
		{ trackId: "t1", element: clip("a", "video", { "transform.scaleX": 1, "transform.scaleY": 1, "transform.positionX": 0, "transform.positionY": 0, volume: -3 }) },
		// Mirrored and stretched: both kept.
		{ trackId: "t2", element: clip("b", "image", { "transform.scaleX": -2, "transform.scaleY": 1.5, "transform.positionX": 100, "transform.positionY": -50 }) },
		// No transform params yet: the defaults.
		{ trackId: "t2", element: clip("c", "text", {}) },
	];
	const start = transformStart(clips, 0);
	const zoomed = relativeTransformUpdates({ start, change: { zoom: 20, dx: 0, dy: 0 }, clips });
	expect(zoomed.map(({ trackId, elementId, patch }) => [trackId, elementId, patch.params])).toEqual([
		["t1", "a", { "transform.scaleX": 1.2, "transform.scaleY": 1.2 }],
		["t2", "b", { "transform.scaleX": -2.4, "transform.scaleY": 1.8 }],
		["t2", "c", { "transform.scaleX": 1.2, "transform.scaleY": 1.2 }],
	]);
	const moved = relativeTransformUpdates({ start, change: { zoom: 0, dx: 40, dy: -10 }, clips });
	expect(moved.map(({ patch }) => patch.params)).toEqual([
		{ "transform.positionX": 40, "transform.positionY": -10 },
		{ "transform.positionX": 140, "transform.positionY": -60 },
		{ "transform.positionX": 40, "transform.positionY": -10 },
	]);
	// Moving one way writes only that side: a place between pixels stays as it is on the other.
	const between = [{ trackId: "t", element: clip("s", "video", { "transform.positionX": 10.4, "transform.positionY": 3 }) }];
	expect(relativeTransformUpdates({ start: transformStart(between, 0), change: { zoom: 0, dx: 0, dy: 5 }, clips: between })[0].patch.params)
		.toEqual({ "transform.positionY": 8 });
	// And on the side it moves, it moves by exactly the distance, as on the canvas.
	expect(relativeTransformUpdates({ start: transformStart(between, 0), change: { zoom: 0, dx: 5, dy: 0 }, clips: between })[0].patch.params)
		.toEqual({ "transform.positionX": 15.4 });
	// Zooming all the way down stops at the smallest size, still mirrored.
	const tiny = relativeTransformUpdates({ start, change: { zoom: -100, dx: 0, dy: 0 }, clips });
	expect(tiny[1].patch.params).toEqual({ "transform.scaleX": -0.01, "transform.scaleY": 0.01 });
	// No change, no update.
	expect(relativeTransformUpdates({ start, change: { zoom: 0, dx: 0, dy: 0 }, clips })).toEqual([]);
});

test("a property with keyframes gets a keyframe at the playhead, as a drag on the canvas does (#1450)", () => {
	const clips = [
		{ trackId: "t", element: clip("zoomed", "video", {}, keyed({ "transform.scaleX": 2, "transform.scaleY": 2 })) },
		// A pan: only X has keys, so Y still moves on its own value.
		{ trackId: "t", element: clip("panning", "video", { "transform.positionY": 7 }, keyed({ "transform.positionX": 50 })) },
	];
	const at = 60_000;
	const keyAt = (patch: Partial<TimelineElement>, propertyPath: string) =>
		getElementKeyframes({ animations: patch.animations as never }).find((key) => key.propertyPath === propertyPath && key.time === at)?.value;
	const start = transformStart(clips, at);
	const [zoomed, panning] = relativeTransformUpdates({ start, change: { zoom: 10, dx: 5, dy: 5 }, clips });
	expect(zoomed.patch.params).toEqual({ "transform.positionX": 5, "transform.positionY": 5 });
	expect([keyAt(zoomed.patch, "transform.scaleX"), keyAt(zoomed.patch, "transform.scaleY")]).toEqual([2.2, 2.2]);
	expect(panning.patch.params).toEqual({ "transform.scaleX": 1.1, "transform.scaleY": 1.1, "transform.positionY": 12 });
	expect(keyAt(panning.patch, "transform.positionX")).toBe(55);
	// Moving only down leaves the panned side alone.
	const down = relativeTransformUpdates({ start, change: { zoom: 0, dx: 0, dy: 5 }, clips })[1].patch;
	expect([down.params, down.animations]).toEqual([{ "transform.positionY": 12 }, undefined]);
});

test("the playhead outside a clip with keyframes: its whole animation moves or scales, since a key at the playhead would not show", () => {
	const key = (animations: unknown, propertyPath: string, ticks: number, value: number) => upsertPathKeyframe({
		animations: animations as never, propertyPath: propertyPath as never, time: mediaTime({ ticks }), value,
		channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value,
	}) as Record<string, unknown>;
	// A pan from 50 to 150, and a push-in from 2 to 3 whose first key has a curve handle.
	const pan = key(keyed({ "transform.positionX": 50 }), "transform.positionX", 60_000, 150);
	let push = key(keyed({ "transform.scaleX": 2 }), "transform.scaleX", 60_000, 3);
	const channel = getChannel({ animations: push as never, propertyPath: "transform.scaleX" as never }) as { keys: { rightHandle?: unknown }[] };
	push = setChannel({ animations: push as never, propertyPath: "transform.scaleX" as never, channel: {
		...channel, keys: channel.keys.map((entry, index) => index === 0 ? { ...entry, rightHandle: { dt: 10_000, dv: 0.5 } } : entry),
	} as never }) as Record<string, unknown>;
	const clips = [
		{ trackId: "t", element: clip("panning", "video", { "transform.positionY": 7 }, pan) },
		{ trackId: "t", element: clip("pushing", "video", {}, push) },
	];
	const values = (patch: Partial<TimelineElement>, propertyPath: string) => getElementKeyframes({ animations: patch.animations as never })
		.filter((entry) => entry.propertyPath === propertyPath).map((entry) => entry.value);
	const [panning, pushing] = relativeTransformUpdates({ start: transformStart(clips, 500_000), change: { zoom: 10, dx: 5, dy: 5 }, clips });
	expect(values(panning.patch, "transform.positionX")).toEqual([55, 155]);
	// What has no keys is written as before.
	expect(panning.patch.params).toEqual({ "transform.scaleX": 1.1, "transform.scaleY": 1.1, "transform.positionY": 12 });
	expect(values(pushing.patch, "transform.scaleX")).toEqual([2.2, 3.3]);
	const handle = (getChannel({ animations: pushing.patch.animations as never, propertyPath: "transform.scaleX" as never }) as { keys: { rightHandle?: { dt: number; dv: number } }[] }).keys[0].rightHandle;
	expect(handle?.dt).toBe(10_000);
	expect(handle?.dv).toBeCloseTo(0.55, 9);
	expect(pushing.patch.params).toEqual({ "transform.scaleY": 1.1, "transform.positionX": 5, "transform.positionY": 5 });
	// Inside the clip it is still a key at the playhead, the other keys as they were.
	const inside = relativeTransformUpdates({ start: transformStart(clips, 30_000), change: { zoom: 0, dx: 5, dy: 0 }, clips })[0].patch;
	expect(values(inside, "transform.positionX")).toEqual([50, 105, 150]);
	// Keys a canvas drag left between pixels move by exactly the distance, not to whole pixels.
	const between = [{ trackId: "t", element: clip("between", "video", {}, key(keyed({ "transform.positionY": 20.25 }), "transform.positionY", 60_000, 80.5)) }];
	const nudged = relativeTransformUpdates({ start: transformStart(between, 500_000), change: { zoom: 0, dx: 0, dy: 5 }, clips: between })[0].patch;
	expect(values(nudged, "transform.positionY")).toEqual([25.25, 85.5]);
	// The key at the playhead inside the clip too: where the path is there, plus the distance.
	const midway = transformStart(between, 30_000);
	const shown = midway.get("between")!.target.values["transform.positionY"];
	expect(shown % 1).not.toBe(0);
	const keyedHere = relativeTransformUpdates({ start: midway, change: { zoom: 0, dx: 0, dy: 5 }, clips: between })[0].patch;
	expect(values(keyedHere, "transform.positionY")).toEqual([20.25, shown + 5, 80.5]);
	// At the clip's very end the canvas shows the next clip, not this one: all its keys change too.
	const atEnd = relativeTransformUpdates({ start: transformStart(clips, 120_000), change: { zoom: 10, dx: 0, dy: 0 }, clips })[1].patch;
	expect(values(atEnd, "transform.scaleX")).toEqual([2.2, 3.3]);
	// A mirrored clip stays mirrored; scaled down to nothing, each key stops at the smallest size and its
	// handle shrinks with it, not to flat.
	let mirrored = key(keyed({ "transform.scaleX": -2 }), "transform.scaleX", 60_000, -4);
	const flipped = getChannel({ animations: mirrored as never, propertyPath: "transform.scaleX" as never }) as { keys: unknown[] };
	mirrored = setChannel({ animations: mirrored as never, propertyPath: "transform.scaleX" as never, channel: {
		...flipped, keys: flipped.keys.map((entry, index) => index === 0 ? { ...(entry as object), rightHandle: { dt: 10_000, dv: -1 } } : entry),
	} as never }) as Record<string, unknown>;
	const pair = [...clips, { trackId: "t", element: clip("mirrored", "video", {}, mirrored) }];
	const shrunk = relativeTransformUpdates({ start: transformStart(pair, 500_000), change: { zoom: -100, dx: 0, dy: 0 }, clips: pair })[2].patch;
	expect(values(shrunk, "transform.scaleX")).toEqual([-0.01, -0.01]);
	const shrunkHandle = (getChannel({ animations: shrunk.animations as never, propertyPath: "transform.scaleX" as never }) as { keys: { rightHandle?: { dv: number } }[] }).keys[0].rightHandle;
	expect(shrunkHandle?.dv).toBeCloseTo(-0.005, 9);
	const grown = relativeTransformUpdates({ start: transformStart(pair, 500_000), change: { zoom: 50, dx: 0, dy: 0 }, clips: pair })[2].patch;
	expect(values(grown, "transform.scaleX")).toEqual([-3, -6]);
	// A key at no size at all: its handle scales by the drag's factor.
	const none = key(keyed({ "transform.scaleY": 0 }), "transform.scaleY", 60_000, 1);
	const zero = getChannel({ animations: none as never, propertyPath: "transform.scaleY" as never }) as { keys: unknown[] };
	const flat = setChannel({ animations: none as never, propertyPath: "transform.scaleY" as never, channel: {
		...zero, keys: zero.keys.map((entry, index) => index === 0 ? { ...(entry as object), rightHandle: { dt: 10_000, dv: 1 } } : entry),
	} as never }) as Record<string, unknown>;
	const nothing = [...clips, { trackId: "t", element: clip("nothing", "video", {}, flat) }];
	const fromZero = relativeTransformUpdates({ start: transformStart(nothing, 500_000), change: { zoom: 10, dx: 0, dy: 0 }, clips: nothing })[2].patch;
	const zeroHandle = (getChannel({ animations: fromZero.animations as never, propertyPath: "transform.scaleY" as never }) as { keys: { rightHandle?: { dv: number } }[] }).keys[0].rightHandle;
	expect(zeroHandle?.dv).toBeCloseTo(1.1, 9);
});

test("with several clips selected, Properties offers their zoom and place, leaving locked clips out (#1450)", async () => {
	const panel = (await Bun.file(new URL("../index.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(panel).toContain("<MultiTransformControl refs={selectedElements} />");
	const section = (await Bun.file(new URL("./multi-transform.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(section).toContain(".filter(({ track, element }) => hasTransform(element) && !isLockedElement(track, element))");
	expect(section).toContain("if (updates.length) editor.timeline.updateElements({ updates });");
	expect(section).toContain("onScrubCancel={cancel}");
	// Dragged back to no change mid-drag: the preview goes, so the canvas shows the clips as they are.
	expect(section).toContain("if (updates.length) editor.timeline.previewElementUpdates({ updates });\n\t\telse editor.timeline.discardPreview();");
	// Arrow keys on a focused field, and a handle named for what it changes.
	expect(section).toContain("onKeyDown={nudge(part)}");
	expect(section).toContain('handleLabel={t("properties.transformAllHandle", { name: label })}');
});
