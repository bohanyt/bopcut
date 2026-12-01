import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { MOTIONS, motionKeyframes } from "./motions";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));

const byPath = (keys: ReturnType<typeof motionKeyframes>) => {
	const paths = new Map<string, { time: number; value: number }[]>();
	for (const key of keys) {
		const list = paths.get(key.path) ?? [];
		list.push({ time: key.time, value: Number(key.value) });
		paths.set(key.path, list);
	}
	return paths;
};

describe("ready-made motions", () => {
	test("every motion starts and ends at rest on every channel it moves, inside its window", () => {
		for (const motion of MOTIONS) {
			const keys = motionKeyframes({ motion, start: 1, duration: 2 });
			expect(keys.length).toBeGreaterThan(3);
			for (const [path, list] of byPath(keys)) {
				const sorted = [...list].sort((a, b) => a.time - b.time);
				expect(sorted[0].time).toBeGreaterThanOrEqual(1);
				expect(sorted.at(-1)!.time).toBeLessThanOrEqual(3);
				expect({ path, value: sorted.at(-1)!.value }).toEqual({ path, value: 0 });
			}
		}
	});

	test("a wave raises the right arm up and out (negative Z), or the left arm (positive) with side left", () => {
		const right = byPath(motionKeyframes({ motion: "wave" })).get("part.ArmR.rotationZ")!;
		expect(Math.min(...right.map((key) => key.value))).toBeLessThanOrEqual(-150);
		const left = byPath(motionKeyframes({ motion: "wave", side: "left" })).get("part.ArmL.rotationZ")!;
		expect(Math.max(...left.map((key) => key.value))).toBeGreaterThanOrEqual(150);
	});

	test("a walk swings the legs against each other and bobs the whole figure; speed shortens the steps", () => {
		const walk = byPath(motionKeyframes({ motion: "walk", duration: 1.2 }));
		const right = walk.get("part.LegR.rotationX")!;
		const left = walk.get("part.LegL.rotationX")!;
		right.forEach((key, i) => expect(key.value).toBeCloseTo(-left[i].value, 6));
		expect(Math.max(...walk.get("part.Character.positionY")!.map((key) => key.value))).toBeGreaterThan(0);
		expect(motionKeyframes({ motion: "walk", duration: 1.2, speed: 2 }).length).toBeGreaterThan(motionKeyframes({ motion: "walk", duration: 1.2 }).length);
	});

	test("another rig's names, and options it refuses", () => {
		expect(motionKeyframes({ motion: "nod", parts: { head: "Kepala" } }).every((key) => key.path.startsWith("part.Kepala."))).toBe(true);
		expect(() => motionKeyframes({ motion: "dance" as never })).toThrow("motion must be one of");
		expect(() => motionKeyframes({ motion: "nod", duration: 0 })).toThrow("duration");
		expect(() => motionKeyframes({ motion: "nod", speed: 9 })).toThrow("speed");
		expect(() => motionKeyframes({ motion: "nod", parts: { tail: "Tail" } as never })).toThrow("unknown limb tail");
		expect(() => motionKeyframes({ motion: "nod", parts: { head: "a.b" } })).toThrow("must be a node name");
	});

	test("the motion op puts the keyframes on the matched clip", async () => {
		const { computeAgentDraft } = await import("./draft");
		const scenes: TScene[] = [{
			id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
		} as TScene];
		const added = computeAgentDraft({
			scenes, rootSceneId: "main", ops: [{ op: "add", track: { name: "Cast", type: "video" }, element: { agent_id: "me", name: "Me", asset: { path: "me.glb", type: "model", name: "Me" }, start: 0, duration: 4 } } as never],
			mediaFor: () => ({ id: "m-me", type: "model", width: 1, height: 1 }), canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		});
		const moved = computeAgentDraft({
			scenes: added.scenes, rootSceneId: "main", ops: [{ op: "motion", match: { agentId: "me" }, motion: "wave", start: 1, duration: 2 }],
			mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		});
		expect(moved.results[0]).toMatchObject({ ok: true, motion: "wave" });
		const clip = moved.scenes[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((e) => e.agentId === "me")!;
		expect(Object.keys(clip.animations ?? {})).toEqual(expect.arrayContaining(["part.ArmR.rotationZ", "part.Head.rotationZ"]));
		const bad = computeAgentDraft({
			scenes: added.scenes, rootSceneId: "main", ops: [{ op: "motion", match: { agentId: "me" }, motion: "spin" as never }],
			mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		});
		expect(String(bad.results[0].error)).toContain("motion must be one of");
	});
});
