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

describe("talking on a voice", () => {
	const words = [{ start: 1, end: 1.3 }, { start: 1.35, end: 1.8 }, { start: 1.85, end: 2.1 }, { start: 3, end: 3.4 }];

	test("a nod on every word, still in the pause, a hand opening each phrase, inside the words' window", () => {
		const keys = motionKeyframes({ motion: "talk", words });
		const head = byPath(keys).get("part.Head.rotationX")!;
		for (const word of words) expect(head.some((key) => Math.abs(key.time - word.start) < 1e-6 && key.value > 3)).toBe(true);
		// The 0.9 s pause after 2.1 s: back to rest shortly after the phrase ends.
		expect(head.some((key) => Math.abs(key.time - 2.22) < 1e-6 && key.value === 0)).toBe(true);
		const hand = byPath(keys).get("part.ArmR.rotationX")!;
		expect(hand.filter((key) => key.value < 0).map((key) => key.time)).toEqual([1.05, 3.05]);
		const times = keys.map((key) => key.time);
		expect(Math.min(...times)).toBeCloseTo(0.9, 6);
		expect(Math.max(...times)).toBeCloseTo(3.6, 6);
		expect(() => motionKeyframes({ motion: "wave", words })).toThrow("only talk follows a voice");
		expect(() => motionKeyframes({ motion: "talk", words: [] })).toThrow("no words");
	});

	test("the draft reads the voice clip's words and places them through its position and trim onto the character's clip", async () => {
		const { computeAgentDraft } = await import("./draft");
		const base: TScene[] = [{
			id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
		} as TScene];
		const fps = { numerator: 30, denominator: 1 };
		const media = (e: { agent_id?: string }) => e.agent_id === "me" ? { id: "m-me", type: "model" as const, width: 1, height: 1 } : { id: "m-voice", type: "audio" as const, duration: 10 };
		const added = computeAgentDraft({
			scenes: base, rootSceneId: "main", fps, canvas: { width: 1080, height: 1920 }, ripple: false, mediaFor: media as never,
			ops: [
				{ op: "add", track: { name: "Cast", type: "video" }, element: { agent_id: "me", name: "Me", asset: { path: "me.glb", type: "model", name: "Me" }, start: 2, duration: 6 } },
				// The voice starts at 3 s on the timeline, trimmed by 1 s: source 2.0 s is timeline 4.0 s, 2 s into the character's clip.
				{ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "vo", name: "VO", asset: { path: "vo.wav", type: "audio", name: "VO" }, start: 3, duration: 4, trimStart: 1 } },
			] as never,
		});
		expect(added.results.every((result) => result.ok)).toBe(true);
		const wordsOf = (id: string) => id === "m-voice" ? [{ text: "halo", start: 2, end: 2.4 }, { text: "semua", start: 2.45, end: 2.9 }, { text: "cut", start: 0.2, end: 0.5 }] : undefined;
		const talked = computeAgentDraft({
			scenes: added.scenes, rootSceneId: "main", fps, canvas: { width: 1080, height: 1920 }, ripple: false, mediaFor: () => undefined, wordsOf,
			ops: [{ op: "motion", match: { agentId: "me" }, motion: "talk", voice: { agentId: "vo" } }],
		});
		expect(talked.results[0]).toMatchObject({ ok: true, motion: "talk" });
		const clip = talked.scenes[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((e) => e.agentId === "me")!;
		const head = clip.animations?.["part.Head.rotationX"] as unknown as { keys: { time: number }[] };
		const keySeconds = head.keys.map((key) => Math.round((key.time / 120000) * 100) / 100);
		// Words at 2.0 s and 2.45 s into the clip; the trimmed-away word (source 0.2 s) is left out.
		expect(keySeconds).toEqual(expect.arrayContaining([2, 2.45]));
		expect(Math.min(...keySeconds)).toBeCloseTo(1.9, 2);
		const silent = computeAgentDraft({
			scenes: added.scenes, rootSceneId: "main", fps, canvas: { width: 1080, height: 1920 }, ripple: false, mediaFor: () => undefined,
			ops: [{ op: "motion", match: { agentId: "me" }, motion: "talk", voice: { agentId: "vo" } }],
		});
		expect(String(silent.results[0].error)).toContain("has no words");
	});
});

