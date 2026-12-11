import { afterEach, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { TScene, TimelineElement, VideoElement } from "@/timeline";
import { fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import type { Candidate, CandidateGoal } from "@/candidates/candidates";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { pickCandidate, PickError } = await import("./pick-candidate");
const { placedCandidate } = await import("@/candidates/place");

function setup(extra: (host: TScene) => void = () => {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	extra(getHost(scenes));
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
afterEach(() => EditorCore.reset());

const tracks = () => EditorCore.getInstance().scenes.getActiveScene().tracks;
const slot = () => [...tracks().overlay, tracks().main, ...tracks().audio].flatMap((track) =>
	track.elements.filter((element) => element.agentId === "candidate-A03").map((element) => ({ track: track.id, element })));
/** Each file becomes media `m:<path>`, 30 s long (an image has none). */
const load = (async ({ asset }: { asset: { path: string; type: string } }) => {
	return { id: `m:${asset.path}`, type: asset.type, ...(asset.type !== "image" && { duration: 30 }) };
}) as never;
const goal = (candidates: Candidate[], target: CandidateGoal["target"] = { start: 4, duration: 3 }): CandidateGoal =>
	({ goalId: "A03", label: "The bridge", target, proposedAt: "", candidates });
const bridge: Candidate = { id: "c1", title: "Bridge", path: "found/bridge.mp4", type: "video", start: 12, end: 16 };
const wide: Candidate = { id: "c2", title: "Wide", path: "found/wide.mp4", type: "video", start: 2, end: 9 };
const still: Candidate = { id: "c3", title: "Skyline", path: "found/skyline.jpg", type: "image" };
const drums: Candidate = { id: "c4", title: "Drums", path: "found/drums.wav", type: "audio", start: 0, end: 3 };

test("a pick places the candidate's range at the goal's time on a track with room; Undo takes it back", async () => {
	const editor = setup();
	expect(await pickCandidate({ editor, goal: goal([bridge]), candidate: bridge, load })).toEqual({ swapped: false });
	const [{ element }] = slot();
	// 12..15 s of a 30 s file, from 4 s: the goal's 3 s, the rest kept as handles.
	expect(element).toMatchObject({ type: "video", mediaId: "m:found/bridge.mp4", name: "Bridge", startTime: t(4), duration: t(3),
		trimStart: t(12), trimEnd: t(15), sourceDuration: t(30) });
	// The main track plays the background there, so it goes on a new track above.
	expect(tracks().overlay[0].elements.map(({ id }) => id)).toEqual([element.id]);
	expect(editor.playback.getCurrentTime()).toBe(t(4));
	expect(placedCandidate({ goal: goal([bridge, wide]), tracks: tracks(), media: [{ id: "m:found/bridge.mp4", importedFrom: { name: "found/bridge.mp4", size: 1, lastModified: 1 } }] })).toBe("c1");
	editor.command.undo();
	expect(slot()).toEqual([]);
});

test("another pick takes the clip's place and keeps how the person made it look, up to the next clip", async () => {
	const editor = setup((host) => {
		host.tracks.overlay = [{ id: "t-broll", name: "B-roll", type: "video", hidden: false, elements: [
			{ ...(fixture()[0].tracks.main.elements[0] as VideoElement), id: "later", name: "later", startTime: t(9), duration: t(2) },
		] } as never];
	});
	// Without a goal length, a clip plays its range: 7 s from 4 s would run into the clip at 9 s.
	const open = goal([bridge, wide, still], { start: 4, track: "b-roll" });
	await pickCandidate({ editor, goal: open, candidate: bridge, load });
	const first = slot()[0];
	expect(first).toMatchObject({ track: "t-broll", element: { startTime: t(4), duration: t(4) } });
	editor.timeline.updateTracks({ ...tracks(), overlay: tracks().overlay.map((track) => ({ ...track, elements: track.elements.map((element) =>
		element.id === first.element.id ? { ...element, startTime: t(3), isSourceAudioEnabled: false, params: { ...element.params, opacity: 0.5 } } as TimelineElement : element) })) as never });

	expect(await pickCandidate({ editor, goal: open, candidate: wide, load })).toEqual({ swapped: true });
	const [swapped] = slot();
	expect(swapped.track).toBe("t-broll");
	expect(swapped.element).toMatchObject({ id: first.element.id, mediaId: "m:found/wide.mp4", startTime: t(3), duration: t(6),
		trimStart: t(2), trimEnd: t(22), isSourceAudioEnabled: false, params: { opacity: 0.5 } });
	// An image in a video's place: its own look, and no trims.
	await pickCandidate({ editor, goal: open, candidate: still, load });
	expect(slot()[0].element).toMatchObject({ id: first.element.id, type: "image", startTime: t(3), duration: t(5), trimStart: t(0), trimEnd: t(0) });
	expect(slot()[0].element.params.opacity).not.toBe(0.5);
	editor.command.undo();
	editor.command.undo();
	expect(slot()[0].element).toMatchObject({ mediaId: "m:found/bridge.mp4", startTime: t(3) });
});

test("a sound in a picture's place goes on an audio track, as one Undo step", async () => {
	const editor = setup();
	await pickCandidate({ editor, goal: goal([bridge, drums]), candidate: bridge, load });
	await pickCandidate({ editor, goal: goal([bridge, drums]), candidate: drums, load });
	expect(slot()).toEqual([{ track: expect.any(String), element: expect.objectContaining({ type: "audio", mediaId: "m:found/drums.wav", startTime: t(4), duration: t(3) }) }]);
	expect(tracks().audio.some((track) => track.id === slot()[0].track)).toBe(true);
	editor.command.undo();
	expect(slot()[0].element).toMatchObject({ type: "video", mediaId: "m:found/bridge.mp4" });
});

test("the first pick for a script line takes the place of the line's placeholder, in one Undo step", async () => {
	const placeholder = { ...fixture()[0].tracks.overlay[0].elements[0], id: "ph", agentId: "todo-A03", startTime: t(4), duration: t(3) };
	const editor = setup((host) => {
		host.tracks.overlay = [{ id: "t-todo", name: "Placeholders", type: "text", hidden: false, elements: [placeholder] } as never];
		// The line before has its picture, up to where this line starts.
		host.tracks.main.elements = [{ ...(host.tracks.main.elements[0] as VideoElement), duration: t(4) }];
	});
	const line = goal([bridge, wide], { start: 4, duration: 3, track: "Main Track", replaces: "todo-A03" });
	await pickCandidate({ editor, goal: line, candidate: bridge, load });
	expect(slot()).toEqual([{ track: "t-main", element: expect.objectContaining({ startTime: t(4), duration: t(3) }) }]);
	expect(tracks().overlay.some((track) => track.elements.some((element) => element.id === "ph"))).toBe(false);
	// A later pick swaps the clip; there is no placeholder left to take.
	await pickCandidate({ editor, goal: line, candidate: wide, load });
	expect(slot()[0].element).toMatchObject({ mediaId: "m:found/wide.mp4" });
	editor.command.undo();
	editor.command.undo();
	expect(slot()).toEqual([]);
	expect(tracks().overlay.map((track) => track.elements.map((element) => element.id))).toEqual([["ph"]]);
});

test("a clip or a placeholder on a locked track stays: the pick is refused, or goes beside the placeholder", async () => {
	const editor = setup();
	await pickCandidate({ editor, goal: goal([bridge, wide]), candidate: bridge, load });
	const lockTrack = (id: string) => editor.timeline.updateTracks({ ...tracks(),
		overlay: tracks().overlay.map((track) => track.id === id ? { ...track, locked: true } : track) as never });
	lockTrack(slot()[0].track);
	await expect(pickCandidate({ editor, goal: goal([bridge, wide]), candidate: wide, load })).rejects.toEqual(new PickError("locked"));
	expect(slot()[0].element).toMatchObject({ mediaId: "m:found/bridge.mp4" });

	const placeholder = { ...fixture()[0].tracks.overlay[0].elements[0], id: "ph", agentId: "todo-A03", startTime: t(4), duration: t(3) };
	const next = setup((host) => {
		host.tracks.overlay = [{ id: "t-todo", name: "Placeholders", type: "text", hidden: false, locked: true, elements: [placeholder] } as never];
	});
	await pickCandidate({ editor: next, goal: goal([bridge], { start: 4, duration: 3, replaces: "todo-A03" }), candidate: bridge, load });
	expect(slot()).toHaveLength(1);
	expect(tracks().overlay.find((track) => track.id === "t-todo")?.elements.map(({ id }) => id)).toEqual(["ph"]);
});

test("a pick keeps its time: an empty main track would start it at 0, so it goes on a new track", async () => {
	const editor = setup((host) => { host.tracks.main.elements = []; });
	await pickCandidate({ editor, goal: goal([bridge], { start: 4, duration: 3, track: "Main Track" }), candidate: bridge, load });
	const [{ track, element }] = slot();
	expect(track).not.toBe("t-main");
	expect(element.startTime).toBe(t(4));
	expect(tracks().main.elements).toEqual([]);
});

test("a locked pick, or a range past the file's end, places nothing", async () => {
	const editor = setup();
	await pickCandidate({ editor, goal: goal([bridge, wide]), candidate: bridge, load });
	const id = slot()[0].element.id;
	editor.timeline.updateTracks({ ...tracks(), overlay: tracks().overlay.map((track) => ({ ...track, elements: track.elements.map((element) =>
		element.id === id ? { ...element, locked: true } : element) })) as never });
	await expect(pickCandidate({ editor, goal: goal([bridge, wide]), candidate: wide, load })).rejects.toEqual(new PickError("locked"));
	expect(slot()[0].element).toMatchObject({ mediaId: "m:found/bridge.mp4" });
	const late = { ...wide, id: "late", start: 40, end: 45 };
	await expect(pickCandidate({ editor: setup(), goal: goal([late]), candidate: late, load })).rejects.toEqual(new PickError("range"));
});
