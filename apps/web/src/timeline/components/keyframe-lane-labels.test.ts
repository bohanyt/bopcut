import { expect, mock, test } from "bun:test";
import type { ElementAnimations } from "@/animation/types";
import { upsertPathKeyframe } from "@/animation";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { getElementExpandedRows, getTrackExpandedRows } = await import("./expanded-layout");

test("a clip's own keyframe lanes are named like the track gutter and the Properties panel", () => {
	const clip = {
		id: "v", type: "video", name: "clip", mediaId: "m", startTime: 0, duration: 2 * TICKS_PER_SECOND, trimStart: 0, trimEnd: 0,
		params: { "transform.positionX": 0 },
		effects: [{ id: "fx", type: "blur", enabled: true, params: { intensity: 15 } }],
	} as unknown as TimelineElement;
	let animations: ElementAnimations | undefined;
	for (const path of ["transform.positionX", "effects.fx.params.intensity"]) {
		const target = resolveAnimationTarget({ element: clip, path });
		if (!target) throw new Error(`no target for ${path}`);
		animations = upsertPathKeyframe({
			animations, propertyPath: path, time: TICKS_PER_SECOND as MediaTime, value: 10,
			channelLayout: target.channelLayout, coerceValue: target.coerceValue,
		});
	}
	const element = { ...clip, animations } as TimelineElement;
	const rows = getElementExpandedRows({ element });
	expect(rows.map(({ propertyPath, labelKey }) => [propertyPath, labelKey])).toEqual([
		["transform.positionX", "params.positionX"],
		["effects.fx.params.intensity", "params.intensity"],
	]);
	const gutter = getTrackExpandedRows({ track: { id: "t", type: "video", elements: [element] } as never, expandedElementIds: new Set(["v"]) });
	expect(rows).toEqual(gutter);
});
