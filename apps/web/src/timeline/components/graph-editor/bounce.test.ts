import { describe, expect, mock, test } from "bun:test";
import type { AnimationPath } from "@/animation/types";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("@/agent/draft");
const { getScalarKeyframeContext, resolveAnimationPathValueAtTime } = await import("@/animation");
const { bounceProgress } = await import("@/animation/bounce");
const { bounceSegments } = await import("./session");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
/** A text clip with the given agent keyframes, as a draft adds it. */
function title(keyframes: unknown[]): TimelineElement {
	const scenes = [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
	} as TScene];
	const result = computeAgentDraft({
		scenes, rootSceneId: "main", mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		ops: [{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "T", name: "Title", text: "Hi", start: 0, duration: 2, keyframes } }] as never,
	});
	return result.scenes[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((element) => element.agentId === "T")!;
}
/** The graph editor's segment from the key at `seconds` of a path. */
function segment(element: TimelineElement, propertyPath: AnimationPath, seconds: number, componentKey = "value") {
	type Keys = { keys: { id: string; time: number }[] };
	const data = element.animations?.[propertyPath] as unknown as Keys | Record<string, Keys>;
	const keys: Keys["keys"] = "keys" in data && Array.isArray(data.keys) ? data.keys : Object.values(data as Record<string, Keys>)[0].keys;
	const keyframeId = keys.find((key) => key.time === T(seconds))!.id;
	const context = getScalarKeyframeContext({ animations: element.animations, propertyPath, componentKey, keyframeId });
	if (!context) throw new Error(`no segment on ${propertyPath} at ${seconds}`);
	return { propertyPath, context };
}
const valueAt = (element: TimelineElement, path: AnimationPath, seconds: number) =>
	resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: path, localTime: T(seconds), fallbackValue: 0 });

describe("Bounce in the graph editor", () => {
	test("bounces the selected segment with the keys the agents get, and the preset's picture is that motion", () => {
		const clip = title([{ path: "transform.positionY", time: 0, value: -500 }, { path: "transform.positionY", time: 1.1, value: 300 }]);
		const animations = bounceSegments({ element: clip, segments: [segment(clip, "transform.positionY", 0)] });
		const bounced = { ...clip, animations };
		const keys = (bounced.animations?.["transform.positionY"] as { keys: unknown[] }).keys;
		expect(keys).toHaveLength(8);
		// The same motion as an agent's `easing: "bounce"` on that key.
		const agent = title([{ path: "transform.positionY", time: 0, value: -500, easing: "bounce" }, { path: "transform.positionY", time: 1.1, value: 300 }]);
		for (let i = 0; i <= 110; i++) {
			expect(valueAt(bounced, "transform.positionY", i / 100)).toBeCloseTo(valueAt(agent, "transform.positionY", i / 100) as number, 6);
		}
		// The thumb drawn for the preset follows the keys it adds (positions are whole pixels).
		for (let i = 0; i <= 110; i++) {
			const expected = -500 + 800 * bounceProgress(i / 110);
			expect(Math.abs((valueAt(bounced, "transform.positionY", i / 100) as number) - expected)).toBeLessThanOrEqual(1);
		}
	});

	test("a color selected with a number keeps its curve; a last key or a flat segment adds nothing", () => {
		const clip = title([
			{ path: "opacity", time: 0, value: 0 }, { path: "opacity", time: 1, value: 1 },
			{ path: "color", time: 0, value: "#ff0000" }, { path: "color", time: 1, value: "#0000ff" },
			{ path: "transform.rotate", time: 0, value: 10 }, { path: "transform.rotate", time: 1, value: 10 },
		]);
		const animations = bounceSegments({ element: clip, segments: [segment(clip, "opacity", 0), segment(clip, "color", 0, "r")] });
		expect((animations?.opacity as { keys: unknown[] }).keys).toHaveLength(8);
		expect(animations?.color).toBe(clip.animations?.color);
		expect(bounceSegments({ element: clip, segments: [segment(clip, "opacity", 1)] })).toBe(clip.animations);
		expect(bounceSegments({ element: clip, segments: [segment(clip, "transform.rotate", 0)] })).toBe(clip.animations);
	});
});
