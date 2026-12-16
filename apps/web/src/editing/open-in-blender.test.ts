import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { ImageElement, TimelineElement } from "@/timeline";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const said: string[] = [];
const realFetch = globalThis.fetch;
const say = ((text: unknown, options?: { description?: string }) => { said.push(options?.description ? `${text} | ${options.description}` : String(text)); return said.length; }) as typeof toast.success;
const toasts = (["success", "error", "warning", "loading", "dismiss"] as const).map((kind) => spyOn(toast, kind));
const { EditorCore } = await import("@/core");
const { unitsPerPixel } = await import("@/space3d/units");
const { tabStreamMessage } = await import("@/agent/tab-stream");
const { readScene, takeBlenderScene } = await import("./blender-scene");
const { loadBlender, openInBlender, resetBlender, startBlenderSaves, takeBlenderSave, useBlender } = await import("./open-in-blender");

beforeEach(() => {
	for (const spy of toasts.slice(0, 3)) spy.mockImplementation(say as never);
	for (const spy of toasts.slice(3)) spy.mockImplementation((() => 0) as never);
});
afterAll(() => {
	for (const spy of toasts) spy.mockRestore();
});
afterEach(() => {
	EditorCore.reset();
	resetBlender();
	globalThis.fetch = realFetch;
	said.length = 0;
});

const clips = () => EditorCore.getInstance().scenes.getActiveScene().tracks.overlay.flatMap((track): TimelineElement[] => track.elements) as ImageElement[];
const shown = () => clips().map(({ mediaId }) => mediaId);
const bin = () => EditorCore.getInstance().media.getAssets().map(({ id }) => id);

/** A project with two clips of one 3D model (one of them turning its arm) and another model's clip. */
function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const clip = (id: string, mediaId: string, params = {}) => ({ ...video(id, 0, 2), type: "image", mediaId, params }) as unknown as TimelineElement;
	getHost(scenes).tracks.overlay = [clip("a", "hero", { "part.ArmR.rotationX": -90 }), clip("b", "hero"), clip("c", "cup")]
		.map((element) => ({ id: `t-${element.id}`, name: element.id, type: "video", muted: false, hidden: false, elements: [element] }) as never);
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const asset = (id: string, name: string) => ({ id, name, type: "image", file: new File(["glTF"], name) }) as unknown as MediaAsset;
	editor.media.setAssets({ assets: [asset("hero", "Hero.vrm"), asset("cup", "Cup.glb")] });
	const imported: string[] = [];
	editor.media.importFile = (async ({ file }: { file: File }) => {
		imported.push(`${file.name} | ${file.type} | ${await file.text()}`);
		const made = asset(`save-${imported.length}`, file.name);
		editor.media.setAssets({ assets: [...editor.media.getAssets(), made] });
		return made;
	}) as unknown as typeof editor.media.importFile;
	editor.media.persistBinChange = (async () => {}) as unknown as typeof editor.media.persistBinChange;
	const posted: unknown[] = [];
	const fetchImpl = (async (url: string, init?: RequestInit) => {
		if (!init?.method) return new Response(`bytes of ${new URL(url, "http://x").search}`);
		posted.push([url, JSON.parse(String(init.body))]);
		return Response.json({ ok: true });
	}) as unknown as typeof fetch;
	const take = (save: number, mediaIds: string[], parts = ["Body", "ArmR"]) =>
		takeBlenderSave({ editor, save: { session: "s1", save, mediaIds }, fetchImpl, partNames: async () => parts });
	return { editor, imported, posted, fetchImpl, take };
}

test("a save from Blender is shown by every clip of the model, as one Undo step, and the opened model stays in Media", async () => {
	const { editor, imported, posted, take } = setup();
	await take(1, ["hero"]);
	expect(imported).toEqual(["Hero (Blender).glb | model/gltf-binary | bytes of ?session=s1&save=1"]);
	expect(shown()).toEqual(["save-1", "save-1", "cup"]);
	expect(clips()[0].params).toEqual({ "part.ArmR.rotationX": -90 });
	expect(clips()[0].duration).toBe(t(2));
	expect(bin()).toEqual(["hero", "cup", "save-1"]);
	// The server hears which media the next save replaces.
	expect(posted).toEqual([["/api/agent/blender/replaced", { session: "s1", mediaId: "save-1" }]]);
	expect(said).toEqual(["Media replaced in 2 clips"]);
	editor.command.undo();
	expect(shown()).toEqual(["hero", "hero", "cup"]);
	expect(bin()).toEqual(["hero", "cup"]);
});

test("the next save takes the earlier one's place in Media; one Undo brings it back", async () => {
	const { editor, take } = setup();
	await take(1, ["hero"]);
	await take(2, ["hero", "save-1"]);
	expect(shown()).toEqual(["save-2", "save-2", "cup"]);
	expect(bin()).toEqual(["hero", "cup", "save-2"]);
	editor.command.undo();
	expect(shown()).toEqual(["save-1", "save-1", "cup"]);
	expect(bin()).toEqual(["hero", "cup", "save-1"]);
	// After an Undo the clips show an earlier version: the save goes on from that one.
	editor.command.undo();
	await take(3, ["hero", "save-1", "save-2"]);
	expect(shown()).toEqual(["save-3", "save-3", "cup"]);
	expect(bin()).toEqual(["hero", "cup", "save-3"]);
});

test("a save that is in the clips stays a success when the server does not answer any more", async () => {
	const { editor, fetchImpl } = setup();
	const gone = (async (url: string, init?: RequestInit) => {
		if (init?.method) throw new TypeError("Failed to fetch");
		return fetchImpl(url);
	}) as unknown as typeof fetch;
	await takeBlenderSave({ editor, save: { session: "s2", save: 1, mediaIds: ["hero"] }, fetchImpl: gone, partNames: async () => ["ArmR"] });
	expect(shown()).toEqual(["save-1", "save-1", "cup"]);
	expect(said).toEqual(["Media replaced in 2 clips"]);
});

test("a save no clip waits for changes nothing, and parts that are gone are named", async () => {
	const { editor, posted, take } = setup();
	await take(1, ["hero"], ["Body", "Arm"]);
	expect(said[1]).toContain("no longer has these parts, so their movement on the clip does nothing: ArmR.");
	posted.length = said.length = 0;
	const before = bin();
	editor.media.discardUnusedAsset = (({ id }: { id: string }) => {
		editor.media.setAssets({ assets: editor.media.getAssets().filter((asset) => asset.id !== id) });
		return true;
	}) as typeof editor.media.discardUnusedAsset;
	resetBlender();
	await take(2, ["removed"]);
	expect(said).toEqual(["Media not replaced: no clip uses this media"]);
	expect([bin(), posted]).toEqual([before, []]);
});

test("saves that come on the tab's stream are taken one after another, only for the open project and until it closes", async () => {
	const { editor, imported, fetchImpl } = setup();
	globalThis.fetch = fetchImpl;
	const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
	const stop = startBlenderSaves({ editor, projectId: "p" });
	const save = (number: number, mediaIds = ["cup"]) => ({ session: "s1", save: number, mediaIds });
	tabStreamMessage("another", "blender", save(1));
	tabStreamMessage("p", "proxies", save(1));
	tabStreamMessage("p", "blender", { ...save(1), mediaIds: [] });
	await settled();
	expect(imported).toEqual([]);
	// Two more while the first is being imported: the last of them is taken, though the server did not hear of the first yet.
	tabStreamMessage("p", "blender", save(1));
	await Promise.resolve();
	tabStreamMessage("p", "blender", save(2));
	tabStreamMessage("p", "blender", save(3));
	await settled();
	expect(imported.map((text) => text.slice(-1))).toEqual(["1", "3"]);
	expect(shown()).toEqual(["hero", "hero", "save-2"]);
	expect(bin()).toEqual(["hero", "cup", "save-2"]);
	// One that waits when the project closes is not taken into the next one.
	tabStreamMessage("p", "blender", save(4));
	stop();
	tabStreamMessage("p", "blender", save(5));
	await settled();
	expect(imported).toHaveLength(2);
});

const camera = { cameraOrbit: 46.7, cameraDistance: 11, cameraFov: 22.9 };

const nested = () => {
	const compounds = EditorCore.getInstance().scenes.getActiveScene().tracks.overlay.flatMap((track): TimelineElement[] => track.elements).filter((element) => element.type === "compound");
	return compounds.map((clip) => ({ clip, scene: EditorCore.getInstance().scenes.getScenes().find(({ id }) => id === (clip as { sceneId?: string }).sceneId)! }));
};

test("a scene from Blender: one 3D scene at the playhead, every object at its place in it, seen by its camera, as one Undo step", async () => {
	const { editor, imported, posted, fetchImpl } = setup();
	// The clips above have room there: the scene still goes over them, in its own order.
	editor.playback.seek({ time: t(5) });
	await takeBlenderScene({ editor, fetchImpl, scene: { scene: "s9", objects: ["Floor", "Hero: left/right"], camera: { ...camera, opacity: 0, cameraTargetX: 1 }, move: null, seconds: 3 } });
	expect(imported).toEqual([
		"Floor.glb | model/gltf-binary | bytes of ?session=s9&save=1", expect.stringMatching(/^Hero.*\.glb \| model\/gltf-binary \| bytes of \?session=s9&save=2$/),
	]);
	const [{ clip, scene }, ...more] = nested();
	expect([more, scene.space, clip.name, clip.startTime, clip.duration]).toEqual([[], "3d", "3D scene 1", t(5), t(3)]);
	const inside = scene.tracks.overlay.flatMap((track): TimelineElement[] => track.elements);
	expect(inside.map(({ name, startTime, duration }): [string, number, number] => [name, startTime, duration])).toEqual([["Camera", 0, t(3)], ["Light", 0, t(3)], ["Hero: left/right", 0, t(3)], ["Floor", 0, t(3)]]);
	const pixels = 1 / unitsPerPixel(1080);
	expect(inside[0].params).toMatchObject({ ...camera, "transform.positionX": Math.round(pixels * 100) / 100 });
	expect(inside[0].animations).toBeUndefined();
	for (const object of inside.slice(2)) {
		// Where it is in its file is where it is in the scene.
		expect(object.params).toMatchObject({ modelPlacement: "file", "transform.positionX": 0, "transform.positionY": 0 });
		expect(object.params["transform.positionZ"]).toBeUndefined();
		// Only the camera comes from outside.
		expect(object.params.opacity).not.toBe(0);
	}
	expect(said).toEqual(["A 3D scene with 2 objects from Blender is at the playhead"]);
	expect(posted).toEqual([["/api/agent/blender/taken", { session: "s9" }]]);
	editor.command.undo();
	expect([shown(), bin(), nested()]).toEqual([["hero", "hero", "cup"], ["hero", "cup"], []]);
	editor.command.redo();
	expect(nested()).toHaveLength(1);
});

test("a camera that moves in Blender moves in the 3D scene, and on the clip of a single object", async () => {
	const { editor, fetchImpl } = setup();
	const move = { cameraOrbit: [{ time: 0, value: 0 }, { time: 1, value: 90, cut: true as const }, { time: 1.5, value: 10 }], cameraTargetY: [{ time: 0, value: 0 }, { time: 1.5, value: 2 }] };
	const keys = (clip: TimelineElement | undefined, path: string) => (clip?.animations?.[path] as { keys: { time: number; value: number; segmentToNext: string }[] } | undefined)?.keys.map(({ time, value, segmentToNext }) => [time, Math.round(value) + 0, segmentToNext]);
	const orbit = [[0, 0, "linear"], [t(1), 90, "step"], [t(1.5), 10, "linear"]];
	await takeBlenderScene({ editor, fetchImpl, scene: { scene: "s9", objects: ["Floor", "Hero"], camera, move, seconds: 1.5 } });
	const inside = nested()[0].scene.tracks.overlay.flatMap((track): TimelineElement[] => track.elements);
	expect([keys(inside[0], "params.cameraOrbit"), keys(inside[0], "transform.positionY")]).toEqual([orbit, [[0, 0, "linear"], [t(1.5), Math.round(-2 / unitsPerPixel(1080)), "linear"]]]);
	expect(inside.slice(1).map(({ animations }) => animations)).toEqual([undefined, undefined, undefined]);
	await takeBlenderScene({ editor, fetchImpl, scene: { scene: "s9", objects: ["Hero"], camera, move, seconds: 1.5 } });
	const single = clips().find(({ name }) => name === "Hero");
	expect([nested().length, keys(single, "cameraOrbit"), keys(single, "cameraTargetY")]).toEqual([1, orbit, [[0, 0, "linear"], [t(1.5), 2, "linear"]]]);
});

test("a camera's curve has its handles on whole ticks, a third of the way, at any frame rate", async () => {
	const { editor, fetchImpl } = setup();
	// 7 frames of 24 a second are 35,000 ticks: not to be divided by three.
	const move = { cameraOrbit: [{ time: 0, value: 0, curve: { leaves: 12, arrives: 24 } }, { time: 7 / 24, value: 6 }] };
	await takeBlenderScene({ editor, fetchImpl, scene: { scene: "s9", objects: ["Floor", "Hero"], camera, move, seconds: 1 } });
	const eye = nested()[0].scene.tracks.overlay.flatMap((track): TimelineElement[] => track.elements)[0];
	const [first, second] = (eye.animations?.["params.cameraOrbit"] as { keys: { rightHandle?: { dt: number; dv: number }; leftHandle?: { dt: number; dv: number } }[] }).keys;
	expect([first.rightHandle?.dt, second.leftHandle?.dt, second.rightHandle]).toEqual([11_667, -11_667, undefined]);
	expect([first.rightHandle!.dv, second.leftHandle!.dv].map((value) => Math.round(value * 1e4) / 1e4)).toEqual([1.1667, -2.3334]);
});

test("a scene whose second object cannot be imported leaves nothing behind and says which one", async () => {
	const { editor, fetchImpl } = setup();
	const read = editor.media.importFile;
	editor.media.importFile = (async (options: { file: File; onFailure: (reason: string) => void }) => {
		if (options.file.name !== "Broken.glb") return read(options as never);
		options.onFailure("The 3D model file is incomplete or damaged");
		return null;
	}) as unknown as typeof editor.media.importFile;
	editor.media.discardUnusedAsset = (({ id }: { id: string }) => {
		editor.media.setAssets({ assets: editor.media.getAssets().filter((asset) => asset.id !== id) });
		return true;
	}) as typeof editor.media.discardUnusedAsset;
	await takeBlenderScene({ editor, fetchImpl, scene: { scene: "s9", objects: ["Floor", "Broken"], camera, move: null, seconds: null } });
	expect(said).toEqual(["The scene from Blender could not be brought in | Broken: The 3D model file is incomplete or damaged"]);
	expect([shown(), bin()]).toEqual([["hero", "hero", "cup"], ["hero", "cup"]]);
});

test("a scene comes on the tab's stream like a save; anything else is left out", async () => {
	const { editor, fetchImpl } = setup();
	globalThis.fetch = fetchImpl;
	expect([readScene(null), readScene({ scene: "s9", objects: [], camera }), readScene({ session: "s1", save: 1, mediaIds: ["cup"] })]).toEqual([null, null, null]);
	const stop = startBlenderSaves({ editor, projectId: "p" });
	tabStreamMessage("p", "blender", { scene: "s9", objects: ["Floor"], camera, seconds: null });
	await new Promise((resolve) => setTimeout(resolve, 50));
	stop();
	expect(said).toEqual(["1 clip from Blender is at the playhead"]);
});

test("the buttons ask the server once, and opening says what to do in Blender or why it failed", async () => {
	const { editor, fetchImpl, posted } = setup();
	let asked = 0;
	const answering = (async () => { asked++; return Response.json({ available: true }); }) as unknown as typeof fetch;
	await Promise.all([loadBlender(answering), loadBlender(answering)]);
	expect([asked, useBlender.getState().available]).toEqual([1, true]);
	await openInBlender({ editor, mediaId: "hero", fetchImpl });
	expect(posted).toEqual([["/api/agent/blender", { projectId: "p", mediaId: "hero" }]]);
	expect(said[0]).toContain("press Ctrl+S or Save to bopcut");
	await openInBlender({ editor, mediaId: "hero", fetchImpl: (async () => Response.json({ error: "Blender was not found." }, { status: 400 })) as unknown as typeof fetch });
	expect(said[1]).toBe("The model could not be opened in Blender | Blender was not found.");
});
