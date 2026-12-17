import { afterEach, describe, expect, mock, test } from "bun:test";
import { upsertPathKeyframe } from "@/animation";
import { madeAnimations } from "@/animation/follow";
import { mapKeyValues } from "@/animation/map-key-values";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import { bakeRule, getFollow, getRule, setRule } from "@/animation/rule-edits";
import type { ElementAnimations, PropertyFollow, PropertyRule, ScalarChannel } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { allElements, allTracks, audio, fixture, rect, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { applyTightenPauses } from "@/editing/tighten-pauses";
import { changedHumanFields } from "./human-fields";
import { copyMix } from "./mixes";
import { chainBetween, followersRefitted, followersUpToDate, followFrom, followProperties, propertyValueAt, scenesUpToDate, withFollow, withoutFollow } from "./property-follow";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { showStoredScenes } = await import("@/sync/show-stored-scenes");
const { TracksSnapshotCommand } = await import("@/commands/timeline/tracks-snapshot");
const { BatchCommand } = await import("@/commands/batch-command");
afterEach(() => EditorCore.reset());

const X = "transform.positionX", Y = "transform.positionY", TURN = "transform.rotate", SIZE = "transform.scaleX", OPACITY = "opacity";
const keys = (path: string, values: [number, number][], animations?: ElementAnimations) => values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
	animations: all, propertyPath: path, time: t(seconds), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear",
}), animations);
const ruled = (path: string, rule: PropertyRule, animations?: ElementAnimations) => setRule({ animations, propertyPath: path, rule });

const TITLE = { trackId: "t-text", elementId: "title" }, BADGE = { trackId: "t-badge", elementId: "badge" }, BOX = { trackId: "t-gfx", elementId: "box" };
const REFS: Record<string, { trackId: string; elementId: string }> = { title: TITLE, badge: BADGE, box: BOX };
type Link = Partial<PropertyFollow> & { own?: string };

/** A box from 2 to 10 s, a title from 0 to 12 s and a badge from 1 to 12 s. `links`: what the title and the badge follow. */
function setup({ moves = keys(X, [[0, 0], [4, 400]]), params = {}, links = { title: {} } }: { moves?: ElementAnimations | null; params?: Record<string, number | string>; links?: Record<string, Link> } = {}) {
	const box = { ...rect("box", 2, 8), params: { [X]: 20, ...params }, ...(moves && { animations: moves }) };
	const scenes = [scene("main", {
		...fixture()[0].tracks,
		overlay: [
			{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [{ ...text("title", 0, 12), params: { content: "title", [X]: 100 } }] },
			{ id: "t-badge", name: "Badge", type: "video", muted: false, hidden: false, elements: [video("badge", 1, 11)] },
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
	for (const [id, link] of Object.entries(links)) follow(editor, id, link);
	return editor;
}
type Editor = ReturnType<typeof setup>;
const tracksOf = (editor: Editor): SceneTracks => editor.scenes.getActiveScene().tracks;
const clip = (tracks: SceneTracks, id: string): TimelineElement => allElements(allTracks(tracks)).find((element) => element.id === id)!;
function follow(editor: Editor, id: string, { own = X, to = ["box"], path = own, amount = 1, offset = 0, delay = 0 }: Link = {}) {
	const tracks = tracksOf(editor);
	editor.timeline.updateElements({ updates: [{ ...REFS[id], patch: { animations: withFollow({ tracks, element: clip(tracks, id), path: own, follow: { to, path, amount, offset, delay } }) } }] });
}
const patch = (editor: Editor, id: string, change: Partial<TimelineElement>) => editor.timeline.updateElements({ updates: [{ ...REFS[id], patch: change }] });
const channel = (tracks: SceneTracks, id: string, path = X) => clip(tracks, id).animations?.[path] as ScalarChannel | undefined;
/** What a property is at moments of the timeline, with what its rule does. */
const seen = (tracks: SceneTracks, id: string, seconds: number[], path = X) => seconds.map((at) => {
	const element = clip(tracks, id);
	return resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: path, localTime: t(at) - element.startTime, fallbackValue: (element.params[path] as number | undefined) ?? 0 });
});
const near = (now: number[], was: number[], within = 1e-6) => {
	expect(now.length).toBe(was.length);
	now.forEach((value, index) => expect(Math.abs(value - was[index])).toBeLessThan(within));
};
const TIMES = [2, 3.3, 5, 6, 7.5, 9.9];

describe("a property that follows another clip", () => {
	test("has what that one has at the same moment, so much of it, so far from it and so much later", () => {
		const tracks = tracksOf(setup({ links: { title: {}, badge: { amount: -0.5, offset: 30, delay: 1 } } }));
		near(seen(tracks, "title", TIMES), seen(tracks, "box", TIMES));
		near(seen(tracks, "badge", TIMES.map((at) => at + 1)), seen(tracks, "box", TIMES).map((value) => value * -0.5 + 30));
		expect(getFollow({ animations: clip(tracks, "badge").animations, propertyPath: X })).toEqual({ to: ["box"], path: X, amount: -0.5, offset: 30, delay: 1 });
	});

	test("goes on curves as that one does", () => {
		const curve = { [X]: { keys: [
			{ id: "a", time: t(0), value: 0, segmentToNext: "bezier", tangentMode: "broken", rightHandle: { dt: t(2), dv: 10 } },
			{ id: "b", time: t(4), value: 400, segmentToNext: "linear", tangentMode: "broken", leftHandle: { dt: t(-1), dv: -50 } },
		] } } as ElementAnimations;
		const tracks = tracksOf(setup({ moves: curve, links: { title: { amount: -2, delay: -0.5 } } }));
		const fine = Array.from({ length: 30 }, (_, index) => 2 + index / 5);
		near(seen(tracks, "title", fine.map((at) => at - 0.5)), seen(tracks, "box", fine).map((value) => value * -2), 1e-4);
	});

	test("of one that stands still has its value, and follows when that is typed in", () => {
		const editor = setup({ moves: null, links: { title: { offset: 5 } } });
		expect(channel(tracksOf(editor), "title")).toMatchObject({ keys: [{ time: 0, value: 25 }] });
		patch(editor, "box", { params: { [X]: 70 } });
		expect(seen(tracksOf(editor), "title", [0, 5])).toEqual([75, 75]);
	});

	for (const [name, rule, moves] of [
		["a loop", { kind: "loop", mode: "repeat" }, keys(X, [[0, 0], [1.5, 60]])],
		["a loop back and forth", { kind: "loop", mode: "mirror" }, keys(X, [[0.5, 0], [2, 60]])],
		["a spring", { kind: "spring", past: 0.4, settle: 0.45 }, keys(X, [[1, 0], [1.3, 60]])],
		["a wiggle", { kind: "wiggle", amount: 40, perSecond: 2, seed: 7, shift: t(1.2) }, undefined],
		["a wiggle over keyframes", { kind: "wiggle", amount: 40, perSecond: 2, seed: 7 }, keys(X, [[0, 0], [4, 400]])],
		["a sway", { kind: "sway", amount: 40, seconds: 1.7, shift: t(0.3) }, undefined],
	] as [string, PropertyRule, ElementAnimations | undefined][]) {
		test(`of one that has ${name} moves as it does, also the other way round`, () => {
			const tracks = tracksOf(setup({ moves: ruled(X, rule, moves), links: { title: { amount: 1.5, offset: 12, delay: 0.4 }, badge: { amount: -1 } } }));
			near(seen(tracks, "title", TIMES.map((at) => at + 0.4)), seen(tracks, "box", TIMES).map((value) => value * 1.5 + 12), 1e-3);
			near(seen(tracks, "badge", TIMES), seen(tracks, "box", TIMES).map((value) => -value), 1e-3);
		});
	}

	test("of a size below 0 that sways grows when that one grows", () => {
		const sway = ruled(SIZE, { kind: "sway", amount: 0.2, seconds: 2 });
		const tracks = tracksOf(setup({ moves: sway, params: { [SIZE]: -1 }, links: { title: { own: SIZE }, badge: { own: SIZE, amount: -1 } } }));
		near(seen(tracks, "title", TIMES, SIZE), seen(tracks, "box", TIMES, SIZE), 1e-4);
		near(seen(tracks, "badge", TIMES, SIZE), seen(tracks, "box", TIMES, SIZE).map((value) => -value), 1e-4);
	});

	test("can follow one that follows another itself, whichever clip is first on the tracks", () => {
		for (const [near1, far] of [["title", "badge"], ["badge", "title"]]) {
			EditorCore.reset();
			const editor = setup({ moves: ruled(X, { kind: "wiggle", amount: 10, perSecond: 3, seed: 2 }, keys(X, [[0, 0], [4, 400]])), links: { [near1]: { delay: 0.5 }, [far]: { to: [near1], amount: 2, delay: 0.5 } } });
			const same = () => near(seen(tracksOf(editor), far, TIMES.map((at) => at + 1)), seen(tracksOf(editor), "box", TIMES).map((value) => value * 2), 1e-3);
			same();
			patch(editor, "box", { animations: keys(X, [[1, 50], [2, -300]]) });
			same();
			expect(getRule({ animations: clip(tracksOf(editor), far).animations, propertyPath: X })).toBeUndefined();
		}
	});

	test("never goes past its own limits, and is back on the way when the other is", () => {
		const tracks = tracksOf(setup({ moves: keys(X, [[0, 0], [4, 4]]), links: { title: { own: OPACITY, path: X } } }));
		near(seen(tracks, "title", [2, 2.5, 3, 4, 6], OPACITY), [0, 0.5, 1, 1, 1]);
	});

	test("its other properties, and a clip's own movement, stay as they are", () => {
		const editor = setup();
		patch(editor, "title", { animations: keys(Y, [[0, 0], [1, 10]], clip(tracksOf(editor), "title").animations) });
		const was = channel(tracksOf(editor), "title", Y);
		patch(editor, "box", { animations: keys(X, [[0, 9], [1, 10]]) });
		expect(channel(tracksOf(editor), "title", Y)).toBe(was!);
		expect(seen(tracksOf(editor), "title", [2, 3])).toEqual([9, 10]);
	});
});

describe("when the clip it follows", () => {
	test("is moved, trimmed or changed in speed, it goes with it, and one Undo brings both back", () => {
		const editor = setup();
		const before = channel(tracksOf(editor), "title");
		const changes: (() => void)[] = [
			() => patch(editor, "box", { startTime: t(3.5) }),
			() => editor.timeline.updateElements({ updates: [{ ...BOX, patch: { startTime: t(4), trimStart: t(2), duration: t(6), animations: keys(X, [[0, 200], [2, 400]]) } }] }),
			() => patch(editor, "box", { animations: keys(X, [[0, 0], [2, 400]]) }),
		];
		for (const change of changes) {
			change();
			const tracks = tracksOf(editor);
			const { startTime } = clip(tracks, "box");
			const times = [0, 1, 2, 3].map((at) => startTime / t(1) + at);
			near(seen(tracks, "title", times), seen(tracks, "box", times));
			editor.command.undo();
			expect(channel(tracksOf(editor), "title")).toEqual(before!);
		}
	});

	test("is split, it follows both pieces; when one goes, what is left; when both go, its movement is its own", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", TIMES);
		const [right] = editor.timeline.splitElements({ elements: [BOX], splitTime: t(4) });
		near(seen(tracksOf(editor), "title", TIMES), was);
		expect(channel(tracksOf(editor), "title")?.follow?.to).toEqual(["box", right.elementId]);
		editor.timeline.deleteElements({ elements: [BOX] });
		expect(channel(tracksOf(editor), "title")?.follow?.to).toEqual([right.elementId]);
		near(seen(tracksOf(editor), "title", [5, 6]), was.slice(2, 4));
		editor.command.undo();
		editor.timeline.deleteElements({ elements: [BOX, right] });
		expect(channel(tracksOf(editor), "title")?.follow).toBeUndefined();
		near(seen(tracksOf(editor), "title", TIMES), was);
		editor.command.undo();
		expect(channel(tracksOf(editor), "title")?.follow?.to).toEqual(["box", right.elementId]);
		editor.command.redo();
		expect(channel(tracksOf(editor), "title")?.follow).toBeUndefined();
	});

	for (const rule of [undefined, { kind: "wiggle", amount: 30, perSecond: 2, seed: 4 }, { kind: "sway", amount: 30, seconds: 2 }, { kind: "loop", mode: "repeat" }] as (PropertyRule | undefined)[]) {
		test(`is split and one piece is changed, each piece counts for its own time (${rule?.kind ?? "keyframes"})`, () => {
			const editor = setup({ moves: rule ? ruled(X, rule, keys(X, [[0, 0], [1.4, 140]])) : keys(X, [[0, 0], [6, 600]]), links: { title: { amount: 2, offset: 10, delay: 0.5 } } });
			const [right] = editor.timeline.splitElements({ elements: [BOX], splitTime: t(5) });
			editor.timeline.updateElements({ updates: [{ ...right, patch: { animations: mapKeyValues({ animations: clip(tracksOf(editor), right.elementId).animations, propertyPath: X, map: (value) => value + 50 }) } }] });
			const tracks = tracksOf(editor);
			near(seen(tracks, "title", [2, 2.7, 3.4, 4.1, 4.9].map((at) => at + 0.5)), seen(tracks, "box", [2, 2.7, 3.4, 4.1, 4.9]).map((value) => value * 2 + 10), 0.5);
			near(seen(tracks, "title", [5.1, 6, 7.7, 8.8, 9.9].map((at) => at + 0.5)), seen(tracks, right.elementId, [5.1, 6, 7.7, 8.8, 9.9]).map((value) => value * 2 + 10), 0.5);
			// Worked out again it is the same, to the object.
			expect(followersUpToDate(tracks)).toBe(tracks);
		});
	}

	test("has a piece moved away, the pieces count in the order they play", () => {
		const editor = setup({ links: { title: {} } });
		const [right] = editor.timeline.splitElements({ elements: [BOX], splitTime: t(4) });
		patch(editor, "box", { startTime: t(10) });
		const tracks = tracksOf(editor);
		near(seen(tracks, "title", [4, 5, 6, 9.9]), seen(tracks, right.elementId, [4, 5, 6, 9.9]));
		near(seen(tracks, "title", [10, 11, 11.9]), seen(tracks, "box", [10, 11, 11.9]));
	});

	test("loses the effect it follows, its movement is its own", () => {
		const path = "effects.e1.params.intensity";
		const editor = setup({ moves: null });
		editor.timeline.updateElements({ updates: [{ ...BOX, patch: { effects: [{ id: "e1", type: "blur", params: { intensity: 20 }, enabled: true }], animations: keys(path, [[0, 0], [4, 40]]) } as never }] });
		follow(editor, "title", { path });
		near(seen(tracksOf(editor), "title", [2, 4, 6]), [0, 20, 40]);
		editor.timeline.updateElements({ updates: [{ ...BOX, patch: { effects: [], animations: undefined } as never }] });
		expect(channel(tracksOf(editor), "title")?.follow).toBeUndefined();
		near(seen(tracksOf(editor), "title", [2, 4, 6]), [0, 20, 40]);
	});

	test("goes, and it went past its own limits, it stays within them", () => {
		const editor = setup({ moves: keys(X, [[0, 0], [4, 4]]), links: { title: { own: OPACITY, path: X } } });
		const was = seen(tracksOf(editor), "title", TIMES, OPACITY);
		editor.timeline.deleteElements({ elements: [BOX] });
		expect(channel(tracksOf(editor), "title", OPACITY)?.follow).toBeUndefined();
		near(seen(tracksOf(editor), "title", TIMES, OPACITY), was, 1e-3);
		for (const { value } of channel(tracksOf(editor), "title", OPACITY)!.keys) expect(value).toBeLessThanOrEqual(1);
	});

	test("goes with a wiggle, the wiggle stays", () => {
		const editor = setup({ moves: ruled(X, { kind: "wiggle", amount: 10, perSecond: 2, seed: 1 }) });
		const was = seen(tracksOf(editor), "title", TIMES);
		editor.timeline.deleteElements({ elements: [BOX] });
		expect(getRule({ animations: clip(tracksOf(editor), "title").animations, propertyPath: X })?.kind).toBe("wiggle");
		near(seen(tracksOf(editor), "title", TIMES), was);
	});

	test("is being dragged, it moves along in the picture, without a change of its own", () => {
		const editor = setup({ moves: null, links: { title: { offset: 5 } } });
		const stored = tracksOf(editor);
		editor.timeline.previewElements({ updates: [{ ...BOX, updates: { params: { [X]: 300 } } }] });
		const shown = editor.timeline.getPreviewTracks()!;
		expect(seen(shown, "title", [3])).toEqual([305]);
		expect(tracksOf(editor)).toBe(stored);
		editor.timeline.commitPreview();
		expect(seen(tracksOf(editor), "title", [3])).toEqual([305]);
		expect(changedHumanFields(clip(stored, "title"), clip(tracksOf(editor), "title"))).toEqual([]);
		editor.command.undo();
		expect(tracksOf(editor)).toEqual(stored);
	});
});

describe("the clip that follows", () => {
	test("trimmed, split or moved alone has what the other has at that moment", () => {
		const editor = setup({ links: { title: { delay: 0.5 } } });
		const same = (id: string, times: number[]) => near(seen(tracksOf(editor), id, times), seen(tracksOf(editor), "box", times.map((at) => at - 0.5)));
		const [right] = editor.timeline.splitElements({ elements: [TITLE], splitTime: t(5) });
		same("title", [3, 4, 4.9]);
		same(right.elementId, [5, 6, 8]);
		patch(editor, "title", { startTime: t(2.5), duration: t(2) });
		same("title", [3, 4, 4.4]);
	});

	test("typed in or dragged changes how far it is from the other, not its keyframes", () => {
		const editor = setup();
		const animations = upsertPathKeyframe({ animations: clip(tracksOf(editor), "title").animations, propertyPath: X, time: t(4), value: 260, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear" });
		patch(editor, "title", { animations });
		expect(channel(tracksOf(editor), "title")).toMatchObject({ follow: { amount: 1, offset: 60 }, keys: [{ value: 60 }, { value: 460 }] });
		patch(editor, "title", { animations: mapKeyValues({ animations, propertyPath: X, map: (value) => value * 2, slope: () => 2 }) });
		expect(channel(tracksOf(editor), "title")).toMatchObject({ follow: { amount: 2, offset: 120 }, keys: [{ value: 120 }, { value: 920 }] });
	});

	test("changed together with the other does not go twice as far", () => {
		for (const moves of [keys(X, [[0, 0], [4, 400]]), null]) {
			EditorCore.reset();
			const editor = setup({ moves, links: { title: { amount: 2, offset: 10 } } });
			const tracks = tracksOf(editor);
			const by = (id: string) => mapKeyValues({ animations: clip(tracks, id).animations, propertyPath: X, map: (value) => value + 30 });
			const was = seen(tracks, "title", TIMES);
			editor.timeline.updateElements({ updates: [{ ...TITLE, patch: { animations: by("title") } }, { ...BOX, patch: moves ? { animations: by("box") } : { params: { [X]: 50 } } }] });
			near(seen(tracksOf(editor), "title", TIMES), was.map((value) => value + 30));
			expect(channel(tracksOf(editor), "title")?.follow).toMatchObject({ amount: 2, offset: -20 });
		}
	});

	test("locked, still follows", () => {
		const editor = setup();
		patch(editor, "title", { locked: true } as never);
		patch(editor, "box", { animations: keys(X, [[0, 7], [1, 8]]) });
		expect(seen(tracksOf(editor), "title", [2, 3])).toEqual([7, 8]);
	});

	test("is not worked out again, and stays the same object, after an edit of something else", () => {
		const editor = setup({ links: { title: {}, badge: { own: TURN, path: X } } });
		const [title, badge] = ["title", "badge"].map((id) => clip(tracksOf(editor), id));
		patch(editor, "box", { params: { [X]: 20, [Y]: 8 } });
		expect(clip(tracksOf(editor), "title")).toBe(title);
		expect(clip(tracksOf(editor), "badge")).toBe(badge);
		const tracks = tracksOf(editor);
		expect(followProperties({ before: tracks, after: tracks })).toBe(tracks);
		expect(followersUpToDate(tracks)).toBe(tracks);
	});

	test("shows keyframes of its own again once it has them written out, or is let go", () => {
		const editor = setup({ moves: ruled(X, { kind: "loop", mode: "repeat" }, keys(X, [[0, 0], [1.5, 60]])) });
		const tracks = tracksOf(editor), title = clip(tracks, "title");
		const was = seen(tracks, "title", TIMES);
		const baked = bakeRule({ animations: title.animations, propertyPath: X, value: 0, limits: undefined, duration: title.duration });
		patch(editor, "title", { animations: baked });
		expect(channel(tracksOf(editor), "title")).not.toHaveProperty("follow");
		expect(channel(tracksOf(editor), "title")).not.toHaveProperty("rule");
		near(seen(tracksOf(editor), "title", TIMES), was, 0.5);
		const free = withoutFollow(title, X, t(2.75));
		expect(free.animations?.[X]).toBeUndefined();
		expect(free.params[X]).toBeCloseTo(propertyValueAt(title, X, t(2.75))!, 6);
	});
});

test("a tool that puts in whole tracks, such as Tighten pauses, takes it along too, in one Undo step", () => {
	for (const batched of [false, true]) {
		const editor = setup({ links: { title: { offset: 5 } } });
		const was = tracksOf(editor);
		near(seen(was, "title", [4]), [205]);
		// From 3 to 4 s is cut out of the box: it goes on from 100 to 200 at once.
		const after = applyTightenPauses(was, { cuts: [{ ...BOX, start: t(3), end: t(4) }] } as never, () => "later");
		const command = new TracksSnapshotCommand({ before: was, after, ripples: false });
		editor.command.execute({ command: batched ? new BatchCommand([command]) : command });
		const cut = () => {
			expect(getFollow({ animations: clip(tracksOf(editor), "title").animations, propertyPath: X })?.to).toEqual(["box", "later"]);
			near(seen(tracksOf(editor), "title", [2.5, 3.5, 5]), [55, 255, 405]);
		};
		cut();
		editor.command.undo();
		expect(tracksOf(editor)).toBe(was);
		editor.command.redo();
		cut();
		EditorCore.reset();
	}
});

test("where only the clip it follows came in, from another tab or another version, it goes along", () => {
	const editor = setup();
	const moved = (scenes: ReturnType<Editor["scenes"]["getScenes"]>) => scenes.map((one) => ({ ...one, tracks: { ...one.tracks, overlay: one.tracks.overlay.map((track) => ({
		...track, elements: (track.elements as TimelineElement[]).map((element) => (element.id === "box" ? { ...element, animations: keys(X, [[0, 7], [1, 8]]) } : element)),
	})) as never } }));
	const stored = moved(editor.scenes.getScenes());
	expect(seen(stored[0].tracks, "title", [2, 3])).toEqual([0, 100]);
	showStoredScenes({ editor, scenes: stored });
	expect(seen(tracksOf(editor), "title", [2, 3])).toEqual([7, 8]);
	const scenes = editor.scenes.getScenes();
	editor.scenes.initializeScenes({ scenes: stored, currentSceneId: "main" });
	expect(seen(tracksOf(editor), "title", [2, 3])).toEqual([7, 8]);
	// As it is: nothing is made anew.
	expect(scenesUpToDate(scenes)).toBe(scenes);
});

test("a step taken back after another tab changed the clip it follows leaves it with that one", () => {
	const editor = setup();
	patch(editor, "box", { animations: keys(X, [[0, 50], [1, 60]]) });
	// Another tab sets how far it is from the box; only this tab's own step is undone.
	const scenes = editor.scenes.getScenes().map((one) => ({ ...one, tracks: followersUpToDate({ ...one.tracks, overlay: one.tracks.overlay.map((track) => ({
		...track, elements: (track.elements as TimelineElement[]).map((element) => (element.id === "title" ? { ...element, animations: mapKeyValues({ animations: element.animations, propertyPath: X, map: (value) => value + 5 }) } : element)),
	})) as never }) }));
	showStoredScenes({ editor, scenes });
	editor.command.noteExternalChange();
	expect(seen(tracksOf(editor), "title", [2, 3])).toEqual([55, 65]);
	editor.command.undo();
	expect(seen(tracksOf(editor), "box", [2, 6])).toEqual([0, 400]);
	expect(seen(tracksOf(editor), "title", [2, 6])).toEqual([5, 405]);
});

describe("what it starts from", () => {
	test("the distance, or for a size the proportion, at a moment of the timeline", () => {
		const tracks = tracksOf(setup({ moves: keys(X, [[0, 0], [4, 400]], keys(SIZE, [[0, 0.5], [4, 2]])), links: {} }));
		const from = (path: string, time: number, amount?: number) => followFrom({ element: clip(tracks, "title"), path, followed: clip(tracks, "box"), followedPath: path, time: t(time), amount });
		expect(from(X, 4)).toEqual({ amount: 1, offset: -100 });
		expect(from(X, 4, -1)).toEqual({ amount: -1, offset: 300 });
		expect(from(SIZE, 6)).toEqual({ amount: 0.5, offset: 0 });
	});

	test("a circle is found by clip and by property", () => {
		const editor = setup({ links: { title: {}, badge: { to: ["title"] } } });
		const chain = (from: string, to: string, path = X) => chainBetween({ tracks: tracksOf(editor), from: { id: from, path }, to: { id: to, path } });
		expect(chain("badge", "box")).toEqual(["badge", "title", "box"]);
		expect(chain("box", "badge")).toBeUndefined();
		expect(chain("badge", "box", Y)).toBeUndefined();
		// The box can take its height from a clip that takes its place from the box.
		follow(editor, "box", { own: Y, to: ["title"], path: Y });
		expect(getFollow({ animations: clip(tracksOf(editor), "box").animations, propertyPath: Y })).toBeDefined();
	});

	test("a project that has a circle still opens, and an edit ends", () => {
		const editor = setup({ links: { title: {}, badge: { to: ["title"] } } });
		patch(editor, "box", { animations: { [X]: { keys: [], follow: { to: ["badge"], path: X, amount: 1, offset: 1, delay: 0 } } } as never });
		expect(clip(tracksOf(editor), "title")).toBeDefined();
	});
});

describe("copies", () => {
	test("made together follow each other; one alone follows the same clip", () => {
		const editor = setup({ links: { title: {}, badge: {} } });
		const made = editor.timeline.duplicateElements({ elements: [TITLE, BOX] }).map(({ elementId }) => clip(tracksOf(editor), elementId));
		const box = made.find(({ type }) => type === "graphic")!, title = made.find(({ type }) => type === "text")!;
		expect((title.animations?.[X] as ScalarChannel).follow?.to).toEqual([box.id]);
		expect(box.animations?.[X]).not.toHaveProperty("follow");
		const [alone] = editor.timeline.duplicateElements({ elements: [BADGE] });
		expect(channel(tracksOf(editor), alone.elementId)?.follow?.to).toEqual(["box"]);
	});

	test("pasted where that clip is not keep the movement, as their own", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", TIMES);
		editor.selection.setSelectedElements({ elements: [TITLE] });
		editor.clipboard.copy();
		editor.timeline.deleteElements({ elements: [BOX, TITLE] });
		editor.clipboard.paste({ time: t(0) });
		const pasted = allElements(allTracks(tracksOf(editor))).find(({ type }) => type === "text")!;
		expect(pasted.animations?.[X]).not.toHaveProperty("follow");
		near(seen(tracksOf(editor), pasted.id, TIMES), was);
	});

	test("in a Mix made from this one follow the clips there", () => {
		const editor = setup();
		const { mix } = copyMix({ scenes: [editor.scenes.getActiveScene()], source: editor.scenes.getActiveScene(), name: "Short" });
		const [title, , box] = mix.tracks.overlay.map(({ elements }) => elements[0]);
		expect((title.animations?.[X] as ScalarChannel).follow?.to).toEqual([box.id]);
		expect(box.id).not.toBe("box");
	});
});

describe("a compound clip", () => {
	test("of both keeps the link inside it, and gives it back", () => {
		const editor = setup();
		const was = seen(tracksOf(editor), "title", TIMES);
		const { compound, sceneId } = editor.timeline.createCompound({ elements: [TITLE, BADGE, BOX] });
		expect(channel(editor.scenes.getScenes().find(({ id }) => id === sceneId)!.tracks, "title")?.follow?.to).toEqual(["box"]);
		editor.timeline.ungroupCompound(compound);
		expect(channel(tracksOf(editor), "title")?.follow?.to).toEqual(["box"]);
		near(seen(tracksOf(editor), "title", TIMES), was);
		patch(editor, "box", { animations: keys(X, [[0, 1], [1, 2]]) });
		expect(seen(tracksOf(editor), "title", [2, 3])).toEqual([1, 2]);
	});

	test("of one of them lets it go: it keeps its movement", () => {
		for (const ref of [TITLE, BOX]) {
			EditorCore.reset();
			const editor = setup();
			const was = seen(tracksOf(editor), "title", TIMES);
			const { sceneId } = editor.timeline.createCompound({ elements: [ref] });
			const inside = editor.scenes.getScenes().find(({ id }) => id === sceneId)!.tracks;
			const tracks = clip(inside, "title") ? inside : tracksOf(editor);
			expect(channel(tracks, "title")).not.toHaveProperty("follow");
			near(seen(tracks, "title", TIMES), was);
		}
	});

	test("copied, has its own clips follow each other inside the copy", () => {
		const editor = setup();
		const { compound } = editor.timeline.createCompound({ elements: [TITLE, BADGE, BOX] });
		const [copy] = editor.timeline.duplicateElements({ elements: [compound] });
		const { sceneId } = clip(tracksOf(editor), copy.elementId) as TimelineElement & { sceneId: string };
		const inside = allElements(allTracks(editor.scenes.getScenes().find(({ id }) => id === sceneId)!.tracks));
		const [title, box] = [inside.find(({ type }) => type === "text")!, inside.find(({ type }) => type === "graphic")!];
		expect((title.animations?.[X] as ScalarChannel).follow?.to).toEqual([box.id]);
	});

	test("in a 3D scene places them where they were", () => {
		const editor = setup({ links: { title: { offset: 40, delay: 0.5 } } });
		const was = seen(tracksOf(editor), "title", TIMES);
		const { compound } = editor.timeline.putIn3dScene({ elements: [TITLE, BADGE, BOX] });
		editor.timeline.ungroupCompound(compound);
		near(seen(tracksOf(editor), "title", TIMES), was, 0.5);
	});
});

test("content fitted to another frame keeps how much a clip follows where it can", () => {
	const editor = setup({ links: { title: { amount: 2, offset: 10 }, badge: { own: TURN, path: X, amount: 0.1 } } });
	const before = tracksOf(editor);
	const by = (element: TimelineElement) => ({ ...element, animations: mapKeyValues({ animations: element.animations, propertyPath: X, map: (value) => value * 0.5 + 7, slope: () => 0.5 }) });
	const after = followersRefitted({ before, after: { ...before, overlay: before.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map(by) })) as never } });
	near(seen(after, "title", TIMES), seen(before, "title", TIMES).map((value) => value * 0.5 + 7));
	expect(channel(after, "title")?.follow).toMatchObject({ amount: 2, offset: -2 });
	// The turn is no length: it is as it was, though the number it follows is another.
	near(seen(after, "badge", TIMES, TURN), seen(before, "badge", TIMES, TURN));
	expect(channel(after, "badge", TURN)?.follow).toMatchObject({ amount: 0.2, offset: -1.4 });
});

test("the sound of one clip follows that of another", () => {
	const editor = setup({ links: {} });
	const tracks: SceneTracks = { ...tracksOf(editor), audio: [{ id: "a", name: "", type: "audio", muted: false, elements: [{ ...audio("one", 0, 5), animations: keys("volume", [[0, -20], [2, 0]]) }, audio("two", 5, 5)] }] };
	const animations = withFollow({ tracks, element: clip(tracks, "two"), path: "volume", follow: { to: ["one"], path: "volume", amount: 1, offset: -3, delay: 6 } });
	expect((animations?.volume as ScalarChannel).keys.map(({ time, value }) => [time, value])).toEqual([[t(1), -23], [t(3), -3]]);
	// Who looks for a change of this clip finds only what it follows.
	expect(madeAnimations(animations)).toEqual({ volume: { keys: [], follow: { to: ["one"], path: "volume", amount: 1, offset: -3, delay: 6 } } } as never);
});
