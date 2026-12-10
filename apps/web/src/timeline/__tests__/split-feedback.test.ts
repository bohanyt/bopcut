import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { TProject } from "@/project/types";
import type { TScene } from "@/timeline";
import { audio, fixture, getHost, t } from "./compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { getElementsAtTime } = await import("@/timeline/element-utils");
const { splitWithFeedback } = await import("@/timeline/split-at-playhead");
const { cutMarkedRangeInEditor, markRangeIn, markRangeOut } = await import("@/editing/cut-marked-range");
const { useRangeMarksStore } = await import("@/editing/range-marks-store");

/** A voice track with two takes back to back: 0–4 s and 4–6 s. */
function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	// Only the takes, so the timeline ends where take 2 does.
	const host = getHost(scenes);
	host.tracks.overlay = [];
	host.tracks.main.elements = [];
	host.tracks.audio = [{
		id: "t-vo", name: "Voice", type: "audio", muted: false,
		elements: [audio("take1", 0, 4), audio("take2", 4, 2)],
	}];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const voice = (editor: ReturnType<typeof setup>) => editor.scenes.getActiveScene().tracks.audio[0].elements.length;
const take = (elementId: string) => [{ trackId: "t-vo", elementId }];
/** The S key: every clip under the playhead. */
const pressS = (editor: ReturnType<typeof setup>, seconds: number) => splitWithFeedback(editor, {
	elements: getElementsAtTime({ tracks: editor.scenes.getActiveScene().tracks, time: t(seconds) }), splitTime: t(seconds),
});

afterEach(() => {
	mock.restore();
	useRangeMarksStore.getState().clear();
	EditorCore.reset();
});

describe("split at the playhead tells the person when nothing was cut", () => {
	test("on the edge between two takes, at the start and at the end of the timeline, S says why instead of doing nothing", () => {
		const editor = setup();
		const info = spyOn(toast, "info");
		for (const seconds of [0, 4, 6]) {
			expect(pressS(editor, seconds)).toEqual([]);
			expect(voice(editor)).toBe(2);
		}
		expect(info).toHaveBeenCalledTimes(3);
		expect(info.mock.calls[0][0]).toContain("put the playhead inside a clip");
	});

	test("a selected clip a part of a frame from its edge, split from either side, is also reported", () => {
		const editor = setup();
		const info = spyOn(toast, "info");
		expect(splitWithFeedback(editor, { elements: take("take1"), splitTime: t(4 - 1 / 60), retainSide: "right" })).toEqual([]);
		splitWithFeedback(editor, { elements: take("take1"), splitTime: t(1 / 60), retainSide: "left" });
		expect(voice(editor)).toBe(2);
		expect(info).toHaveBeenCalledTimes(2);
	});

	test("a real cut says nothing, from any side, and stays one Undo", () => {
		const editor = setup();
		const info = spyOn(toast, "info");
		expect(pressS(editor, 2)).toHaveLength(1);
		expect(voice(editor)).toBe(3);
		// Q's mirror, keeping the left part, returns no right part but did cut.
		splitWithFeedback(editor, { elements: take("take2"), splitTime: t(5), retainSide: "left" });
		expect(info).not.toHaveBeenCalled();
		editor.command.undo();
		editor.command.undo();
		expect(voice(editor)).toBe(2);
	});

	test("a locked clip gets only its own message", () => {
		const editor = setup();
		editor.timeline.setElementsLocked({ elements: take("take1"), locked: true });
		const info = spyOn(toast, "info");
		pressS(editor, 2);
		expect(voice(editor)).toBe(2);
		expect(info).toHaveBeenCalledTimes(1);
		expect(info.mock.calls[0][0]).toContain("Unlock them first");
	});

});

// A toast with an id already shown replaces that toast (sonner), so a refusal repeated shows once.
describe("a refusal shows under one toast id, so pressing again does not stack copies", () => {
	test("splits and a delete refused on a locked clip all use the locked-clips id", () => {
		const editor = setup();
		editor.timeline.setElementsLocked({ elements: take("take1"), locked: true });
		const info = spyOn(toast, "info");
		for (const seconds of [1, 2, 3]) pressS(editor, seconds);
		editor.timeline.deleteElements({ elements: take("take1") });
		expect(voice(editor)).toBe(2);
		expect(info).toHaveBeenCalledTimes(4);
		for (const [message, options] of info.mock.calls) {
			expect(message).toContain("Unlock them first");
			expect(options).toEqual({ id: "locked-clips" });
		}
	});

	test("the range cut's refusals all use the range-cut id: over a locked clip, and with no marks", () => {
		const editor = setup();
		editor.timeline.setElementsLocked({ elements: take("take1"), locked: true });
		const error = spyOn(toast, "error");
		const info = spyOn(toast, "info");
		markRangeIn(editor, t(1));
		markRangeOut(editor, t(3));
		for (let i = 0; i < 3; i++) expect(cutMarkedRangeInEditor(editor)).toBe(false);
		expect(voice(editor)).toBe(2);
		expect(error).toHaveBeenCalledTimes(3);
		for (const [message, options] of error.mock.calls) {
			expect(message).toBe("Not cut: take1 is locked");
			expect(options).toEqual({ id: "range-cut" });
		}
		useRangeMarksStore.getState().clear();
		expect(cutMarkedRangeInEditor(editor)).toBe(false);
		expect(info.mock.calls).toEqual([["Mark In and Out first (I and O)", { id: "range-cut" }]]);
	});
});
