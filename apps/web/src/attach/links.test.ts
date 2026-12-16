import { afterEach, describe, expect, mock, test } from "bun:test";
import { splitAnimationsAtTime, upsertPathKeyframe } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { allElements, allTracks, fixture, rect, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { copyMix } from "@/timeline/mixes";
import { poseAt } from "./follow";
import { followAttached } from "./links";
import { POSE_KEYS } from "./pose";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
afterEach(() => EditorCore.reset());

const keys = (path: string, values: [number, number][], animations?: ElementAnimations) => values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
	animations: all, propertyPath: path, time: t(seconds), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear",
}), animations);

/** A box that moves and turns for four seconds, and two clips attached to it at one second. */
function setup({ attach = true } = {}) {
	const box = { ...rect("box", 0, 8), params: { "transform.positionX": 20 }, animations: keys("transform.rotate", [[0, 0], [4, 90]], keys("transform.positionX", [[0, 0], [4, 400]])) };
	const title = { ...text("title", 1, 5), params: { content: "title", "transform.positionX": 100, "transform.positionY": -40 } };
	const badge = { ...video("badge", 0, 8), params: { "transform.positionY": 60 } };
	const scenes = [scene("main", {
		...fixture()[0].tracks,
		overlay: [
			{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [title] },
			{ id: "t-badge", name: "Badge", type: "video", muted: false, hidden: false, elements: [badge] },
			{ id: "t-gfx", name: "Graphic", type: "graphic", hidden: false, elements: [box] },
		],
	})];
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	if (attach) editor.timeline.attachElements({ elements: FOLLOWERS, to: "box", time: t(1) });
	return editor;
}
const TITLE = { trackId: "t-text", elementId: "title" }, BADGE = { trackId: "t-badge", elementId: "badge" }, BOX = { trackId: "t-gfx", elementId: "box" };
const FOLLOWERS = [TITLE, BADGE];
type Editor = ReturnType<typeof setup>;
const tracksOf = (editor: Editor): SceneTracks => editor.scenes.getActiveScene().tracks;
const clip = (tracks: SceneTracks, id: string): TimelineElement => allElements(allTracks(tracks)).find((element) => element.id === id)!;
const seen = (tracks: SceneTracks, id: string, seconds: number[]) => seconds.map((at) => poseAt(clip(tracks, id), tracks, t(at), false));
const near = (now: ReturnType<typeof seen>, was: ReturnType<typeof seen>) => now.forEach((pose, i) => { for (const key of POSE_KEYS) expect(Math.abs(pose[key] - was[i][key])).toBeLessThan(0.11); });
const keyCount = (element: TimelineElement) => Object.values(element.animations ?? {}).reduce((sum, channel) => sum + ((channel as { keys?: unknown[] }).keys?.length ?? 0), 0);
const TIMES = [1, 2.2, 3.5, 5, 5.9];

describe("clips attached to another", () => {
	test("stay where they are at that moment, and then go and turn with it: no keyframe of their own", () => {
		const editor = setup({ attach: false });
		const before = seen(tracksOf(editor), "title", [1]);
		expect(editor.timeline.attachElements({ elements: FOLLOWERS, to: "box", time: t(1) })).toEqual({ attached: FOLLOWERS, failed: [] });
		const tracks = tracksOf(editor);
		near(seen(tracks, "title", [1]), before);
		expect(clip(tracks, "title").params).toMatchObject({ "transform.positionX": 100, "transform.positionY": -40 });
		// Three seconds on, the box is 300 further and has turned 67.5 degrees.
		const [from, to] = seen(tracks, "box", [1, 4]);
		const [there] = seen(tracks, "title", [4]);
		expect(there.rotate).toBeCloseTo(to.rotate - from.rotate, 6);
		expect(Math.hypot(there.x - to.x, there.y - to.y)).toBeCloseTo(Math.hypot(100 - from.x, -40 - from.y), 6);
		expect([keyCount(clip(tracks, "title")), keyCount(clip(tracks, "badge"))]).toEqual([0, 0]);
		editor.command.undo();
		expect(clip(tracksOf(editor), "title").attachedTo).toBeUndefined();
	});

	test("a loop, a clip without a place and one shrunk to nothing are refused, with the reason", () => {
		const editor = setup();
		const why = (elements: { trackId: string; elementId: string }[], to: string) => editor.timeline.attachElements({ elements, to, time: t(1) }).failed.map((failure) => failure.why);
		expect(why([BOX], "title")).toEqual(["loop"]);
		expect(why([BOX], "box")).toEqual(["loop"]);
		expect(why([{ trackId: "t-music", elementId: "music" }], "box")).toEqual(["noPlace"]);
		editor.timeline.attachElements({ elements: [BADGE], to: "title", time: t(1) });
		expect(why([BOX], "badge")).toEqual(["loop"]);
		editor.timeline.updateElements({ updates: [{ ...TITLE, patch: { params: { ...clip(tracksOf(editor), "title").params, "transform.scaleX": 0 } } }] });
		editor.timeline.detachElements({ elements: [BADGE], time: t(1) });
		expect(why([BADGE], "title")).toEqual(["tooSmall"]);
	});

	test("one let go stays where it is at that moment; the other still follows", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", [3]);
		editor.timeline.detachElements({ elements: [TITLE], time: t(3) });
		const tracks = tracksOf(editor);
		near(seen(tracks, "title", [3, 1, 5]), [was[0], was[0], was[0]]);
		expect([clip(tracks, "title").attachedTo, clip(tracks, "badge").attachedTo?.to]).toEqual([undefined, ["box"]]);
		editor.command.undo();
		expect(clip(tracksOf(editor), "title").attachedTo?.to).toEqual(["box"]);
	});

	test("attached to something else, it stays where it is there too", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", [3]);
		editor.timeline.attachElements({ elements: [TITLE], to: "badge", time: t(3) });
		near(seen(tracksOf(editor), "title", [3]), was);
	});
});

describe("when what they follow", () => {
	test("is split, they follow its pieces; when one goes, what is left of it; when all go, they keep their way", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", TIMES);
		const [right] = editor.timeline.splitElements({ elements: [BOX], splitTime: t(3) });
		near(seen(tracksOf(editor), "title", TIMES), was);
		expect(clip(tracksOf(editor), "title").attachedTo?.to).toEqual(["box", right.elementId]);
		editor.timeline.deleteElements({ elements: [BOX] });
		expect(clip(tracksOf(editor), "title").attachedTo?.to).toEqual([right.elementId]);
		near(seen(tracksOf(editor), "title", [3.5, 5]), [was[2], was[3]]);
		editor.command.undo();
		editor.timeline.deleteElements({ elements: [BOX, right] });
		expect(clip(tracksOf(editor), "title").attachedTo).toBeUndefined();
		near(seen(tracksOf(editor), "title", TIMES), was);
		editor.command.undo();
		expect(clip(tracksOf(editor), "title").attachedTo?.to).toEqual(["box", right.elementId]);
	});

	test("goes and ripple moves the rest, they look at each moment of theirs as before", () => {
		const editor = setup();
		editor.timeline.updateElements({ updates: [{ ...TITLE, patch: { startTime: t(8), duration: t(2) } }] });
		const was = seen(tracksOf(editor), "title", [8, 9]);
		editor.command.isRippleEnabled = true;
		editor.timeline.deleteElements({ elements: [BOX, BADGE] });
		const { startTime } = clip(tracksOf(editor), "title");
		near(seen(tracksOf(editor), "title", [startTime / t(1), startTime / t(1) + 1]), was);
	});
});

describe("in one edit of several clips alike", () => {
	const spread = (id: string, letter: string, x: number, attached: boolean) => ({ ...rect(id, 0, 8), name: id, params: { "transform.positionX": x }, ...(attached && { attachedTo: { to: ["box"], rest: { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 } } }), track: `t-${letter}` });
	/** The moving box on the last track, with clips of the same kind on tracks over it. */
	const stack = (...clips: (ReturnType<typeof spread> & { animations?: ElementAnimations })[]): SceneTracks => ({
		...fixture()[0].tracks,
		overlay: clips.map(({ track, ...element }) => ({ id: track, name: track, type: "graphic", hidden: false, elements: [element] })) as never,
	});
	const box = { ...spread("box", "box", 0, false), animations: keys("transform.positionX", [[0, 0], [8, 800]]) };
	/** Both parts of a clip cut in two at `at` seconds. */
	const cut = (tracks: SceneTracks, ids: string[], at: number): SceneTracks => ({ ...tracks, overlay: tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).flatMap((element) => {
		if (!ids.includes(element.id)) return [element];
		const parts = splitAnimationsAtTime({ animations: element.animations, splitTime: t(at) });
		return [{ ...element, duration: t(at), trimEnd: t(8 - at), animations: parts.leftAnimations }, { ...element, id: `${element.id}-2`, startTime: t(at), duration: t(8 - at), trimStart: t(at), animations: parts.rightAnimations }];
	}) })) as never });

	test("a piece is followed by what followed its own clip, not by what followed another", () => {
		const before = stack(spread("pic", "pic", 20, true), spread("other", "other", 300, false), box);
		const after = followAttached({ before, after: cut(before, ["box", "other"], 5) });
		expect(clip(after, "pic").attachedTo?.to).toEqual(["box", "box-2"]);
	});

	test("a piece whose clip to follow went keeps its own way, not that of another clip attached to the same", () => {
		const before = stack({ ...spread("other", "other", -400, true), startTime: t(1), duration: t(7) }, spread("pic", "pic", 20, true), box);
		const split = cut(before, ["pic"], 5);
		const after = followAttached({ before, after: { ...split, overlay: split.overlay.filter(({ id }) => id !== "t-box") } });
		expect([5.2, 7].map((at) => Math.round(poseAt(clip(after, "pic-2"), after, t(at), false).x))).toEqual([540, 720]);
	});
});

test("attached or let go with the playhead elsewhere, a clip is where it was when it starts", () => {
	const editor = setup({ attach: false });
	editor.timeline.updateElements({ updates: [{ ...TITLE, patch: { startTime: t(3), duration: t(2) } }] });
	const was = seen(tracksOf(editor), "title", [3]);
	editor.playback.seek({ time: t(0) });
	editor.timeline.attachElements({ elements: [TITLE], to: "box" });
	near(seen(tracksOf(editor), "title", [3]), was);
	const end = seen(tracksOf(editor), "title", [3]);
	editor.timeline.detachElements({ elements: [TITLE] });
	near(seen(tracksOf(editor), "title", [3]), end);
});

describe("copies", () => {
	test("made together are attached to each other; one alone follows the same clip", () => {
		const editor = setup();
		const made = editor.timeline.duplicateElements({ elements: [TITLE, BOX] }).map(({ elementId }) => clip(tracksOf(editor), elementId));
		const box = made.find(({ type }) => type === "graphic")!;
		expect(made.find(({ type }) => type === "text")?.attachedTo?.to).toEqual([box.id]);
		const [alone] = editor.timeline.duplicateElements({ elements: [BADGE] });
		expect(clip(tracksOf(editor), alone.elementId).attachedTo?.to).toEqual(["box"]);
	});

	test("pasted where that clip is not are where they were seen", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", [1, 2.2, 5]);
		editor.selection.setSelectedElements({ elements: [TITLE] });
		editor.clipboard.copy();
		editor.clipboard.paste({ time: t(1) });
		const pasted = () => allElements(allTracks(tracksOf(editor))).find(({ type, id }) => type === "text" && id !== "title")!;
		expect(pasted().attachedTo?.to).toEqual(["box"]);
		editor.command.undo();
		editor.timeline.deleteElements({ elements: [BOX, TITLE] });
		editor.clipboard.paste({ time: t(1) });
		expect(pasted().attachedTo).toBeUndefined();
		near(seen(tracksOf(editor), pasted().id, [1, 2.2, 5]), was);
	});

	test("a Mix made from this one has links between its own clips, transitions too", () => {
		const editor = setup();
		const source = editor.scenes.getActiveScene();
		const part = { ...video("part", 0, 1), transitionOf: "badge" };
		const tracks = { ...source.tracks, overlay: [{ id: "t-part", name: "", type: "video" as const, muted: false, hidden: false, elements: [part] }, ...source.tracks.overlay] };
		const { mix } = copyMix({ scenes: [source], source: { ...source, tracks }, name: "Short" });
		const id = (track: number) => mix.tracks.overlay[track].elements[0].id;
		expect(mix.tracks.overlay[1].elements[0].attachedTo?.to).toEqual([id(3)]);
		expect(mix.tracks.overlay[0].elements[0].transitionOf).toBe(id(2));
	});
});

describe("a compound clip", () => {
	test("of both keeps the link inside it, and gives it back", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", TIMES);
		const { compound, sceneId } = editor.timeline.createCompound({ elements: [TITLE, BADGE, BOX] });
		const inside = editor.scenes.getScenes().find(({ id }) => id === sceneId)!;
		expect(clip(inside.tracks, "title").attachedTo?.to).toEqual(["box"]);
		editor.timeline.ungroupCompound(compound);
		expect(clip(tracksOf(editor), "title").attachedTo?.to).toEqual(["box"]);
		near(seen(tracksOf(editor), "title", TIMES), was);
	});

	test("of one of them lets it go where it is seen, inside and outside", () => {
		for (const elements of [[TITLE], [BOX]]) {
			EditorCore.reset();
			const editor = setup();
			const was = seen(tracksOf(editor), "title", TIMES);
			const { sceneId } = editor.timeline.createCompound({ elements });
			const inside = editor.scenes.getScenes().find(({ id }) => id === sceneId)!.tracks;
			const outside = tracksOf(editor);
			const tracks = clip(inside, "title") ? inside : outside;
			expect(clip(tracks, "title").attachedTo).toBeUndefined();
			// The compound starts where its first clip does.
			const offset = tracks === inside ? 1 : 0;
			near(seen(tracks, "title", TIMES.map((time) => time - offset)), was);
		}
	});

	test("that is attached itself hands that on to its clips when it is opened, and lets go what followed it", () => {
		const editor = setup({ attach: false });
		const { compound } = editor.timeline.createCompound({ elements: [TITLE] });
		editor.timeline.attachElements({ elements: [compound], to: "box", time: t(1) });
		editor.timeline.attachElements({ elements: [BADGE], to: compound.elementId, time: t(1) });
		const was = seen(tracksOf(editor), "badge", TIMES);
		editor.timeline.ungroupCompound(compound);
		expect(clip(tracksOf(editor), "title").attachedTo?.to).toEqual(["box"]);
		expect(clip(tracksOf(editor), "badge").attachedTo).toBeUndefined();
		near(seen(tracksOf(editor), "badge", TIMES), was);
		expect(allTracks(tracksOf(editor)).length).toBeGreaterThan(0);
	});

	test("made a 3D scene and flat again shows them where they were", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", TIMES);
		const { compound, sceneId } = editor.timeline.putIn3dScene({ elements: [TITLE, BADGE, BOX] });
		const inside = editor.scenes.getScenes().find(({ id }) => id === sceneId)!.tracks;
		expect(clip(inside, "title").attachedTo?.to).toEqual(["box"]);
		near(TIMES.map((at) => poseAt(clip(inside, "title"), inside, t(at), true)), was);
		editor.timeline.ungroupCompound(compound);
		expect(clip(tracksOf(editor), "title").attachedTo).toBeUndefined();
		near(seen(tracksOf(editor), "title", TIMES), was);
	});
});
