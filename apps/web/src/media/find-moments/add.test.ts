import { afterAll, expect, mock, test } from "bun:test";
import type { ClipMediaAsset } from "@/media/types";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { scene, video } from "@/timeline/__tests__/compound-fixtures";
import { playedSpan } from "@/timeline/word-cuts";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { addPassage } = await import("./add");
const { partOfWords } = await import("./selection");

afterAll(() => EditorCore.reset());

const words = Array.from({ length: 40 }, (_, i) => ({ text: `kata${i}`, start: i * 0.5, end: i * 0.5 + 0.4 }));
const talk = { id: "talk", name: "Talk", file: new File([], "talk.mp4"), type: "video", duration: 600, width: 1920, height: 1080, words } as ClipMediaAsset;
const voice = { ...talk, id: "voice", name: "Voice", type: "audio" } as ClipMediaAsset;

function open({ clips = [video("bg", 0, 8)] as TimelineElement[], locked = false, fps = { numerator: 30, denominator: 1 } } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const tracks = { overlay: [], main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, locked, elements: clips }, audio: [] } as unknown as SceneTracks;
	const scenes = [scene("main", tracks)];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p1", name: "Talk", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps, canvasSize: { width: 1920, height: 1080 } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [talk, voice] });
	const now = () => editor.scenes.getScenes()[0].tracks;
	const add = (first: number, last: number, asset = talk) => {
		const { in: from, out: to } = partOfWords(words, { first, last }, 600);
		return addPassage({ editor, asset, duration: 600, words, from, to });
	};
	return { editor, now, add };
}

test("a passage goes after the last clip on Main, whole words and whole frames, as one Undo step each", () => {
	const { editor, now, add } = open({ fps: { numerator: 30000, denominator: 1001 } });
	expect(add(4, 9)).toBe("added");
	expect(add(20, 29)).toBe("added");
	const [, one, two] = now().main.elements;
	expect(one).toMatchObject({ type: "video", mediaId: "talk", startTime: 8 * TICKS_PER_SECOND });
	expect(Number(two.startTime)).toBe(one.startTime + one.duration);
	const frame = (TICKS_PER_SECOND * 1001) / 30000;
	for (const [clip, first, last] of [[one, 4, 9], [two, 20, 29]] as const) {
		const { from, to } = playedSpan(clip as never);
		expect(from).toBeLessThanOrEqual(words[first].start);
		expect(from).toBeGreaterThanOrEqual(words[first - 1].end);
		expect(to).toBeGreaterThanOrEqual(words[last].end - 0.001);
		expect(to).toBeLessThanOrEqual(words[last + 1].start);
		expect(Math.abs(clip.duration / frame - Math.round(clip.duration / frame))).toBeLessThan(0.001);
		// The rest of the recording stays as handles.
		expect(clip.trimStart + clip.duration + clip.trimEnd).toBe(600 * TICKS_PER_SECOND);
	}
	editor.command.undo();
	expect(now().main.elements).toHaveLength(2);
	editor.command.undo();
	expect(now().main.elements.map(({ id }) => id)).toEqual(["bg"]);
});

test("on an empty Main it starts at 0; on a locked one nothing is added; an end marked in a word stays there", () => {
	const empty = open({ clips: [] });
	expect(empty.add(2, 5)).toBe("added");
	expect(empty.now().main.elements[0].startTime).toBe(0 as never);
	const locked = open({ locked: true });
	expect(locked.add(2, 5)).toBe("mainLocked");
	expect(locked.now().main.elements).toHaveLength(1);
	expect(locked.editor.command.canUndo()).toBe(false);
	const marked = open();
	expect(addPassage({ editor: marked.editor, asset: talk, duration: 600, words, from: 1, to: 3.2 })).toBe("added");
	expect(playedSpan(marked.now().main.elements[1] as never).to).toBeCloseTo(3.2, 1);
	expect(addPassage({ editor: marked.editor, asset: talk, duration: 600, words, from: 2, to: 2 })).toBe("none");
});

test("a sound goes on an audio track after everything, also with Main locked", () => {
	const { now, add } = open({ locked: true });
	expect(add(2, 5, voice)).toBe("added");
	const [sound] = now().audio.flatMap((track) => track.elements as TimelineElement[]);
	expect(sound).toMatchObject({ type: "audio", mediaId: "voice", startTime: 8 * TICKS_PER_SECOND });
	expect(now().main.elements).toHaveLength(1);
});
