import { afterEach, expect, mock, test } from "bun:test";
import type { TimelineElement, TScene } from "@/timeline";
import type { TProject } from "@/project/types";
import { planNudge } from "@/editing/nudge";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

const NTSC = { numerator: 30000, denominator: 1001 };
// One frame at 29.97 fps, in ticks.
const FRAME = 4004;

function setup(scenes: TScene[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: NTSC, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const TITLE = { trackId: "t-text", elementId: "title" };
const startOf = (editor: ReturnType<typeof setup>, id: string) =>
	[...editor.scenes.getActiveScene().tracks.overlay, editor.scenes.getActiveScene().tracks.main]
		.flatMap((track): TimelineElement[] => track.elements).find((element) => element.id === id)?.startTime as number | undefined;

afterEach(() => { EditorCore.reset(); });

test("a nudge moves a clip by exactly one frame, five with Shift, and each press is one Undo", () => {
	const scenes = fixture();
	// The title starts on a frame: frame 60 at 29.97 fps.
	getHost(scenes).tracks.overlay[0].elements[0].startTime = (60 * FRAME) as never;
	const editor = setup(scenes);
	const nudge = (frames: number) => {
		const plan = planNudge({ tracks: editor.scenes.getActiveScene().tracks, selected: [TITLE], frames, fps: NTSC });
		if (!plan || !("moves" in plan)) throw new Error(`no move: ${JSON.stringify(plan)}`);
		editor.timeline.moveElements({ moves: plan.moves });
	};
	nudge(1);
	expect(startOf(editor, "title")).toBe(61 * FRAME);
	nudge(5);
	expect(startOf(editor, "title")).toBe(66 * FRAME);
	nudge(-1);
	expect(startOf(editor, "title")).toBe(65 * FRAME);
	editor.command.undo();
	expect(startOf(editor, "title")).toBe(66 * FRAME);
	editor.command.undo();
	expect(startOf(editor, "title")).toBe(61 * FRAME);
	editor.command.undo();
	expect(startOf(editor, "title")).toBe(60 * FRAME);
});

test("a clip off the frame grid lands on the next frame, not one frame's ticks further", () => {
	const scenes = fixture();
	const editor = setup(scenes);
	// The title starts at 2 s: between frames 59 and 60 at 29.97 fps.
	const plan = planNudge({ tracks: editor.scenes.getActiveScene().tracks, selected: [TITLE], frames: 1, fps: NTSC });
	expect(plan && "moves" in plan ? Number(plan.moves[0].newStartTime) : null).toBe(61 * FRAME);
});

test("locked clips, a clip in the way, and the start of the timeline stop a nudge", () => {
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.overlay[0].elements.push(video("next", 5, 1) as never);
	host.tracks.overlay[0].elements[0].startTime = t(2);
	host.tracks.overlay[1].locked = true;
	const tracks = host.tracks;
	// The title ends at 5 s, where the next clip starts.
	expect(planNudge({ tracks, selected: [TITLE], frames: 1, fps: NTSC })).toEqual({ blocked: true });
	expect(planNudge({ tracks, selected: [TITLE, { trackId: "t-gfx", elementId: "box" }], frames: -1, fps: NTSC })).toEqual({ locked: 1 });
	host.tracks.overlay[0].elements[0].startTime = t(0);
	expect(planNudge({ tracks, selected: [TITLE], frames: -1, fps: NTSC })).toBeNull();
	expect(planNudge({ tracks, selected: [], frames: 1, fps: NTSC })).toBeNull();
});

test("every selected clip moves by the same amount, on any track", () => {
	const scenes = fixture();
	const host = getHost(scenes);
	const editor = setup(scenes);
	const plan = planNudge({ tracks: host.tracks, selected: [TITLE, { trackId: "t-music", elementId: "music" }], frames: 5, fps: NTSC });
	expect(plan && "moves" in plan && plan.moves.map(({ elementId }) => elementId).sort()).toEqual(["music", "title"]);
	editor.timeline.moveElements({ moves: plan && "moves" in plan ? plan.moves : [] });
	expect(editor.scenes.getActiveScene().tracks.audio[0].elements[0].startTime - t(1.5)).toBe(
		editor.scenes.getActiveScene().tracks.overlay[0].elements[0].startTime - t(2));
});
