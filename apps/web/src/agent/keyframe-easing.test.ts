import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { agentEasingCurve } = await import("./elements");
const { resolveAnimationPathValueAtTime } = await import("@/animation");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const scenes = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (list: TScene[], ops: unknown[]) =>
	computeAgentDraft({ scenes: list, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const title = (list: TScene[]) => list[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((element) => element.agentId === "T")!;
const scaleAt = (element: TimelineElement, seconds: number) =>
	resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: "transform.scaleX", localTime: T(seconds), fallbackValue: 1 }) as number;
const add = (keyframes: unknown[]) => ({ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "T", name: "Title", text: "Hi", start: 0, duration: 2, keyframes } });

describe("keyframe easing for agents", () => {
	test("out-back overshoots the next key's value before settling on it; linear goes straight", () => {
		const keys = (easing?: unknown) => [{ path: "scale", time: 0, value: 0.6, ...(easing === undefined ? {} : { easing }) }, { path: "scale", time: 1, value: 1 }];
		const eased = title(run(scenes(), [add(keys("out-back"))]).scenes);
		const values = [0.2, 0.4, 0.6, 0.8].map((seconds) => scaleAt(eased, seconds));
		expect(Math.max(...values)).toBeGreaterThan(1.02);
		expect(scaleAt(eased, 1)).toBeCloseTo(1, 6);
		expect(scaleAt(eased, 0)).toBeCloseTo(0.6, 6);
		const straight = title(run(scenes(), [add(keys())]).scenes);
		expect(scaleAt(straight, 0.5)).toBeCloseTo(0.8, 6);
	});

	test("a cubic-bezier array, here the design's own out-back, on a set op's keys too", () => {
		const added = run(scenes(), [add([])]).scenes;
		const set = run(added, [{ op: "set", match: { agentId: "T" }, keyframes: [
			{ path: "scale", time: 0, value: 0.6, easing: [1 / 3, 1.733, 2 / 3, 1] },
			{ path: "scale", time: 1, value: 1 },
		] }]);
		expect(set.results[0]).toMatchObject({ ok: true });
		const element = title(set.scenes);
		expect(Math.max(...[0.3, 0.5, 0.7].map((seconds) => scaleAt(element, seconds)))).toBeGreaterThan(1.05);
	});

	test("easings it does not know fail the op, and the names map to curves", () => {
		const bad = run(scenes(), [add([{ path: "scale", time: 0, value: 0.6, easing: "wobble" }, { path: "scale", time: 1, value: 1 }])]);
		expect(bad.results[0]).toMatchObject({ ok: false });
		expect(String(bad.results[0].error)).toContain("invalid easing");
		expect(() => agentEasingCurve("toString")).toThrow("invalid easing");
		// A bounce is keyframes, not one curve: a transition cannot take it.
		expect(() => agentEasingCurve("bounce")).toThrow("keyframes only");
		expect(() => agentEasingCurve([1.5, 0, 0.5, 1])).toThrow("invalid easing");
		expect(agentEasingCurve("linear")).toBeNull();
		expect(agentEasingCurve("out-back")).toEqual([0.34, 1.56, 0.64, 1]);
		expect(agentEasingCurve([0.2, -0.5, 0.8, 1.5])).toEqual([0.2, -0.5, 0.8, 1.5]);
	});

	test("bounce falls to the next value, bounces back three times lower each time, and settles there", () => {
		// 1.1 s: the landings fall on 0.4, 0.8 and 1.0 s, the tops of the bounces on 0.6, 0.9 and 1.05 s.
		const bounced = title(run(scenes(), [add([{ path: "scale", time: 0, value: 0.6, easing: "bounce" }, { path: "scale", time: 1.1, value: 1 }])]).scenes);
		const at = (seconds: number) => Math.round(scaleAt(bounced, seconds) * 10000) / 10000;
		// The tops are 75%, 94% and 98% of the way, as scale keeps them: in steps of 0.01.
		expect([0, 0.4, 0.6, 0.8, 0.9, 1, 1.05, 1.1].map(at)).toEqual([0.6, 1, 0.9, 1, 0.98, 1, 0.99, 1]);
		// Each arc is a parabola: halfway down the first fall it has covered a quarter of the way.
		expect(at(0.2)).toBe(0.7);
		// Halfway up the first bounce it has risen three quarters of its height.
		expect(at(0.5)).toBe(0.925);
		const samples = Array.from({ length: 111 }, (_, i) => scaleAt(bounced, i / 100));
		expect(Math.max(...samples)).toBeLessThanOrEqual(1 + 1e-9);
		// Six keys in between, on both axes of `scale`; they stay keys the person can edit.
		const keyCount = (path: string) => {
			const data = bounced.animations?.[path] as { keys?: unknown[] } | undefined;
			return data?.keys?.length;
		};
		expect([keyCount("transform.scaleX"), keyCount("transform.scaleY")]).toEqual([8, 8]);
	});

	test("bounce on a last key, or towards the same value, adds nothing; on a key that is not a number it fails", () => {
		const last = title(run(scenes(), [add([{ path: "scale", time: 0, value: 0.6 }, { path: "scale", time: 1, value: 1, easing: "bounce" }])]).scenes);
		expect((last.animations?.["transform.scaleX"] as { keys: unknown[] }).keys).toHaveLength(2);
		const flat = title(run(scenes(), [add([{ path: "scale", time: 0, value: 1, easing: "bounce" }, { path: "scale", time: 1, value: 1 }])]).scenes);
		expect((flat.animations?.["transform.scaleX"] as { keys: unknown[] }).keys).toHaveLength(2);
		const color = run(scenes(), [add([{ path: "color", time: 0, value: "#ff0000", easing: "bounce" }, { path: "color", time: 1, value: "#0000ff" }])]);
		expect(color.results[0]).toMatchObject({ ok: false });
		expect(String(color.results[0].error)).toContain("bounce needs a number");
	});
});
