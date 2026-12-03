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
