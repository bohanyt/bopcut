import { afterEach, expect, mock, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProject, TProjectSettings } from "@/project/types";
import type { TScene } from "@/timeline/types";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { InsertElementCommand } = await import("@/commands");

afterEach(() => EditorCore.reset());

const thirty = { numerator: 30, denominator: 1 };
const sixty = { numerator: 60, denominator: 1 };

/**
 * A project with `settings` and an empty timeline in `sceneId` ("main", or a Mix "cut" without a frame of
 * its own), then a 1280 × 720, 60 fps video, or a 3D model, put on it as the first clip.
 */
function firstClip(settings: Partial<TProjectSettings>, sceneId: "main" | "cut" = "main", model = false, more: Partial<MediaAsset> = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	const main = scenes.find((scene) => scene.isMain)!;
	const empty = { ...main, tracks: { ...main.tracks, main: { ...main.tracks.main, elements: [] }, overlay: [], audio: [] } };
	const all = sceneId === "main" ? scenes.map((scene) => (scene === main ? empty : scene)) : [...scenes, { ...empty, id: "cut", name: "cut", isMain: false }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: all, currentSceneId: sceneId,
			settings: { fps: thirty, canvasSize: { width: 1920, height: 1080 }, ...settings },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes: all, activeSceneId: sceneId });
	(editor.media as unknown as { assets: MediaAsset[] }).assets = [
		(model
			? { id: "m-clip", name: "clip", type: "image", width: 512, height: 512, file: new File([], "robot.glb") }
			: { id: "m-clip", name: "clip", type: "video", width: 1280, height: 720, fps: 60, file: new File([], "clip.mp4"), ...more }) as MediaAsset,
	];
	editor.command.execute({ command: new InsertElementCommand({
		element: { type: model ? "image" : "video", mediaId: "m-clip", name: "clip", startTime: t(0), duration: t(2), trimStart: t(0), trimEnd: t(0) } as never,
		placement: { mode: "auto" },
	}) });
	const scene = () => editor.scenes.getScenes().find((item) => item.id === sceneId)!;
	const state = () => {
		const { fps, canvasSize } = editor.project.getActive().settings;
		return { clips: scene().tracks.main.elements.length, fps, canvasSize, sceneFrame: scene().canvasSize };
	};
	return { editor, state };
}

test("without a chosen frame, the first clip sizes the canvas to itself, as before", () => {
	const { state } = firstClip({});
	expect(state()).toEqual({ clips: 1, fps: sixty, canvasSize: { width: 1280, height: 720 }, sceneFrame: undefined });
});

test("the light copy of an online video sets the project up for its full version (#2053)", () => {
	const light = { url: "https://youtu.be/abc", larger: { width: 1920, height: 1080, fps: 60 } };
	const { state } = firstClip({ canvasSize: { width: 1280, height: 720 } }, "main", false, { width: 640, height: 360, fps: 30, light });
	expect(state()).toEqual({ clips: 1, fps: sixty, canvasSize: { width: 1920, height: 1080 }, sceneFrame: undefined });
});

test("a 3D model as the first clip leaves the canvas as it is, in the project and in a Mix", () => {
	const same = { clips: 1, fps: thirty, canvasSize: { width: 1920, height: 1080 }, sceneFrame: undefined };
	expect(firstClip({}, "main", true).state()).toEqual(same);
	expect(firstClip({}, "cut", true).state()).toEqual(same);
});

test("a frame the person chose stays when the first clip lands; the clip still sets the frame rate", () => {
	const { editor, state } = firstClip({ canvasSize: { width: 1080, height: 1920 }, canvasSizeChosen: true });
	expect(state()).toEqual({ clips: 1, fps: sixty, canvasSize: { width: 1080, height: 1920 }, sceneFrame: undefined });
	expect(editor.project.getActive().settings.canvasSizeChosen).toBe(true);

	editor.command.undo();
	expect(state()).toEqual({ clips: 0, fps: thirty, canvasSize: { width: 1080, height: 1920 }, sceneFrame: undefined });
	editor.command.redo();
	expect(state()).toEqual({ clips: 1, fps: sixty, canvasSize: { width: 1080, height: 1920 }, sceneFrame: undefined });
});

test("a Mix without a frame of its own shows the chosen frame and keeps showing it", () => {
	const { state } = firstClip({ canvasSize: { width: 1080, height: 1920 }, canvasSizeChosen: true }, "cut");
	expect(state()).toEqual({ clips: 1, fps: sixty, canvasSize: { width: 1080, height: 1920 }, sceneFrame: undefined });
});

test("a Mix without a frame of its own still takes the first clip's size when nobody chose the project's frame", () => {
	const { state } = firstClip({}, "cut");
	expect(state()).toEqual({ clips: 1, fps: sixty, canvasSize: { width: 1920, height: 1080 }, sceneFrame: { width: 1280, height: 720 } });
});
