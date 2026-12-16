import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ClipMediaAsset } from "@/media/types";
import { scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import { mediaTimeToSeconds } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { placesInOrder, putOnTimeline } = await import("./put-on-timeline");

afterAll(() => EditorCore.reset());

const asset = (id: string, type: ClipMediaAsset["type"], duration?: number) => ({ id, name: id, type, duration, width: 1920, height: 1080 }) as ClipMediaAsset;
const seconds = (time: number) => mediaTimeToSeconds({ time: time as never });

describe("Put on the timeline (#1733)", () => {
	test("pictures after the last clip on Main, each after the one before; sounds from the playhead", () => {
		const places = placesInOrder({ assets: [asset("a", "video", 10), asset("s", "audio", 4), asset("b", "video", 5), asset("t", "audio", 2)], mainEnd: t(20), playhead: t(3) });
		expect(places.map(({ asset: { id }, startTime, duration, onMain }) => [id, seconds(startTime), seconds(duration), onMain])).toEqual([
			["a", 20, 10, true], ["s", 3, 4, false], ["b", 30, 5, true], ["t", 7, 2, false],
		]);
		// No length known yet, or none: the length a new clip gets, and the next one starts after it.
		const unknown = placesInOrder({ assets: [asset("c", "video"), asset("z", "video", 0), asset("d", "video", 2)], mainEnd: 0, playhead: 0 });
		expect(seconds(unknown[0].duration)).toBeGreaterThan(0);
		expect(unknown[1].duration).toBe(unknown[0].duration);
		expect(seconds(unknown[2].startTime)).toBe(seconds(unknown[0].duration) * 2);
	});

	test("puts them on the open timeline in one Undo step; on a locked Main, nothing goes on it", () => {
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
		expect(putOnTimeline(editor, added)).toBe("placed");
		const main = () => editor.scenes.getScenes()[0].tracks.main.elements.map((element) => [element.type === "video" ? element.mediaId : element.id, seconds(element.startTime)]);
		expect(main()).toEqual([["media-bg", 0], ["part-1", 8], ["part-2", 12]]);
		editor.command.undo();
		expect(main()).toEqual([["media-bg", 0]]);
		expect(putOnTimeline(editor, [])).toBe("none");
		const [open] = editor.scenes.getScenes();
		editor.scenes.setScenes({ scenes: [{ ...open, tracks: { ...open.tracks, main: { ...open.tracks.main, locked: true } } }], activeSceneId: "main" });
		expect(putOnTimeline(editor, added)).toBe("mainLocked");
		expect(main()).toEqual([["media-bg", 0]]);
		// A sound needs no Main.
		const sound = asset("voice", "audio", 3);
		editor.media.setAssets({ assets: [...added, sound] });
		expect(putOnTimeline(editor, [sound])).toBe("placed");
		expect(editor.scenes.getScenes()[0].tracks.audio.flatMap((track) => track.elements.map((element) => element.type === "audio" && "mediaId" in element ? element.mediaId : element.id))).toEqual(["voice"]);
	});
});
