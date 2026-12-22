import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { MOTIONS, motionKeyframes } from "./motions";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
// Loaded before the tests: the first load of the editor's code can take longer than a test may.
const { computeAgentDraft } = await import("./draft");
const { buildBundleScenes } = await import("./importer");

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

const seconds = (ticks: number) => ticks / 120000;
type Keyed = { keys: { time: number; value: number }[] };
const channel = (clip: TimelineElement, path: string) => ((clip.animations?.[path] as unknown as Keyed | undefined)?.keys ?? []).map((key) => ({ time: Math.round(seconds(key.time) * 1000) / 1000, value: key.value }));
const FPS = { numerator: 30, denominator: 1 };
const emptyProject = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const elementsOf = (scenes: TScene[]) => scenes.flatMap(({ tracks }) => [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) => track.elements as TimelineElement[]));
const named = (scenes: TScene[], agentId: string) => elementsOf(scenes).find((element) => element.agentId === agentId)!;
const model = { path: "me.glb", type: "model", name: "Me" };
const draft = async (scenes: TScene[], ops: unknown[], wordsOf?: (id: string) => { text: string; start: number; end: number }[] | undefined) => {
	return computeAgentDraft({
		scenes, rootSceneId: "main", ops: ops as never, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false, wordsOf,
		mediaFor: ((e: { asset?: { type: string } }) => e.asset?.type === "audio" ? { id: "m-voice", type: "audio", duration: 10 } : { id: "m-me", type: "model", width: 1, height: 1 }) as never,
	});
};
const cast = (more: object) => ({ op: "add", track: { name: "Cast", type: "video" }, element: { agent_id: "me", name: "Me", asset: model, start: 0, duration: 6, ...more } });

describe("motions on what a clip does already", () => {
	test("an added clip brings its motions, one after another, on top of its keyframes", async () => {
		const { scenes, results } = await draft(emptyProject(), [cast({ keyframes: [{ path: "part.Head.rotationX", time: 4, value: 0 }, { path: "part.Head.rotationX", time: 5.5, value: 12 }], motions: [{ motion: "nod", start: 1 }, { motion: "jump", start: 3 }] })]);
		expect(results[0]).toMatchObject({ ok: true });
		const head = channel(named(scenes, "me"), "part.Head.rotationX");
		expect(head.at(-1)).toEqual({ time: 5.5, value: 12 });
		expect(head.some(({ time, value }) => time < 2 && value === 16)).toBe(true);
		expect(channel(named(scenes, "me"), "part.Character.positionY")[0].time).toBe(3);
		for (const [motions, error] of [[[{ motion: "spin" }], "motion must be one of"], [[{ motion: "nod", from: 1 }], "unknown field from"], [[{ motion: "nod", start: 6 }], "after the clip's end"], [{ motion: "nod" }, "must be a list"]] as const) {
			expect(String((await draft(emptyProject(), [cast({ motions })])).results[0].error)).toContain(error);
		}
	});

	test("a character that holds something up keeps its arm while it walks, jumps and talks, and lowers the free one", async () => {
		const motions = [{ motion: "walk", duration: 1 }, { motion: "jump", start: 1 }, { motion: "talk", start: 2 }];
		const { scenes } = await draft(emptyProject(), [cast({ params: { "part.ArmR.rotationX": -80 }, motions })]);
		const me = named(scenes, "me");
		expect([...channel(me, "part.ArmR.rotationX"), ...channel(me, "part.ArmR.rotationZ")]).toEqual([]);
		expect(channel(me, "part.ArmL.rotationX").length).toBeGreaterThan(3);
	});

	test("a motion starts and ends on the pose that is there, and done again it replaces itself", async () => {
		const once = await draft(emptyProject(), [cast({ params: { "part.Head.rotationX": 10 }, motions: [{ motion: "nod", start: 1, duration: 2 }] })]);
		const head = channel(named(once.scenes, "me"), "part.Head.rotationX");
		expect([head[0], head.at(-1)]).toEqual([{ time: 1, value: 10 }, { time: 3, value: 10 }]);
		expect(Math.max(...head.map(({ value }) => value))).toBe(26);
		const again = await draft(once.scenes, [{ op: "motion", match: { agentId: "me" }, motion: "nod", start: 1, duration: 2, speed: 0.5 }]);
		const slower = channel(named(again.scenes, "me"), "part.Head.rotationX");
		expect(slower.length).toBeLessThan(head.length);
		expect(slower.map(({ time }) => time)).toEqual(channel(named((await draft(emptyProject(), [cast({ params: { "part.Head.rotationX": 10 }, motions: [{ motion: "nod", start: 1, duration: 2, speed: 0.5 }] })])).scenes, "me"), "part.Head.rotationX").map(({ time }) => time));
	});

	test("idle breathes to the end of the clip, keeps every key that is there and the pose under it", async () => {
		const wave = await draft(emptyProject(), [cast({ params: { "part.ArmL.rotationZ": 70 }, motions: [{ motion: "wave", start: 2, duration: 2 }] })]);
		const before = channel(named(wave.scenes, "me"), "part.ArmR.rotationZ");
		const idle = { op: "motion", match: { agentId: "me" }, motion: "idle" };
		const breathing = await draft(wave.scenes, [idle]);
		const arm = channel(named(breathing.scenes, "me"), "part.ArmR.rotationZ");
		expect(arm).toEqual(expect.arrayContaining(before));
		expect(arm.filter(({ time }) => time > 2 && time < 4)).toEqual(before.filter(({ time }) => time > 2 && time < 4));
		expect(arm.some(({ time, value }) => time < 1.6 && value === -5)).toBe(true);
		const held = channel(named(breathing.scenes, "me"), "part.ArmL.rotationZ");
		expect([Math.min(...held.map(({ value }) => value)), Math.max(...held.map(({ value }) => value)), held.at(-1)!.time]).toEqual([70, 75, 6]);
		// Twice is once.
		expect(channel(named((await draft(breathing.scenes, [idle])).scenes, "me"), "part.ArmR.rotationZ")).toEqual(arm);
	});

	test("two characters do not breathe in step", async () => {
		const { scenes } = await draft(emptyProject(), ["ann", "ben"].map((agent_id, index) => ({ ...cast({ agent_id, motions: [{ motion: "idle" }] }), track: { name: `Cast ${index}`, type: "video" } })));
		expect(channel(named(scenes, "ann"), "part.ArmR.rotationZ")[1].time).not.toBe(channel(named(scenes, "ben"), "part.ArmR.rotationZ")[1].time);
	});

	test("walk to a place moves the clip there, turned the short way to where it goes", async () => {
		const place = { "transform.positionX": 400, "transform.positionZ": 100, rotationY: 170 };
		const walk = async (motion: object) => named((await draft(emptyProject(), [cast({ params: place, motions: [{ motion: "walk", start: 1, duration: 2, ...motion }] })])).scenes, "me");
		const left = await walk({ to: { x: -200 } });
		expect(channel(left, "transform.positionX")).toEqual([{ time: 1, value: 400 }, { time: 3, value: -200 }]);
		expect(channel(left, "transform.positionZ")).toEqual([]);
		// To the left of the picture is -90; from 170 that is 100 further on.
		expect(channel(left, "rotationY").map(({ value }) => value)).toEqual([170, 270, 270]);
		expect(channel(await walk({ to: { x: -200, z: 700 }, face: false }), "rotationY")).toEqual([]);
		expect(() => motionKeyframes({ motion: "nod", to: { x: 1 } })).toThrow("only walk goes");
		expect(() => motionKeyframes({ motion: "walk", to: {} })).toThrow("x, z or both");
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

	const said = [{ text: "one", start: 2, end: 2.4 }, { text: "two", start: 2.5, end: 2.9 }, { text: "early", start: 0.1, end: 0.4 }];

	test("a character in a 3D scene speaks a voice beside the scene, through the scene's place and trim", async () => {
		const { scenes, results } = await draft(emptyProject(), [
			{ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "vo", name: "VO", asset: { path: "vo.wav", type: "audio", name: "VO" }, start: 10, duration: 5 } },
			// The scene is on from 10 s and starts 1 s in: the voice's 2.0 s is 12 s, 3 s into the scene, 2.5 s into the character.
			{ op: "compound", agent_id: "set", name: "Set", start: 10, duration: 6, trimStart: 1, space: "3d", elements: [{ agent_id: "me", name: "Me", asset: model, start: 0.5, duration: 6.5, track: { name: "Cast", type: "video" }, motions: [{ motion: "talk", voice: "vo" }] }] },
		], (id) => id === "m-voice" ? said : undefined);
		expect(results.map(({ error }) => error)).toEqual([undefined, undefined]);
		const nods = channel(named(scenes, "me"), "part.Head.rotationX").filter(({ value }) => value > 3).map(({ time }) => time);
		expect(nods).toEqual([0.6, 2.5, 3]);
	});

	test("a bundle's characters bring their motions and speak the words of its voice", async () => {
		const bundle = {
			name: "b", width: 1920, height: 1080, overlay: [],
			audio: [{ agent_id: "vo", name: "VO", asset: "voice", start: 1, duration: 5 }],
			main: [{ agent_id: "set", name: "Set", start: 0, duration: 6, compound: { space: "3d", elements: [{ agent_id: "me", name: "Me", asset: "me", start: 0, duration: 6, track: { name: "Cast", type: "video" }, motions: [{ motion: "talk", voice: "vo" }, { motion: "idle" }] }] } }],
		};
		const media = new Map([["voice", { id: "m-voice", type: "audio", duration: 10, words: said }], ["me", { id: "m-me", type: "model", width: 1, height: 1 }]]);
		const { scenes } = buildBundleScenes({ bundle: bundle as never, media: media as never, sceneId: "root" });
		const me = named(scenes, "me");
		expect(channel(me, "part.Head.rotationX").filter(({ value }) => value > 3).map(({ time }) => time)).toEqual([1.1, 3, 3.5]);
		expect(channel(me, "part.ArmL.rotationZ").length).toBeGreaterThan(3);
	});
});
