import { afterEach, expect, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { buildNewProject } from "@/project/create";
import { UpdateProjectSettingsCommand } from "@/commands/project";
import { scenesFromStored, scenesToStored } from "@/sync/stored-scenes";
import { mixCanvas, sceneCanvas } from "@/timeline/mixes";
import type { CompoundElement, SceneTracks, TScene } from "@/timeline/types";
import { scene, t, video } from "@/timeline/__tests__/compound-fixtures";

const WIDE = { width: 1920, height: 1080 };
const TALL = { width: 1080, height: 1920 };
const SQUARE = { width: 1080, height: 1080 };

const restore: Array<() => void> = [];
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	EditorCore.reset();
});

const tracks = (elements: SceneTracks["main"]["elements"] = []): SceneTracks => ({
	overlay: [],
	main: { id: `track-${Math.random()}`, name: "Main Track", type: "video", muted: false, hidden: false, elements },
	audio: [],
});
const compound = (id: string, sceneId: string) =>
	({ type: "compound", id, name: id, sceneId, startTime: t(0), duration: t(2), trimStart: t(0), trimEnd: t(0), params: {} }) as unknown as CompoundElement;

function mixes(): TScene[] {
	return [
		scene("main", tracks([video("wide", 0, 4)]), { canvasSize: SQUARE }),
		scene("short", tracks([compound("group", "inner")]), { canvasSize: TALL }),
		scene("alt", tracks([video("hook", 0, 2)])),
		scene("inner", tracks([video("clip", 0, 2)]), { kind: "compound" }),
	];
}

test("each Mix renders in its own frame; the main Mix and a Mix without one use the project's", () => {
	const scenes = mixes();
	const at = (sceneId: string) => sceneCanvas({ scenes, sceneId, projectCanvas: WIDE });
	expect(at("main")).toEqual(WIDE);
	expect(at("short")).toEqual(TALL);
	expect(at("alt")).toEqual(WIDE);
	// A compound clip's content renders in the frame of the Mix that holds it.
	expect(at("inner")).toEqual(TALL);
	expect(mixCanvas(null, WIDE)).toBe(WIDE);
});

test("a Mix's frame is stored with it, and a broken one reads as the project's", () => {
	const stored = scenesToStored(mixes());
	expect(stored.find(({ id }) => id === "short")?.canvasSize).toEqual(TALL);
	expect("canvasSize" in stored.find(({ id }) => id === "alt")!).toBe(false);
	const read = scenesFromStored(stored.map((entry) => (entry.id === "alt" ? { ...entry, canvasSize: { width: 0, height: "x" } as never } : entry)));
	expect(read.find(({ id }) => id === "short")?.canvasSize).toEqual(TALL);
	expect("canvasSize" in read.find(({ id }) => id === "alt")!).toBe(false);
});

test("a canvas size set while a Mix is open is that Mix's, and undo gives the project's back", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const markDirty = spyOn(editor.save, "markDirty").mockImplementation(() => {});
	restore.push(() => markDirty.mockRestore());
	const project = buildNewProject({ name: "Mixes" });
	editor.project.setActiveProject({ project: { ...project, settings: { ...project.settings, canvasSize: WIDE } } });
	const main = { ...scene("main", tracks()), isMain: true };
	editor.scenes.setScenes({ scenes: [main, scene("short", tracks())], activeSceneId: "main" });

	// On the main Mix the size is the project's.
	editor.command.execute({ command: new UpdateProjectSettingsCommand({ canvasSize: SQUARE }) });
	expect(editor.project.getActive().settings.canvasSize).toEqual(SQUARE);
	editor.command.undo();
	expect(editor.project.getCanvasSize()).toEqual(WIDE);

	await editor.scenes.switchToScene({ sceneId: "short" });
	expect(editor.project.getCanvasSize()).toEqual(WIDE);
	editor.command.execute({ command: new UpdateProjectSettingsCommand({ canvasSize: TALL, canvasSizeMode: "preset" }) });
	expect(editor.project.getCanvasSize()).toEqual(TALL);
	expect(editor.scenes.getScenes().find(({ id }) => id === "short")?.canvasSize).toEqual(TALL);
	expect(editor.project.getActive().settings.canvasSize).toEqual(WIDE);
	expect(editor.project.getActive().settings.canvasSizeMode).toBe("preset");

	await editor.scenes.switchToScene({ sceneId: "main" });
	expect(editor.project.getCanvasSize()).toEqual(WIDE);
	editor.command.undo();
	expect("canvasSize" in editor.scenes.getScenes().find(({ id }) => id === "short")!).toBe(false);
	editor.command.redo();
	expect(editor.scenes.getScenes().find(({ id }) => id === "short")?.canvasSize).toEqual(TALL);
	expect(editor.project.getActive().settings.canvasSize).toEqual(WIDE);
});
