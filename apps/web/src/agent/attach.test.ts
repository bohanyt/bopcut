import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { buildBundleScenes } = await import("./importer");
const { buildSceneSnapshot, buildEditItems } = await import("./snapshot");
const { diffEdits } = await import("./edit-log");
const { changedClips } = await import("./applied-draft");
const { fieldsMapOf } = await import("./stale");
const { poseAt } = await import("@/attach/follow");
const { buildScene } = await import("@/services/renderer/scene-builder");
const { GraphicNode } = await import("@/services/renderer/nodes/graphic-node");
const { placeInstances } = await import("./review-checks");
const { visibleRangeElements } = await import("./range-view-project");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const canvas = { width: 1920, height: 1080 };
const empty = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], ...ops: unknown[]) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false });
const ok = (scenes: TScene[], ...ops: unknown[]) => {
	const { scenes: after, results } = run(scenes, ...ops);
	expect(results.map(({ error }) => error)).toEqual(ops.map(() => undefined));
	return after;
};
const refused = (scenes: TScene[], op: object) => {
	const { scenes: after, results: [{ error }] } = run(scenes, op);
	expect(all(after).map(({ attachedTo }) => attachedTo)).toEqual(all(scenes).map(({ attachedTo }) => attachedTo));
	return String(error);
};
const clipsOf = ({ tracks }: TScene): TimelineElement[] => [...tracks.overlay, tracks.main].flatMap((track) => track.elements as TimelineElement[]);
const all = (scenes: TScene[]) => scenes.flatMap(clipsOf);
const named = (scenes: TScene[], agentId: string) => all(scenes).find((element) => element.agentId === agentId)!;
const at = (scenes: TScene[], agentId: string, seconds: number) => {
	const scene = scenes.find((one) => clipsOf(one).some((element) => element.agentId === agentId))!;
	return poseAt(named(scenes, agentId), scene.tracks, T(seconds), scene.space === "3d");
};
const set = (agentId: string, extra: object) => ({ op: "set", match: { agentId }, ...extra });

const COUNT = 5;
const turning = [{ path: "transform.rotate", time: 0, value: 0 }, { path: "transform.rotate", time: 4, value: 90 }, { path: "transform.scaleX", time: 0, value: 1 }, { path: "transform.scaleX", time: 4, value: 2 }, { path: "transform.scaleY", time: 0, value: 1 }, { path: "transform.scaleY", time: 4, value: 2 }];
const controller = (keyframes: object[] = []) => ({ op: "add", track: { name: "Controller", type: "graphic" }, element: { agent_id: "ctrl", name: "Controller", graphic: { definitionId: "controller" }, start: 0, duration: 4, keyframes } });
const box = (i: number, extra: object = {}) => ({ op: "add", track: { name: `Shapes ${i}`, type: "graphic" }, element: { agent_id: `box${i}`, name: `Box ${i}`, graphic: { definitionId: "rectangle" }, start: 0, duration: 4, params: { "transform.positionX": 100 * i }, ...extra } });

describe("attachTo in a draft", () => {
	test("five clips turn and grow around one controller with its keyframes alone, and the controller shows nothing", () => {
		// They come before the controller they name.
		const after = ok(empty(), ...Array.from({ length: COUNT }, (_, i) => box(i + 1)), controller(turning), ...Array.from({ length: COUNT }, (_, i) => set(`box${i + 1}`, { attachTo: "ctrl" })));
		for (let i = 1; i <= COUNT; i++) {
			expect(named(after, `box${i}`)).toMatchObject({ attachedTo: { to: [named(after, "ctrl").id] }, params: { "transform.positionX": 100 * i } });
			expect(Object.values(named(after, `box${i}`).animations ?? {}).filter(Boolean)).toEqual([]);
			expect(at(after, `box${i}`, 0)).toMatchObject({ x: 100 * i, y: 0, rotate: 0, scaleX: 1 });
			const end = at(after, `box${i}`, 4);
			expect([end.x, end.y, end.rotate, end.scaleX].map((value) => Math.round(value * 1000) / 1000 + 0)).toEqual([0, 200 * i, 90, 2]);
		}
		const root = buildScene({ canvasSize: canvas, tracks: after[0].tracks, mediaAssets: [], duration: T(4), background: { type: "color", color: "#000000" } });
		expect(root.children.filter((node) => node instanceof GraphicNode)).toHaveLength(COUNT);
	});

	test("one op can make the followed clip after its followers, in a compound clip and in a bundle too", () => {
		const { element: ctrl } = controller(turning), { element: follower } = box(2, { attachTo: "ctrl" });
		const compound = ok(empty(), { op: "compound", agent_id: "C", name: "Group", start: 1, duration: 4, elements: [{ ...follower, track: { name: "Shapes", type: "graphic" } }, { ...ctrl, track: { name: "Controller", type: "graphic" } }] });
		expect(at(compound, "box2", 4)).toMatchObject({ rotate: 90, scaleX: 2 });
		const bundle = buildBundleScenes({ bundle: { width: 1920, height: 1080, main: [], audio: [], overlay: [{ name: "Shapes", type: "graphic", elements: [follower] }, { name: "Controller", type: "graphic", elements: [ctrl] }] } as never, media: new Map(), sceneId: "main" });
		expect(at([{ ...empty()[0], tracks: bundle.tracks }, ...bundle.scenes], "box2", 4)).toMatchObject({ rotate: 90, scaleX: 2 });
	});

	test("a chain goes link by link, whatever the order: each stays where it is as it is attached", () => {
		const after = ok(empty(), { op: "compound", agent_id: "C", name: "Group", start: 0, duration: 4, elements: [
			{ ...box(1, { attachTo: { agentId: "box2", at: 4 } }).element, track: { name: "A", type: "graphic" } },
			{ ...box(2, { attachTo: { agentId: "ctrl", at: 2 } }).element, track: { name: "B", type: "graphic" } },
			{ ...controller(turning).element, track: { name: "C", type: "graphic" } },
		] });
		expect(at(after, "box2", 2)).toMatchObject({ x: 200, y: 0, rotate: 0, scaleX: 1 });
		expect(at(after, "box1", 4)).toMatchObject({ x: 100, y: 0, rotate: 0, scaleX: 1 });
		expect(at(after, "box1", 0).rotate).toBeCloseTo(-90, 6);
	});

	test("null lets a clip go where it is at that moment; its settings and keyframes in the same op come first", () => {
		const held = ok(empty(), controller(turning), box(1, { attachTo: "ctrl" }));
		const there = at(held, "box1", 2);
		const free = ok(held, set("box1", { attachTo: { agentId: null, at: 2 } }));
		expect(named(free, "box1").attachedTo).toBeUndefined();
		for (const seconds of [0, 2, 4]) {
			const now = at(free, "box1", seconds);
			for (const key of ["x", "y", "rotate", "scaleX"] as const) expect(now[key]).toBeCloseTo(there[key], 3);
		}
		const moved = ok(held, controller().op === "add" ? set("box1", { params: { "transform.positionX": 300 }, attachTo: "ctrl" }) : {});
		expect(at(moved, "box1", 0)).toMatchObject({ x: 300, rotate: 0 });
	});

	test("replace keeps what the clip is attached to, and what is attached to it", () => {
		const held = ok(empty(), controller(turning), box(1, { attachTo: "ctrl" }));
		const replaced = ok(held, { op: "replace", match: { agentId: "box1" }, element: { agent_id: "box1", name: "New box", graphic: { definitionId: "ellipse" }, start: 0, duration: 4, params: { "transform.positionX": 50 } } });
		expect(at(replaced, "box1", 4)).toMatchObject({ rotate: 90, scaleX: 2 });
		const other = ok(held, { op: "replace", match: { agentId: "ctrl" }, element: { ...controller().element, keyframes: [{ path: "transform.positionX", time: 0, value: 0 }, { path: "transform.positionX", time: 4, value: 80 }] } });
		expect(named(other, "box1").attachedTo?.to).toEqual([named(other, "ctrl").id]);
		expect(at(other, "box1", 4)).toMatchObject({ x: 180, rotate: 0 });
	});

	test("what cannot be is refused with the reason, and changes nothing", () => {
		const held = ok(empty(), controller([{ path: "transform.scaleX", time: 0, value: 0 }, { path: "transform.scaleX", time: 1, value: 1 }]), box(1), box(2, { attachTo: "box1" }),
			{ op: "add", track: { name: "Looks", type: "effect" }, element: { agent_id: "look", name: "Look", effect: "blur", start: 0, duration: 4 } });
		expect(refused(held, set("box1", { attachTo: "box2" }))).toContain("would follow itself");
		expect(refused(held, set("box1", { attachTo: "box1" }))).toContain("would follow itself");
		expect(refused(held, set("box1", { attachTo: "nope" }))).toBe("attachTo: no clip nope on this timeline (box1)");
		expect(refused(held, set("box1", { attachTo: "ctrl" }))).toContain("shrunk to nothing then; give a moment");
		expect(refused(held, set("box1", { attachTo: "look" }))).toContain("only clips with a place");
		expect(refused(held, set("look", { attachTo: "box1" }))).toContain("only clips with a place");
		expect(refused(held, set("box1", { attachTo: 3 }))).toContain("attachTo names a clip by its agent_id or id");
		expect(refused(held, set("box1", { attachTo: { agentId: "ctrl", time: 2 } }))).toContain("attachTo names a clip by its agent_id or id");
		expect(refused(held, set("box1", { attachTo: { agentId: "ctrl", at: -1 } }))).toContain("at must be seconds");
		expect(at(ok(held, set("box1", { attachTo: { agentId: "ctrl", at: 2 } })), "box1", 2)).toMatchObject({ x: 100, scaleX: 1 });
	});

	test("the snapshot and the list of a person's edits say what a clip is attached to", () => {
		const before = ok(empty(), controller(turning), box(1));
		const after = ok(before, set("box1", { attachTo: "ctrl" }));
		const id = named(after, "ctrl").id;
		const listed = (scenes: TScene[]) => buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() }).tracks.flatMap((track) => track.elements).find((element) => element.agentId === "box1");
		expect(listed(after)).toMatchObject({ attachedTo: { to: [id], rest: { x: 0, rotate: 0, scaleX: 1 } } });
		expect(listed(before)).not.toHaveProperty("attachedTo");
		const items = (scenes: TScene[]) => buildEditItems({ scenes, rootSceneId: "main", mediaName: new Map() });
		const log = (from: TScene[], to: TScene[]) => diffEdits({ projectId: "p", items: items(from) }, { projectId: "p", items: items(to) });
		expect(log(before, after).map(({ field, to }) => [field, to])).toEqual([["attachedTo", [id]]]);
		expect(log(after, after)).toEqual([]);
		// The card says it by name.
		const [{ rows }] = changedClips({ before, after, mediaName: new Map() });
		expect(rows).toEqual([{ field: "attachedTo", from: null, to: "Controller" }]);
	});

	test("a clip a person has attached or let go since the snapshot is not attached over it", () => {
		const before = ok(empty(), controller(turning), box(1), box(2));
		const now = ok(before, set("box1", { attachTo: "box2" }));
		const draft = (ops: object[], more: object = {}) => computeAgentDraft({ scenes: now, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, base: fieldsMapOf(before), ...more } as never);
		const [stale] = draft([set("box1", { attachTo: "ctrl" })]).results;
		expect(stale.ok).toBe(false);
		expect(JSON.stringify(stale)).toContain("attachTo");
		const kept = draft([set("box1", { attachTo: "ctrl", name: "Mine" })], { onConflict: "keep" });
		expect(named(kept.scenes, "box1").attachedTo?.to).toEqual([named(now, "box2").id]);
		const taken = draft([set("box1", { attachTo: "ctrl" })], { base: fieldsMapOf(now) });
		expect(named(taken.scenes, "box1").attachedTo?.to).toEqual([named(now, "ctrl").id]);
	});

	test("the checks on text read it where it is shown", () => {
		const [scene] = ok(empty(), controller(turning), box(1, { attachTo: "ctrl" }));
		const place = placeInstances(canvas, new Map());
		const boxes = [...visibleRangeElements(scene, [scene], { from: 0, to: 4, rows: 1 })].filter(({ element }) => element.agentId === "box1");
		const [first, last] = [0, 3.999].map((seconds) => place(boxes[0], seconds)!);
		expect(first.rotated).toBe(false);
		expect(last.rotated).toBe(true);
		expect(last.bounds.w / first.bounds.w).toBeCloseTo(2, 1);
		expect(last.bounds.y + last.bounds.h / 2).toBeCloseTo(740, 0);
	});

	test("a replacement kept out by what the person set does not attach the clip that stays", () => {
		const before = ok(empty(), controller(), box(1)).map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map((element) => (element.agentId === "box1" ? { ...element, humanFields: ["params.transform.positionX"] } : element)) })) as never } }));
		const { scenes: after, results: [{ error }] } = run(before, { op: "replace", onConflict: "keep", match: { agentId: "box1" }, element: { agent_id: "box1", name: "Text", text: "hi", params: { "transform.positionX": 5 }, attachTo: "ctrl" } });
		expect(String(error)).toContain("cannot preserve the protected fields");
		expect(named(after, "box1").attachedTo).toBeUndefined();
	});
});
