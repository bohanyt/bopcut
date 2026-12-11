import { afterEach, expect, mock, test } from "bun:test";
import type { GraphicElement, TimelineElement } from "@/timeline";
import type { TProject } from "@/project/types";
import { fixture, getHost, rect, t, video } from "./compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

afterEach(() => EditorCore.reset());

/** Clips A (0–4 s) and B (4–6 s) on the main track, and a flash into B on a track of its own. */
function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.main.elements = [video("A", 0, 4), video("B", 4, 2)];
	host.tracks.overlay = [{
		id: "t-flash", name: "Transition flashes", type: "graphic", hidden: false,
		elements: [{ ...rect("flash", 3.75, 0.5), transitionOf: "B" } as GraphicElement],
	}];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.command.isRippleEnabled = true;
	const start = (id: string) => {
		const { tracks } = editor.scenes.getActiveScene();
		const elements: TimelineElement[] = [...tracks.main.elements, ...tracks.overlay.flatMap((track): TimelineElement[] => track.elements)];
		const element = elements.find((each) => each.id === id)!;
		return Math.round((element.startTime / t(1)) * 1000) / 1000;
	};
	return { editor, start };
}

test("with ripple editing, a speed change moves later clips together with their transitions", () => {
	const { editor, start } = setup();
	editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "A", retime: { rate: 2 } });
	expect([start("B"), start("flash")]).toEqual([2, 1.75]);

	editor.command.undo();
	expect([start("B"), start("flash")]).toEqual([4, 3.75]);

	editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "A", retime: { rate: 0.5 } });
	expect([start("B"), start("flash")]).toEqual([8, 7.75]);
});

test("with ripple editing, a speed change moves later clips only up to a locked one, and refuses pushing clips into it", () => {
	const { editor, start } = setup();
	const tracks = editor.scenes.getActiveScene().tracks;
	editor.timeline.updateTracks({ ...tracks, main: { ...tracks.main, elements: [...tracks.main.elements, { ...video("C", 8, 2), locked: true }] } });
	const speed = (rate: number) => editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "A", retime: { rate } });
	const duration = (id: string) => editor.scenes.getActiveScene().tracks.main.elements.find((element) => element.id === id)!.duration / t(1);

	// Faster: B moves back into the room, the locked C stays.
	expect(speed(2)).toBeUndefined();
	expect([start("B"), start("C")]).toEqual([2, 8]);
	editor.command.undo();
	// Slower: B would be pushed to 8 s, into C. Nothing changes.
	expect(speed(0.5)).toBe("locked");
	expect([duration("A"), start("B"), start("C")]).toEqual([4, 4, 8]);
	expect(editor.command.canUndo()).toBe(false);
	// A little slower still fits before C.
	expect(speed(0.8)).toBeUndefined();
	expect([duration("A"), start("B"), start("C")]).toEqual([5, 5, 8]);
	editor.command.undo();

	// A locked clip keeps its own speed, and the clips after it stay.
	const now = editor.scenes.getActiveScene().tracks;
	editor.timeline.updateTracks({ ...now, main: { ...now.main, elements: now.main.elements.map((element) => element.id === "A" ? { ...element, locked: true } : element) } });
	expect(speed(2)).toBe("locked");
	expect([duration("A"), start("B")]).toEqual([4, 4]);
});
