import { afterAll, describe, expect, mock, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import { scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import { mediaTimeToSeconds } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { placesInOrder, putOnTimeline } = await import("./put-on-timeline");

afterAll(() => EditorCore.reset());

const asset = (id: string, type: MediaAsset["type"], duration?: number) => ({ id, name: id, type, duration, width: 1920, height: 1080 }) as MediaAsset;
const seconds = (time: number) => mediaTimeToSeconds({ time: time as never });

describe("Put on the timeline (#1733)", () => {
	test("pictures after the last clip on Main, each after the one before; sounds from the playhead", () => {
		const places = placesInOrder({ assets: [asset("a", "video", 10), asset("s", "audio", 4), asset("b", "video", 5), asset("t", "audio", 2)], mainEnd: t(20), playhead: t(3) });
		expect(places.map(({ asset: { id }, startTime, duration, onMain }) => [id, seconds(startTime), seconds(duration), onMain])).toEqual([
			["a", 20, 10, true], ["s", 3, 4, false], ["b", 30, 5, true], ["t", 7, 2, false],
		]);
		// No length known yet: the length a new clip gets.
		expect(seconds(placesInOrder({ assets: [asset("c", "video")], mainEnd: 0, playhead: 0 })[0].duration)).toBeGreaterThan(0);
	});

	test("puts them on the open timeline in one Undo step", () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const scenes = [scene("main", { overlay: [], main: { id: "t-main", name: "Main Track", type: "video", muted: false, hidden: false, elements: [video("bg", 0, 8)] }, audio: [] })];
		editor.project.setActiveProject({
			project: {
				metadata: { id: "p1", name: "Talk", createdAt: new Date(0), updatedAt: new Date(0) },
				scenes,
				currentSceneId: "main",
				settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
			} as never,
		});
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		const added = [asset("part-1", "video", 4), asset("part-2", "video", 6)];
		editor.media.setAssets({ assets: added });
		expect(putOnTimeline(editor, added)).toBe(true);
		const main = () => editor.scenes.getScenes()[0].tracks.main.elements.map((element) => [element.type === "video" ? element.mediaId : element.id, seconds(element.startTime)]);
		expect(main()).toEqual([["media-bg", 0], ["part-1", 8], ["part-2", 12]]);
		editor.command.undo();
		expect(main()).toEqual([["media-bg", 0]]);
		expect(putOnTimeline(editor, [])).toBe(false);
	});
});
