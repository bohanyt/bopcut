import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as mediaProcessing from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { EffectElement, SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { applyDraft } = await import("./bridge");
const { changedClips } = await import("./applied-draft");
const { effectChangeText } = await import("./components/effect-change-text");
const { storageService } = await import("@/services/storage/service");
const { createTranslator } = await import("@/i18n/translate");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const CUBE = `LUT_3D_SIZE 2\n${"0.5 0.5 0.5\n".repeat(8)}`;
const lut = (id: string) => ({ id, name: `${id}.cube`, type: "lut", file: new File([CUBE], `${id}.cube`) }) as MediaAsset;
const footage = { id: "m-1", name: "talk.mp4", type: "video", file: new File(["x"], "talk.mp4", { type: "video/mp4" }), width: 1920, height: 1080, duration: 10 } as MediaAsset;

let restore = () => {};
beforeEach(() => {
	const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) =>
		file.name.endsWith(".cube") ? { name: file.name, type: "lut", file } : { name: file.name, type: "image", file, width: 400, height: 200 });
	const saved = spyOn(storageService, "saveMediaAsset").mockImplementation(async () => undefined as never);
	const promoted = spyOn(storageService, "promoteMediaAssets").mockImplementation(async () => undefined as never);
	const removed = spyOn(storageService, "deleteMediaAsset").mockImplementation(async ({ id }) => void deleted.push(id));
	restore = () => { for (const spy of [process, saved, promoted, removed]) spy.mockRestore(); };
});
const deleted: string[] = [];
afterEach(() => {
	restore();
	deleted.length = 0;
	EditorCore.reset();
});

function setup(clip: Record<string, unknown> = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: {
			main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [
				{ id: "talk", agentId: "talk", type: "video", name: "Talk", mediaId: "m-1", startTime: T(0), duration: T(4), trimStart: T(0), trimEnd: T(6), sourceDuration: T(10), params: { volume: 0 }, ...clip },
			] },
			overlay: [], audio: [],
		} as unknown as SceneTracks,
	} as TScene];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
	} as unknown as TProject });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [footage, lut("look")] });
	return editor;
}
async function apply(ops: unknown[]) {
	const posted: { results: { ok: boolean; error?: string }[]; error?: string }[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url).startsWith("/api/agent/file")) return new Response(new Blob([CUBE]));
		if (String(url) === "/api/agent/applied") posted.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as unknown as typeof fetch;
	try {
		await applyDraft({ schema: "opencut-agent-draft-1", rev: `r${Math.random()}`, ops } as Parameters<typeof applyDraft>[0]);
	} finally {
		globalThis.fetch = realFetch;
	}
	return posted.at(-1);
}
const problem = async (op: unknown) => (await apply([op]))?.results[0].error;
const talk = () => EditorCore.getInstance().scenes.getScenes()[0].tracks.main.elements[0] as VideoElement;
const added = (agentId: string) => EditorCore.getInstance().scenes.getScenes()[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements).find((element) => element.agentId === agentId) as EffectElement;
const set = (fields: Record<string, unknown>, agentId = "talk") => ({ op: "set", match: { agentId }, ...fields });
const file = (path = "luts/film.cube") => ({ path, type: "lut", name: "Film" });

describe("a LUT in a draft", () => {
	test("a .cube file goes on one clip at 60%, its file comes into the project, and one Undo takes it off", async () => {
		const editor = setup();
		const result = await apply([set({ effects: [{ type: "lut", asset: file(), params: { strength: 60 } }] })]);
		expect(result?.results).toMatchObject([{ ok: true }]);
		const [effect] = talk().effects ?? [];
		const asset = editor.media.findAsset(String(effect.params.mediaId));
		expect(asset).toMatchObject({ type: "lut", name: "Film" });
		expect(effect).toMatchObject({ type: "lut", enabled: true, params: { strength: 60 } });
		expect(effect).not.toHaveProperty("asset");
		expect(deleted).toEqual([]);
		editor.command.undo();
		expect(talk().effects ?? []).toEqual([]);
	});

	test("the same file for two clips of one draft is imported once", async () => {
		const editor = setup();
		const layer = { op: "add", track: { name: "Look", type: "effect" }, element: { agent_id: "layer", name: "Look", effect: "lut", asset: file(), effectParams: { strength: 40 }, start: 0, duration: 4 } };
		expect((await apply([set({ effects: [{ type: "lut", asset: file() }] }), layer]))?.results).toMatchObject([{ ok: true }, { ok: true }]);
		expect(editor.media.getAssets().filter(({ type }) => type === "lut")).toHaveLength(2);
		expect(added("layer")).toMatchObject({ type: "effect", effectType: "lut", params: { mediaId: talk().effects?.[0].params.mediaId, strength: 40 } });
	});

	test("a LUT the project has is chosen by its id, on a clip and on an adjustment layer, and taken off again", async () => {
		setup();
		const layer = { op: "add", track: { name: "Look", type: "effect" }, element: { agent_id: "layer", name: "Look", effect: "lut", effectParams: { mediaId: "look" }, start: 0, duration: 4 } };
		expect((await apply([set({ effects: [{ type: "lut", params: { mediaId: "look" } }] }), layer]))?.results).toMatchObject([{ ok: true }, { ok: true }]);
		expect(talk().effects?.[0].params).toEqual({ mediaId: "look", strength: 100 });
		expect(added("layer").params).toMatchObject({ mediaId: "look", strength: 100 });
		expect((await apply([set({ params: { mediaId: "" } }, "layer")]))?.results).toMatchObject([{ ok: true }]);
		expect(added("layer").params.mediaId).toBe("");
	});

	test("what is no LUT is refused with what to give instead, and nothing is left behind", async () => {
		const editor = setup();
		expect(await problem(set({ effects: [{ type: "lut", params: { mediaId: "m-1" } }] }))).toContain("mediaId m-1 is video media, not a LUT; give a .cube file as asset");
		expect(await problem(set({ effects: [{ type: "lut", params: { mediaId: "gone" } }] }))).toContain("mediaId gone is not in the project");
		expect(await problem(set({ effects: [{ type: "lut", asset: { path: "a.png", type: "image", name: "A" } }] }))).toContain("the asset is image media, not a LUT");
		expect(await problem(set({ effects: [{ type: "blur", asset: file() }] }))).toContain("only the lut effect takes an asset");
		expect(await problem(set({ effects: [{ type: "lut", params: { mediaId: 5 } }] }))).toContain("mediaId must be the id of a LUT of the project");
		expect(await problem({ op: "add", track: { name: "Over" }, element: { agent_id: "clip", name: "Clip", asset: file(), start: 0, duration: 1 } })).toContain("a LUT is no clip");
		expect(await problem({ op: "add", track: { name: "Fx", type: "effect" }, element: { agent_id: "fx", name: "Fx", effect: "blur", asset: file(), start: 0, duration: 1 } })).toContain("only the lut effect takes a LUT file, not blur");
		expect(talk().effects ?? []).toEqual([]);
		expect(editor.media.getAssets()).toHaveLength(2);
		expect(deleted).toHaveLength(3);
	});
});

describe("curves in a draft", () => {
	const s = [[0, 0], [0.25, 0.15], [0.75, 0.87], [1, 1]];

	test("points from dark to bright, on a clip and on an adjustment layer", async () => {
		setup();
		const layer = { op: "add", track: { name: "Look", type: "effect" }, element: { agent_id: "layer", name: "Look", effect: "curves", effectParams: { blue: [[0, 0.1], [1, 1]] }, start: 0, duration: 4 } };
		expect((await apply([set({ effects: [{ type: "curves", params: { master: s } }] }), layer]))?.results).toMatchObject([{ ok: true }, { ok: true }]);
		expect(talk().effects?.[0].params).toEqual({ master: "0/0 0.25/0.15 0.75/0.87 1/1", red: "0/0 1/1", green: "0/0 1/1", blue: "0/0 1/1" });
		expect(added("layer").params.blue).toBe("0/0.1 1/1");
		expect((await apply([set({ params: { blue: "0/0 1/0.9" } }, "layer")]))?.results).toMatchObject([{ ok: true }]);
		expect(added("layer").params.blue).toBe("0/0 1/0.9");
	});

	test("a curve nobody can draw is refused with how one is written", async () => {
		setup();
		for (const master of [5, [[0, 0]], [[0, 0], [1, 2]]]) {
			expect(await problem(set({ effects: [{ type: "curves", params: { master } }] }))).toContain("master must be a list of 2 to 16 points [from, to], each 0 to 1, from dark to bright");
		}
		expect(await problem(set({ effects: [{ type: "curves" }], keyframes: [{ path: "effects.curves.params.master", time: 0, value: "0/0 1/1" }] }))).toBeTruthy();
		expect(talk().effects ?? []).toEqual([]);
	});
});

test("What changed names the LUT and says which curve was bent", () => {
	const t = createTranslator("en");
	const scenesWith = (effects: unknown[]) => { setup({ effects }); return structuredClone(EditorCore.getInstance().scenes.getScenes()); };
	const names = new Map([["look", "Film look"], ["night", "Night"]]);
	const lines = (from: unknown[], to: unknown[]) => changedClips({ before: scenesWith(from), after: scenesWith(to), mediaName: names }).flatMap((clip) => clip.rows.map((row) => effectChangeText(row, t, names)));
	const look = (mediaId: string) => ({ id: "l", type: "lut", params: { mediaId, strength: 100 }, enabled: true });
	const curves = (master: string) => ({ id: "c", type: "curves", params: { master, red: "0/0 1/1", green: "0/0 1/1", blue: "0/0 1/1" }, enabled: true });
	expect(lines([], [look("look")])).toContain("LUT: Added · LUT Film look");
	expect(lines([look("look")], [look("night")])).toEqual(["LUT · LUT: Film look → Night"]);
	expect(lines([look("look")], [look("")])).toEqual(["LUT · LUT: Film look → —"]);
	expect(lines([curves("0/0 1/1")], [curves("0/0 0.5/0.6 1/1")])).toEqual(["Curves · RGB: Straight → Bent"]);
	expect(lines([curves("0/0 0.5/0.6 1/1")], [curves("0/0 0.5/0.7 1/1")])).toEqual(["Curves · RGB: Changed"]);
	expect(effectChangeText({ field: "mediaId", from: "", to: "look" }, t, names)).toBe("LUT: — → Film look");
});
