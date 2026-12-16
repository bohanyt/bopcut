import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import { createTranslator } from "@/i18n/translate";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { buildSceneSnapshot } = await import("./snapshot");
const { changedClips } = await import("./applied-draft");
const { maskChangeText, maskSettingName } = await import("./components/mask-change-text");
const { maskAt } = await import("@/masks/at-time");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const scenes = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (list: TScene[], ...ops: unknown[]) =>
	computeAgentDraft({ scenes: list, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const shape = (list: TScene[]) => list[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((element) => element.agentId === "S") as unknown as VideoElement;
const wipe = [{ path: "masks.rectangle.params.centerX", time: 0, value: -1 }, { path: "masks.rectangle.params.centerX", time: 1, value: 0 }];
const add = (extra: object = {}) => ({
	op: "add", track: { name: "Shapes", type: "graphic" },
	element: { agent_id: "S", name: "Shape", graphic: { definitionId: "rectangle" }, start: 0, duration: 2, masks: [{ type: "rectangle", params: { width: 1, height: 1 } }], ...extra },
});
const set = (extra: object) => ({ op: "set", match: { agentId: "S" }, ...extra });
const centerAt = (element: VideoElement, seconds: number) => (maskAt(element.masks![0], element.animations, T(seconds)).params as { centerX: number }).centerX;

describe("keyframes on a mask in a draft", () => {
	test("a new clip's mask is named by its shape, and is keyed under its own id", () => {
		const { scenes: after, results } = run(scenes(), add({ keyframes: wipe }));
		expect(results[0]).toMatchObject({ ok: true });
		const element = shape(after);
		expect(Object.keys(element.animations!)).toEqual([`masks.${element.masks![0].id}.params.centerX`]);
		expect([0, 0.5, 1].map((seconds) => centerAt(element, seconds))).toEqual([-1, -0.5, 0]);
	});

	test("set animates a mask the clip has, by shape or by the id a snapshot lists, with easing", () => {
		const before = run(scenes(), add()).scenes;
		const id = buildSceneSnapshot({ scenes: before, rootSceneId: "main", mediaName: new Map() }).tracks.flatMap((track) => track.elements).find((element) => element.agentId === "S")!.masks![0].id;
		const byId = run(before, set({ keyframes: [{ path: `masks.${id}.params.feather`, time: 0, value: 0, easing: "ease-in" }, { path: `masks.${id}.params.feather`, time: 1, value: 100 }] }));
		expect(byId.results[0]).toMatchObject({ ok: true });
		const feather = maskAt(shape(byId.scenes).masks![0], shape(byId.scenes).animations, T(0.5)).params.feather;
		expect(feather).toBeGreaterThan(5);
		expect(feather).toBeLessThan(45);
	});

	test("a title and a compound clip take one too, also in the ops that make them", () => {
		const masks = [{ type: "rectangle", params: { width: 1.2, height: 1.2 } }];
		const title = { agent_id: "T", name: "Title", text: "Halo", start: 0, duration: 2 };
		const { scenes: after, results } = run(scenes(),
			{ op: "add", track: { name: "Titles", type: "text" }, element: { ...title, masks, keyframes: [{ ...wipe[0], value: -1.2 }, wipe[1]] } },
			{ op: "compound", agent_id: "C", name: "Group", start: 3, elements: [{ ...title, agent_id: "inner", track: { name: "Titles", type: "text" } }], masks: [{ type: "ellipse" }], keyframes: [{ path: "masks.ellipse.params.feather", time: 0, value: 0 }, { path: "masks.ellipse.params.feather", time: 1, value: 80 }] },
			{ op: "set", match: { agentId: "inner" }, masks });
		expect(results.map(({ ok, error }) => [ok, error])).toEqual([[true, undefined], [true, undefined], [true, undefined]]);
		const all = after.flatMap(({ tracks }) => tracks.overlay.flatMap((track) => track.elements as TimelineElement[]));
		const named = (agentId: string) => all.find((element) => element.agentId === agentId) as unknown as VideoElement;
		expect([0, 1].map((seconds) => centerAt(named("T"), seconds))).toEqual([-1.2, 0]);
		expect(named("inner").masks).toHaveLength(1);
		const group = named("C");
		expect(maskAt(group.masks![0], group.animations, T(0.5)).params.feather).toBe(40);
		// A round hole, not an oval one: as large as the group is drawn, which is as large as the canvas.
		const { width, height } = group.masks![0].params as { width: number; height: number };
		expect(width * 1920).toBeCloseTo(height * 1080, 6);
		const listed = buildSceneSnapshot({ scenes: after, rootSceneId: "main", mediaName: new Map() }).tracks.flatMap((track) => track.elements);
		expect(["T", "C"].map((agentId) => listed.find((element) => element.agentId === agentId)?.masks?.[0].type)).toEqual(["rectangle", "ellipse"]);
	});

	test.each([
		["masks.ellipse.params.centerX", "the clip has no mask ellipse; its masks: rectangle "],
		["masks.rectangle.params.inverted", "rectangle keeps one inverted for the whole clip; keyframes work on centerX, centerY, width, height, rotation, feather, strokeWidth, strokeColor"],
		// Every box stores one, and none is drawn with it.
		["masks.rectangle.params.scale", "rectangle keeps one scale for the whole clip"],
		["masks.rectangle.params.radius", "rectangle has no param radius"],
	])("%s fails with the reason", (path, reason) => {
		const { results } = run(run(scenes(), add()).scenes, set({ keyframes: [{ path, time: 0, value: 1 }] }));
		expect(results[0]).toMatchObject({ ok: false });
		expect(String(results[0].error)).toContain(reason);
	});

	test("a mask kept by its id keeps its keyframes and other settings; a new one starts without", () => {
		const before = run(scenes(), add({ keyframes: wipe })).scenes;
		const [mask] = shape(before).masks!;
		const kept = shape(run(before, set({ masks: [{ id: mask.id, params: { feather: 30 } }] })).scenes);
		expect(kept.masks).toEqual([{ ...mask, params: { ...mask.params, feather: 30 } } as never]);
		expect(centerAt(kept, 0.5)).toBe(-0.5);
		const other = shape(run(before, set({ masks: [{ type: "ellipse" }] })).scenes);
		expect(other.masks![0].type).toBe("ellipse");
		expect(Object.keys(other.animations ?? {})).toEqual([]);
		expect(String(run(before, set({ masks: [{ id: "gone" }] })).results[0].error)).toContain(`the clip has no mask gone; its masks: rectangle ${mask.id}`);
		expect(String(run(before, set({ masks: [{ id: mask.id, type: "star" }] })).results[0].error)).toContain("is a rectangle, not a star");
	});

	test("what changed names the mask and the setting as the Masks tab does", () => {
		const t = createTranslator("en");
		const lines = (before: TScene[], after: TScene[]) => changedClips({ before, after, mediaName: new Map() }).flatMap((clip) => clip.rows.map((row) => maskChangeText(row, t) ?? row.field));
		const before = run(scenes(), add()).scenes;
		const { id } = shape(before).masks![0];
		expect(lines(before, run(before, set({ masks: [{ id, params: { width: 0.4, inverted: true } }] })).scenes)).toEqual(["Rectangle mask · Inverted: Off → On", "Rectangle mask · Width: 100 → 40"]);
		expect(lines(before, run(before, set({ masks: [] })).scenes)).toEqual(["Rectangle mask: Deleted"]);
		expect(lines(before, run(before, set({ keyframes: wipe })).scenes)).toEqual(["keyframes.masks.rectangle.params.centerX"]);
		expect(maskSettingName("masks.rectangle.params.centerX", t)).toBe("Rectangle mask · Position X");
		expect(maskSettingName("opacity", t)).toBeNull();
	});
});
