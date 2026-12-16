import { afterEach, expect, test } from "bun:test";
import { getElementKeyframes, getKeyframeAtTime, getKeyframeById, resolveAnimationPathValueAtTime } from "@/animation";
import { applyAnimationPresets } from "@/animation/presets";
import { EditorCore } from "@/core";
import { buildResizeMembers } from "@/timeline/controllers/resize-controller";
import { computeGroupResize } from "@/timeline/group-resize";
import type { VideoElement } from "@/timeline";
import { fixture, getHost, t, text, video } from "./compound-fixtures";

afterEach(() => EditorCore.reset());

const fps = { numerator: 30, denominator: 1 };
const animations = () => ({
	opacity: { keys: [
		{ id: "first", time: t(0), value: 0, segmentToNext: "linear" as const, tangentMode: "flat" as const },
		{ id: "surviving", time: t(3), value: 0.75, segmentToNext: "linear" as const, tangentMode: "flat" as const },
	] },
});

test.each([
	{ ripple: false, delta: 1 },
	{ ripple: true, delta: 1 },
	{ ripple: true, delta: -1 },
])("group left trim keeps keys in place at delta $delta with ripple $ripple", ({ ripple, delta }) => {
	// A lead clip keeps this trim independent of the main-track start anchor.
	const scenes = fixture();
	const host = getHost(scenes);
	const clip: VideoElement = {
		...video("retimed", 2, 5),
		sourceDuration: t(12),
		trimStart: t(2),
		retime: { rate: 2 },
		animations: animations(),
		params: { fadeIn: 0.4, fadeOut: 0.3 },
	};
	const title = applyAnimationPresets(
		{ ...text("title", 2, 5), trimStart: t(1), animations: animations() },
		{ in: { type: "fade", duration: 0.3 } },
	);
	host.tracks.main.elements = [video("lead", 0, 1), clip];
	host.tracks.overlay = [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [title as ReturnType<typeof text>] }];
	EditorCore.reset();
	const editor = EditorCore.createRenderOnly();
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(7), createdAt: date, updatedAt: date },
		currentSceneId: host.id, scenes, version: 1,
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: host.id });
	editor.command.isRippleEnabled = ripple;
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const before = tracks();
	const members = buildResizeMembers({ tracks: before, selectedElements: [
		{ trackId: host.tracks.main.id, elementId: clip.id },
		{ trackId: "titles", elementId: title.id },
	] });
	const { updates } = computeGroupResize({ members, side: "left", deltaTime: t(delta), fps });
	editor.timeline.updateElements({ updates });

	const after = tracks();
	for (const element of [after.main.elements[1], after.overlay[0].elements[0]]) {
		expect(element.startTime).toBe(t(2 + delta));
		expect(element.startTime + element.duration).toBe(t(7));
		const surviving = getKeyframeById({ animations: element.animations, propertyPath: "opacity", keyframeId: "surviving" });
		expect(element.startTime + surviving!.time).toBe(t(5));
		// The key the trim put out of sight stays on its footage, before the start, and the value at the
		// new start still follows it.
		const first = getKeyframeById({ animations: element.animations, propertyPath: "opacity", keyframeId: "first" });
		expect(element.startTime + first!.time).toBe(t(2));
		if (delta > 0) {
			expect(getKeyframeAtTime({ animations: element.animations, propertyPath: "opacity", time: t(0) })).toBeNull();
			expect(resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: "opacity", localTime: 0, fallbackValue: 1 })).toBeCloseTo(0.25);
		}
	}
	expect(after.main.elements[1].trimStart).toBe(t(2 + delta * 2));
	expect(after.main.elements[1].params).toEqual(clip.params);
	expect(after.overlay[0].elements[0].params).toEqual(title.params);
	editor.command.undo();
	expect(tracks()).toEqual(before);
	expect(editor.command.canUndo()).toBe(false);
	editor.command.redo();
	expect(tracks()).toEqual(after);
});

test.each([0, 2])("left trim of the earliest main clip at %ps keeps keys on the footage", (start) => {
	// Nothing before the clip: the main track moves it to zero after the trim.
	const scenes = fixture();
	const host = getHost(scenes);
	const key = (id: string, time: number, value: number) =>
		({ id, time: t(time), value, segmentToNext: "linear" as const, tangentMode: "flat" as const });
	const clip: VideoElement = {
		...video("only", start, 5),
		sourceDuration: t(10),
		animations: { opacity: { keys: [key("a", 0, 0), key("b", 3, 0.75), key("c", 4.5, 1)] } },
	};
	host.tracks.main.elements = [clip];
	const editor = EditorCore.createRenderOnly();
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(7), createdAt: date, updatedAt: date },
		currentSceneId: host.id, scenes, version: 1,
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: host.id });
	editor.command.isRippleEnabled = false;
	const members = buildResizeMembers({
		tracks: editor.scenes.getActiveScene().tracks,
		selectedElements: [{ trackId: host.tracks.main.id, elementId: clip.id }],
	});
	const { updates } = computeGroupResize({ members, side: "left", deltaTime: t(1), fps });
	editor.timeline.updateElements({ updates });

	const after = editor.scenes.getActiveScene().tracks.main.elements[0];
	expect(after.startTime).toBe(t(0));
	expect(after.duration).toBe(t(4));
	expect(after.trimStart).toBe(t(1));
	const at = (id: string) => getKeyframeById({ animations: after.animations, propertyPath: "opacity", keyframeId: id })?.time;
	// Out of sight before the start, kept for when the clip is lengthened again.
	expect(at("a")).toBe(t(-1));
	expect(at("b")).toBe(t(2));
	expect(at("c")).toBe(t(3.5));
	expect(resolveAnimationPathValueAtTime({ animations: after.animations, propertyPath: "opacity", localTime: 0, fallbackValue: 1 })).toBeCloseTo(0.25);
});

test("a trim keeps the keys it hides, and lengthening the clip again brings them back", () => {
	const scenes = fixture();
	const host = getHost(scenes);
	const key = (id: string, time: number, value: number) =>
		({ id, time: t(time), value, segmentToNext: "linear" as const, tangentMode: "flat" as const });
	const clip: VideoElement = {
		...video("clip", 1, 5),
		sourceDuration: t(10),
		trimStart: t(1),
		animations: { opacity: { keys: [key("a", 0, 0), key("b", 3, 0.75), key("c", 4.5, 1)] } },
	};
	host.tracks.main.elements = [video("lead", 0, 1), clip];
	const editor = EditorCore.createRenderOnly();
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(6), createdAt: date, updatedAt: date },
		currentSceneId: host.id, scenes, version: 1,
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: host.id });
	editor.command.isRippleEnabled = false;
	const current = () => editor.scenes.getActiveScene().tracks.main.elements[1];
	const shown = () => getElementKeyframes({ animations: current().animations, duration: current().duration }).map(({ id }) => id);
	const trim = (side: "left" | "right", delta: number) => {
		const members = buildResizeMembers({
			tracks: editor.scenes.getActiveScene().tracks,
			selectedElements: [{ trackId: host.tracks.main.id, elementId: clip.id }],
		});
		editor.timeline.updateElements({ updates: computeGroupResize({ members, side, deltaTime: t(delta), fps }).updates });
	};

	// The right edge in by 1 s: key c is past the end, out of sight.
	trim("right", -1);
	expect(current().duration).toBe(t(4));
	expect(shown()).toEqual(["a", "b"]);
	// The left edge in by 1 s: key a is before the start.
	trim("left", 1);
	expect(current().duration).toBe(t(3));
	expect(shown()).toEqual(["b"]);
	// Both edges back: every key is where it was on the footage.
	trim("left", -1);
	trim("right", 1);
	expect(current()).toMatchObject({ startTime: t(1), duration: t(5), trimStart: t(1) });
	expect(current().animations).toEqual(clip.animations);
	expect(shown()).toEqual(["a", "b", "c"]);
});

test("selected keys a trim puts out of sight are no longer selected, so a drag or Delete leaves them", () => {
	const scenes = fixture();
	const host = getHost(scenes);
	const key = (id: string, time: number, value: number) =>
		({ id, time: t(time), value, segmentToNext: "linear" as const, tangentMode: "flat" as const });
	const clip: VideoElement = {
		...video("clip", 1, 5),
		sourceDuration: t(10),
		animations: { opacity: { keys: [key("a", 0, 0), key("b", 2, 0.5), key("c", 3.5, 1)] } },
	};
	host.tracks.main.elements = [video("lead", 0, 1), clip];
	const editor = EditorCore.createRenderOnly();
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(6), createdAt: date, updatedAt: date },
		currentSceneId: host.id, scenes, version: 1,
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: host.id });
	editor.command.isRippleEnabled = false;
	const ref = (keyframeId: string) => ({ trackId: host.tracks.main.id, elementId: clip.id, propertyPath: "opacity" as const, keyframeId });
	const selected = () => editor.selection.getSelectedKeyframes().map(({ keyframeId }) => keyframeId);
	editor.selection.setSelectedKeyframes({ keyframes: [ref("b"), ref("c")], anchorKeyframe: ref("c") });
	const members = buildResizeMembers({
		tracks: editor.scenes.getActiveScene().tracks,
		selectedElements: [{ trackId: host.tracks.main.id, elementId: clip.id }],
	});
	// The right edge to 3 s: key c is past the end.
	editor.timeline.updateElements({ updates: computeGroupResize({ members, side: "right", deltaTime: t(-2), fps }).updates });
	expect(selected()).toEqual(["b"]);
	expect(editor.selection.getSnapshot().keyframeSelectionAnchor?.keyframeId).toBe("b");
	editor.timeline.removeKeyframes({ keyframes: editor.selection.getSelectedKeyframes() });
	const ids = () => (editor.scenes.getActiveScene().tracks.main.elements[1].animations?.opacity as { keys: { id: string }[] }).keys.map(({ id }) => id);
	expect(ids()).toEqual(["a", "c"]);
	// Undo brings back the trim's selection, with c in sight again.
	editor.command.undo();
	editor.command.undo();
	expect(ids()).toEqual(["a", "b", "c"]);
	// A key that shows stays selected through an edit.
	editor.selection.setSelectedKeyframes({ keyframes: [ref("a"), ref("b")] });
	editor.timeline.updateElements({ updates: [{ trackId: host.tracks.main.id, elementId: clip.id, patch: { name: "renamed" } }] });
	expect(selected()).toEqual(["a", "b"]);
});
