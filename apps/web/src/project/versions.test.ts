import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProjectSettings } from "@/project/types";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import type { TScene } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { storageService } = await import("@/services/storage/service");
const { changedSettings, restoreVersion, scenesOfVersion } = await import("./versions");
const { scenesFromStored, scenesToStored } = await import("@/sync/stored-scenes");

const settings = { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } } as TProjectSettings;
const media = (id: string): MediaAsset => ({ id, name: id, type: "image", file: new File(["x"], `${id}.png`, { type: "image/png" }), url: "blob:x", width: 4, height: 2 }) as MediaAsset;
const version = { id: "1-restore", at: new Date(1).toISOString(), kind: "restore" as const, duration: 0, clips: 0, revision: "r" };
/** The scenes as a version file gives them: equal, and none of them the open project's own objects. */
const reread = (scenes: TScene[]) => scenesFromStored(JSON.parse(JSON.stringify(scenesToStored(scenes))));

const spies: { mockRestore: () => void }[] = [];
afterEach(() => {
	for (const spy of spies.splice(0)) spy.mockRestore();
	EditorCore.reset();
});

function open({ scenes = fixture(), then, thenSettings = settings }: { scenes?: TScene[]; then: TScene[]; thenSettings?: TProjectSettings }) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: ["media-bg", "media-music"].map(media) });
	const load = spyOn(storageService, "loadProjectVersion").mockImplementation(async () => ({ scenes: reread(then), settings: thenSettings, currentSceneId: "main" }));
	const keep = spyOn(storageService, "keepProjectVersion").mockResolvedValue({ version, made: true });
	const settle = spyOn(editor.save, "settleProject").mockResolvedValue(null);
	const read = spyOn(storageService, "loadMediaAsset").mockResolvedValue(null);
	spies.push(load, keep, settle, read);
	return { editor, load, keep, settle, read };
}
const title = (scenes: TScene[]) => scenes.find(({ id }) => id === "main")!.tracks.overlay[0].elements[0];
const withTitleAt = (seconds: number) => {
	const scenes = fixture();
	(title(scenes) as { startTime: number }).startTime = t(seconds);
	return scenes;
};

describe("going back to an earlier version", () => {
	test("is one Undo step with the settings, keeps what was there first, and leaves unchanged scenes alone", async () => {
		const now = withTitleAt(7);
		const { editor, keep } = open({ scenes: now, then: fixture(), thenSettings: { ...settings, canvasSize: { width: 1080, height: 1920 } } });
		const compounds = now.filter(({ id }) => id !== "main");
		const result = await restoreVersion({ editor, versionId: "v" });
		expect(result).toEqual({ changed: true, before: version, missing: [], saveError: null });
		expect(keep).toHaveBeenCalledWith({ projectId: "p", kind: "restore", label: undefined });
		expect(title(editor.scenes.getScenes()).startTime).toBe(title(fixture()).startTime);
		expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
		for (const scene of compounds) expect(editor.scenes.getScenes()).toContain(scene);

		editor.command.undo();
		expect(title(editor.scenes.getScenes()).startTime).toBe(t(7));
		expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1920, height: 1080 });
		expect(editor.command.canUndo()).toBe(false);
		editor.command.redo();
		expect(title(editor.scenes.getScenes()).startTime).toBe(title(fixture()).startTime);
	});

	test("an identical version changes nothing and keeps no copy", async () => {
		const { editor, keep } = open({ then: fixture() });
		expect(await restoreVersion({ editor, versionId: "v" })).toEqual({ changed: false, before: null, missing: [], saveError: null });
		expect(keep).not.toHaveBeenCalled();
		expect(editor.command.canUndo()).toBe(false);
	});

	test("a scene made since goes and one deleted since comes back; the main one opens when the open one goes", async () => {
		const extra: TScene = { ...fixture()[0], id: "short", name: "Short", isMain: false };
		const { editor } = open({ scenes: [...fixture(), extra], then: fixture() });
		editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "short" });
		await restoreVersion({ editor, versionId: "v" });
		expect(editor.scenes.getScenes().some(({ id }) => id === "short")).toBe(false);
		expect(editor.scenes.getActiveScene().id).toBe("main");
		editor.command.undo();
		expect(editor.scenes.getActiveScene().id).toBe("short");
	});

	test("nothing changes when what is there now could not be saved or kept", async () => {
		const now = withTitleAt(7);
		const { editor, settle, keep } = open({ scenes: now, then: fixture() });
		settle.mockResolvedValueOnce("the disk is full");
		await expect(restoreVersion({ editor, versionId: "v" })).rejects.toThrow("the disk is full");
		keep.mockRejectedValueOnce(new Error("no answer"));
		await expect(restoreVersion({ editor, versionId: "v" })).rejects.toThrow("no answer");
		expect(editor.scenes.getScenes()).toEqual(now);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("a project opened meanwhile is left alone, and a running export refuses it", async () => {
		const now = withTitleAt(7);
		const { editor, keep } = open({ scenes: now, then: fixture() });
		const exporting = spyOn(editor.renderer, "isExportRunning").mockReturnValue(true);
		await expect(restoreVersion({ editor, versionId: "v" })).rejects.toThrow("an export is running");
		exporting.mockRestore();
		const session = editor.project.getSession();
		keep.mockImplementationOnce(async () => {
			spies.push(spyOn(editor.project, "getSession").mockReturnValue(session + 1));
			return { version, made: true };
		});
		await expect(restoreVersion({ editor, versionId: "v" })).rejects.toThrow("another project was opened");
		expect(title(editor.scenes.getScenes()).startTime).toBe(t(7));
	});

	test("media of the version that are gone from the bin are read again; those that cannot be are named", async () => {
		const { editor, read } = open({ scenes: withTitleAt(7), then: fixture() });
		editor.media.setAssets({ assets: [] });
		read.mockImplementation(async ({ id }: { id: string }) => (id === "media-bg" ? media("media-bg") : null));
		const { missing } = await restoreVersion({ editor, versionId: "v" });
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["media-bg"]);
		expect(missing.map(({ id }) => id)).toEqual(["media-music"]);
	});
});

test("settings a version does not have go back to unset; equal ones are left out", () => {
	const now = { ...settings, canvasSizeMode: "custom", lastCustomCanvasSize: { width: 1, height: 1 } } as TProjectSettings;
	expect(changedSettings(now, { ...settings })).toEqual({ canvasSizeMode: undefined, lastCustomCanvasSize: undefined });
	expect(changedSettings(settings, JSON.parse(JSON.stringify(settings)))).toBeNull();
});

test("a scene whose only change is its time of change is the same scene", () => {
	const now = fixture();
	const then = reread(now).map((scene) => ({ ...scene, updatedAt: new Date(99) }));
	expect(scenesOfVersion(now, then)).toEqual(now);
	expect(scenesOfVersion(now, then).every((scene, i) => scene === now[i])).toBe(true);
});
