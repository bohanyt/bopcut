import { afterEach, describe, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { TScene } from "@/timeline";
import { audio, fixture, getHost, t } from "./compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

/** A narration track as the owner tidies it: take 1 (0–4 s), take 2 right after it (4–10 s), and an SFX at 12 s. */
function setup({ ripple = false } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	getHost(scenes).tracks.audio = [{
		id: "t-vo", name: "Voice", type: "audio", muted: false,
		elements: [audio("take1", 0, 4), audio("take2", 4, 6), audio("sfx", 12, 1)],
	}];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.command.isRippleEnabled = ripple;
	return editor;
}

const voice = (editor: ReturnType<typeof setup>) =>
	editor.scenes.getActiveScene().tracks.audio[0].elements.map((clip) => ({
		start: clip.startTime / t(1), end: (clip.startTime + clip.duration) / t(1), trim: (clip.trimStart ?? 0) / t(1),
	}));
const others = (editor: ReturnType<typeof setup>) => {
	const { overlay, main } = editor.scenes.getActiveScene().tracks;
	return [...overlay, main].map((track) => track.elements.map((clip) => [clip.id, clip.startTime, clip.duration]));
};

afterEach(() => EditorCore.reset());

describe("split, remove left and close the gap (Shift+Q)", () => {
	test("a fluffed start of a take is cut out and the rest moves back against the take before it", () => {
		const editor = setup();
		const before = others(editor);
		// The first 1.5 s of take 2 are a slip.
		const right = editor.timeline.splitElements({
			elements: [{ trackId: "t-vo", elementId: "take2" }], splitTime: t(5.5), retainSide: "right", closeGap: true,
		});
		expect(right).toHaveLength(1);
		// Take 2 now starts where it did, playing from 1.5 s into its source, and is 1.5 s shorter.
		expect(voice(editor)).toEqual([{ start: 0, end: 4, trim: 0 }, { start: 4, end: 8.5, trim: 1.5 }, { start: 12, end: 13, trim: 0 }]);
		// Nothing else moved: the SFX on the same track, and every other track.
		expect(others(editor)).toEqual(before);

		editor.command.undo();
		expect(voice(editor)).toEqual([{ start: 0, end: 4, trim: 0 }, { start: 4, end: 10, trim: 0 }, { start: 12, end: 13, trim: 0 }]);
		editor.command.redo();
		expect(voice(editor)[1]).toEqual({ start: 4, end: 8.5, trim: 1.5 });
	});

	test("plain Q still leaves the hole", () => {
		const editor = setup();
		editor.timeline.splitElements({ elements: [{ trackId: "t-vo", elementId: "take2" }], splitTime: t(5.5), retainSide: "right" });
		expect(voice(editor)[1]).toEqual({ start: 5.5, end: 10, trim: 1.5 });
	});

	test("with ripple editing on it does what Q does there: what follows moves back once, not twice", () => {
		const closed = setup({ ripple: true });
		closed.timeline.splitElements({ elements: [{ trackId: "t-vo", elementId: "take2" }], splitTime: t(5.5), retainSide: "right", closeGap: true });
		const rippled = setup({ ripple: true });
		rippled.timeline.splitElements({ elements: [{ trackId: "t-vo", elementId: "take2" }], splitTime: t(5.5), retainSide: "right" });
		expect(voice(rippled)).toEqual([{ start: 0, end: 4, trim: 0 }, { start: 4, end: 8.5, trim: 1.5 }, { start: 10.5, end: 11.5, trim: 0 }]);
		expect(voice(closed)).toEqual(voice(rippled));
	});
});
