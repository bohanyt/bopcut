import { describe, expect, mock, test } from "bun:test";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { isClipDimmed } = await import("./timeline-element");

const clip = (hidden?: boolean) => ({ id: "c", type: "video", name: "c", ...(hidden ? { hidden } : {}) }) as unknown as TimelineElement;
const track = (hidden?: boolean) => ({ id: "t", type: "video" as const, ...(hidden ? { hidden } : {}) });

describe("a clip in the timeline", () => {
	test("is dimmed while the preview leaves it out: the clip hidden, or its whole track", () => {
		expect(isClipDimmed({ element: clip(), track: track() })).toBe(false);
		expect(isClipDimmed({ element: clip(true), track: track() })).toBe(true);
		expect(isClipDimmed({ element: clip(), track: track(true) })).toBe(true);
	});

	test("is dimmed as a drop target", () => {
		expect(isClipDimmed({ element: clip(), track: track(), isDropTarget: true })).toBe(true);
	});

	test("on a hidden track gets the track's hiding from the track row", async () => {
		const source = await Bun.file(new URL("./timeline-track.tsx", import.meta.url)).text();
		const clipTrack = source.slice(source.indexOf("const clipTrack = useMemo("), source.indexOf("const trackRef"));
		expect(clipTrack).toContain("...(trackHidden ? { hidden: true } : {})");
		expect(clipTrack).toContain("trackHidden]");
	});
});
