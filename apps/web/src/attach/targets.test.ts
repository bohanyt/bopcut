import { afterEach, describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { allElements, allTracks, audio, fixture, rect, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { CONTROLLER_ID } from "./controller";
import { poseAt } from "./follow";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { attachMoment } = await import("./links");
const { attachTargets, clipLabel, followedClip, followersOf, markedControllers, withNewController } = await import("./targets");
afterEach(() => EditorCore.reset());

const canvas = { width: 1920, height: 1080 };
const REST = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 };
const on = (element: TimelineElement, ...to: string[]) => ({ ...element, attachedTo: { to, rest: REST } });
const controller = (id: string, start: number, duration: number) => ({ ...rect(id, start, duration), definitionId: CONTROLLER_ID });
/** A track of its own for each clip, from the top down. */
const stack = (...elements: object[]): SceneTracks => ({
	...fixture()[0].tracks,
	overlay: (elements as TimelineElement[]).map((element) => ({ id: `t-${element.id}`, name: element.id, type: element.type, hidden: false, elements: [element] })) as never,
});
const ids = ({ targets }: ReturnType<typeof attachTargets>) => targets.map(({ id }) => id);

test("attaching counts from the playhead while one of the clips shows there, else from where the first starts", () => {
	const tracks = stack(rect("a", 2, 2), rect("b", 6, 2));
	const at = (playhead: number) => attachMoment({ tracks, ids: ["b", "a"], playhead: t(playhead) });
	expect([0, 3, 5, 7, 8].map(at)).toEqual([2, 3, 2, 7, 2].map((seconds) => t(seconds)));
});

test("a text is called by its first line, another clip by its name", () => {
	const title = text("title", 0, 1);
	expect(clipLabel({ ...title, params: { content: "\n  Big news \nmore" } })).toBe("Big news");
	expect(clipLabel({ ...title, params: { content: " \n" } })).toBe("title");
	expect(clipLabel(rect("box", 0, 1))).toBe("box");
});

describe("what a clip can be attached to", () => {
	test("is what shows then, from the top, controllers first; then the other controllers; never itself, what follows it, what is hidden or has no place", () => {
		const tracks = stack(
			rect("chosen", 0, 8), rect("top", 0, 4), on(rect("follower", 0, 8), "chosen"), on(rect("further", 0, 8), "follower"),
			{ ...rect("hidden", 0, 8), hidden: true }, rect("later", 5, 2), { ...video("part", 0, 2), transitionOf: "top" },
			controller("late-ctrl", 6, 2), controller("ctrl", 0, 4), rect("low", 0, 4),
		);
		tracks.audio = [{ id: "t-a", name: "Audio", type: "audio", muted: false, elements: [audio("song", 0, 8)] }];
		const main = tracks.main.elements.filter(({ startTime, duration }) => startTime <= t(1) && startTime + duration > t(1)).map(({ id }) => id);
		const choices = attachTargets({ tracks, ids: ["chosen"], time: t(1) });
		expect(ids(choices)).toEqual(["ctrl", "top", "low", ...main, "late-ctrl"]);
		expect(choices.current).toBeUndefined();
	});

	test("starts with the clip it is attached to, also when that shows at another time; of several clips only one they share is ticked", () => {
		const tracks = stack(on(rect("a", 0, 8), "far"), on(rect("b", 0, 8), "far"), rect("c", 0, 8), rect("far", 5, 2));
		const both = attachTargets({ tracks, ids: ["a", "b"], time: 0 });
		expect([both.current, ...ids(both).slice(0, 2)]).toEqual(["far", "far", "c"]);
		expect(attachTargets({ tracks, ids: ["a", "c"], time: 0 }).current).toBeUndefined();
	});

	test("is at most eight clips", () => {
		expect(ids(attachTargets({ tracks: stack(...Array.from({ length: 12 }, (_, i) => rect(`r${i}`, 0, 4))), ids: ["r0"], time: 0 }))).toHaveLength(8);
	});
});

test("a clip attached to one that was split goes with the piece shown then, and is one of the followers of both", () => {
	const tracks = stack(on(rect("a", 0, 8), "second", "first"), rect("first", 0, 4), rect("second", 4, 4), { ...on(rect("part", 0, 1), "first"), transitionOf: "a" });
	const a = tracks.overlay[0].elements[0];
	expect([0, 3, 4, 7].map((time) => followedClip(a, tracks, t(time))?.id)).toEqual(["first", "first", "second", "second"]);
	expect(followersOf("first", tracks)).toEqual([{ trackId: "t-a", elementId: "a" }]);
	expect(followersOf("second", tracks)).toEqual([{ trackId: "t-a", elementId: "a" }]);
});

describe("a new controller", () => {
	const box = (id: string, start: number, duration: number, x: number, y: number) =>
		({ ...rect(id, start, duration), params: { "transform.positionX": x, "transform.positionY": y, "transform.scaleX": 0.1, "transform.scaleY": 0.1 } });
	const make = (tracks: SceneTracks, clips: string[], more: { time?: number; space?: boolean } = {}) =>
		withNewController({ tracks, ids: clips, time: t(more.time ?? 0), space: more.space ?? false, canvas, mediaAssets: [], name: "Controller" })!;
	const find = (tracks: SceneTracks, id: string) => allElements(allTracks(tracks)).find((element) => element.id === id)!;

	test("is as long as the clips, in the middle of the box around them, and takes them along without moving them", () => {
		const before = stack(box("a", 1, 3, 100, -50), box("b", 2, 4, 500, 150));
		const { tracks, controller: ref } = make(before, ["a", "b"], { time: 2.5 });
		const made = find(tracks, ref.elementId);
		expect(made).toMatchObject({ name: "Controller", startTime: t(1), duration: t(5), definitionId: CONTROLLER_ID });
		expect([made.params["transform.positionX"], made.params["transform.positionY"]]).toEqual([300, 50]);
		for (const id of ["a", "b"]) {
			expect(find(tracks, id).attachedTo?.to).toEqual([ref.elementId]);
			expect(poseAt(find(tracks, id), tracks, t(2.5), false)).toEqual(poseAt(find(before, id), before, t(2.5), false));
		}
	});

	test("is in the middle of only the clips that show then", () => {
		const { tracks, controller: ref } = make(stack(box("a", 0, 2, 100, 0), box("b", 4, 2, 900, 0)), ["a", "b"], { time: 1 });
		expect(find(tracks, ref.elementId).params["transform.positionX"]).toBe(100);
	});

	test("goes on the top track where it fits there, else on one over the others, under a name of its own", () => {
		const first = make(stack(box("a", 0, 2, 0, 0)), ["a"]);
		expect(first.tracks.overlay).toHaveLength(2);
		const second = make({ ...first.tracks, overlay: [...first.tracks.overlay, ...stack(box("b", 4, 2, 0, 0)).overlay] }, ["b"]);
		expect(second.controller.trackId).toBe(first.controller.trackId);
		expect(second.tracks.overlay[0].elements.map(({ name }) => name)).toEqual(["Controller", "Controller 2"]);
		const locked = { ...first.tracks, overlay: first.tracks.overlay.map((track, i) => (i === 0 ? { ...track, locked: true } : track)) };
		expect(make({ ...locked, overlay: [...locked.overlay, ...stack(box("b", 4, 2, 0, 0)).overlay] }, ["b"]).controller.trackId).not.toBe(first.controller.trackId);
	});

	test("stands in the middle of the clips' places in a 3D scene, depth too", () => {
		const deep = (id: string, x: number, z: number) => ({ ...rect(id, 0, 4), params: { "transform.positionX": x, "transform.positionZ": z } });
		const { tracks, controller: ref } = make(stack(deep("a", 0, 100), deep("b", 200, 500)), ["a", "b"], { space: true });
		expect(find(tracks, ref.elementId).params).toMatchObject({ "transform.positionX": 100, "transform.positionY": 0, "transform.positionZ": 300 });
	});

	test("is not made for sounds", () => {
		const tracks = stack(rect("a", 0, 1));
		tracks.audio = [{ id: "t-a", name: "Audio", type: "audio", muted: false, elements: [audio("song", 0, 8)] }];
		expect(withNewController({ tracks, ids: ["song"], time: t(0), space: false, canvas, mediaAssets: [], name: "Controller" })).toBeNull();
	});

	test("is one Undo step of the editor, and selected then", () => {
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const scenes = [{ ...fixture()[0], tracks: stack(box("a", 0, 2, 40, 0)) }];
		editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: canvas, background: { type: "color", color: "#000" } } } as never });
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		const ref = editor.timeline.attachToNewController({ elements: [{ trackId: "t-a", elementId: "a" }], time: t(0) })!;
		expect(editor.selection.getSelectedElements()).toEqual([ref]);
		expect(find(editor.scenes.getActiveScene().tracks, "a").attachedTo?.to).toEqual([ref.elementId]);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(scenes[0].tracks);
	});
});

test("a controller is marked in the preview while it, or a clip it carries near or far, is selected, and always while a clip is picked", () => {
	const tracks = stack(on(rect("a", 0, 4), "near"), on(controller("near", 0, 4), "far"), controller("far", 0, 4), controller("other", 0, 4), { ...controller("hidden", 0, 4), hidden: true }, controller("later", 5, 1));
	const marked = (selected: string[], all?: boolean) => markedControllers({ tracks, selected, time: t(1), all }).map(({ elementId }) => elementId);
	expect(marked([])).toEqual([]);
	expect(marked(["a"])).toEqual(["near", "far"]);
	expect(marked(["other"])).toEqual(["other"]);
	expect(marked([], true)).toEqual(["near", "far", "other"]);
});
