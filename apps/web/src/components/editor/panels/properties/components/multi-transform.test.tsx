import { expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { hasTransform, relativeTransformUpdates, transformStart } = await import("./multi-transform");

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
	const start = transformStart(clips);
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
	// Zooming all the way down stops at the smallest size, still mirrored.
	const tiny = relativeTransformUpdates({ start, change: { zoom: -100, dx: 0, dy: 0 }, clips });
	expect(tiny[1].patch.params).toEqual({ "transform.scaleX": -0.01, "transform.scaleY": 0.01 });
	// No change, no update.
	expect(relativeTransformUpdates({ start, change: { zoom: 0, dx: 0, dy: 0 }, clips })).toEqual([]);
});

test("a clip with keyframes on its size or place keeps that side (#1450)", () => {
	const clips = [
		{ trackId: "t", element: clip("zoomed", "video", {}, { "transform.scaleX": { keys: [] } }) },
		{ trackId: "t", element: clip("moving", "video", {}, { "transform.positionY": { keys: [] } }) },
	];
	const start = transformStart(clips);
	const updates = relativeTransformUpdates({ start, change: { zoom: 10, dx: 5, dy: 5 }, clips });
	expect(updates.map(({ elementId, patch }) => [elementId, Object.keys(patch.params ?? {})])).toEqual([
		["zoomed", ["transform.positionX", "transform.positionY"]],
		["moving", ["transform.scaleX", "transform.scaleY"]],
	]);
});

test("with several clips selected, Properties offers their zoom and place, leaving locked clips out (#1450)", async () => {
	const panel = (await Bun.file(new URL("../index.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(panel).toContain("<MultiTransformControl refs={selectedElements} />");
	const section = (await Bun.file(new URL("./multi-transform.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(section).toContain(".filter(({ track, element }) => hasTransform(element) && !isLockedElement(track, element))");
	expect(section).toContain("if (updates.length) editor.timeline.updateElements({ updates });");
	expect(section).toContain("onScrubCancel={cancel}");
});
