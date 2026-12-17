import { test, expect, afterEach } from "bun:test";
import { EditorCore } from "@/core";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { VideoTrack } from "@/timeline";
import { PreviewInteractionController } from "@/preview/controllers/preview-interaction-controller";
import { TransformHandleController } from "@/preview/controllers/transform-handle-controller";
import { PreviewPointerCapture } from "@/preview/pointer-capture";
import { getCornerPosition } from "@/preview/element-bounds";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { buildTransformFromParams } from "@/rendering";
import { getChannel, getElementKeyframes, setChannel, setRule, upsertPathKeyframe } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import { buildTransformGesturePatch, captureGestureTarget, captureTransformGestureTarget } from "@/preview/transform-gesture";
import type { VisualElement } from "@/timeline";
import { mediaTime } from "@/wasm";
import type { PointerEvent as ReactPointerEvent } from "react";

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); dispose = undefined; EditorCore.reset(); });

const keys = (a: number, b: number) => ({ keys: [
	{ id: "a", time: t(0), value: a, segmentToNext: "linear" as const, tangentMode: "flat" as const },
	{ id: "b", time: t(2), value: b, segmentToNext: "linear" as const, tangentMode: "flat" as const },
] });

const clip = (id = "target", x = 0) => ({
	...video(id, 0, 4), agentId: id,
	params: { "transform.positionX": x, "transform.positionY": 0, "transform.scaleX": 0.2, "transform.scaleY": 0.2, "transform.rotate": 0, opacity: 1 },
});

function setup(subject: ReturnType<typeof clip> & Partial<Pick<ReturnType<typeof video>, "animations">>, extra?: VideoTrack) {
	const scenes = fixture();
	const root = getHost(scenes);
	root.tracks.main.elements = [subject];
	root.tracks.overlay = extra ? [extra] : [];
	root.tracks.audio = [];
	EditorCore.reset();
	const editor = EditorCore.createRenderOnly();
	editor.audio.dispose();
	const date = new Date(0);
	const canvasSize = { width: 1000, height: 1000 };
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(4), createdAt: date, updatedAt: date },
		settings: {
			fps: { numerator: 30, denominator: 1 },
			canvasSize,
			background: { type: "color", color: "#000000" },
		},
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.playback.seek({ time: t(1) });
	const ref = { trackId: root.tracks.main.id, elementId: subject.id };
	editor.selection.setSelectedElements({ elements: [ref, ...(extra ? [{ trackId: extra.id, elementId: extra.elements[0].id }] : [])] });
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const rendered = () => editor.timeline.getPreviewTracks() ?? tracks();
	const scene = {
		getTracks: rendered,
		getScenes: () => editor.scenes.getScenes(),
		openCompound: () => {},
		getCurrentTime: () => editor.playback.getCurrentTime(),
		getMediaAssets: () => [],
		getCanvasSize: () => canvasSize,
		getSelectedElements: () => editor.selection.getSelectedElements(),
	};
	const page = Object.assign(new EventTarget(), { activeElement: null });
	const captured = new Set<number>();
	const target = {
		ownerDocument: page,
		setPointerCapture: (id: number) => captured.add(id),
		hasPointerCapture: (id: number) => captured.has(id),
		releasePointerCapture: (id: number) => captured.delete(id),
	};
	const event = (x: number, y: number, type = "pointerup") => ({
		button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, type,
		currentTarget: target, pointerId: 1, stopPropagation() {},
	}) as unknown as ReactPointerEvent;
	const deps = {
		viewport: {
			pointerCapture: new PreviewPointerCapture(),
			screenToCanvas: ({clientX,clientY}: {clientX:number,clientY:number}) => ({x:clientX,y:clientY}),
			screenPixelsToLogicalThreshold: () => ({x:0,y:0}),
		},
		input: { isShiftHeld: () => true },
		timeline: {
			getElementsWithTracks: ({ elements }: { elements: readonly typeof ref[] }) => editor.timeline.getElementsWithTracks({ elements: [...elements] }),
			previewElements: (updates: Parameters<typeof editor.timeline.previewElements>[0]["updates"], options = { replace: true }) =>
				editor.timeline.previewElements({ updates, ...options }),
			previewTemplates: () => {},
			commitPreview: () => editor.timeline.commitPreview(),
			beginPreviewGesture: editor.timeline.beginPreviewGesture,
		},
		scene,
		preview: { isMaskMode: () => false },
		selection: {
			getSelected: scene.getSelectedElements,
			setSelected: (elements: readonly typeof ref[]) => editor.selection.setSelectedElements({ elements: [...elements] }),
			clearSelection: () => editor.selection.clearSelection(),
		},
		playback: { getIsPlaying: () => false, pause: () => {}, subscribe: () => () => {} },
	};
	const body = new PreviewInteractionController({ depsRef: { current: deps } });
	const handles = new TransformHandleController({ depsRef: { current: { ...deps, preview: {} } } });
	dispose = () => { body.destroy(); handles.destroy(); };
	const element = () => tracks().main.elements[0];
	const preview = () => rendered().main.elements[0];
	const transform = () => {
		const el = preview();
		return resolveTransformAtTime({ baseTransform: buildTransformFromParams({params:el.params}), animations:el.animations, localTime:t(1) });
	};
	return { editor, body, handles, event, element, transform, tracks, preview };
}

function expectOneUndo(h: ReturnType<typeof setup>, before: ReturnType<typeof video>) {
	const after = h.element();
	expect(h.editor.command.canUndo()).toBe(true);
	h.editor.command.undo();
	expect(h.element()).toEqual(before);
	expect(h.editor.command.canUndo()).toBe(false);
	h.editor.command.redo();
	expect(h.element()).toEqual(after);
}

test("a canvas move writes an interpolated X key at pointer-down time", () => {
	const before = { ...clip(), animations: { "transform.positionX": keys(0, 100), "transform.positionY": keys(0, 0) } };
	const h = setup(before);
	h.body.onPointerDown(h.event(550, 500, "pointerdown"));
	h.editor.playback.seek({ time: t(1.5) });
	h.body.onPointerMove(h.event(580, 525, "pointermove"));
	h.body.onPointerMove(h.event(580, 500, "pointermove"));
	const preview = h.preview();
	expect(h.transform().position.x).toBe(80);
	expect(h.transform().position.y).toBe(0);
	expect(h.editor.command.canUndo()).toBe(false);
	h.body.onPointerUp(h.event(580, 500));
	const after = h.element();
	expect(after.params).toEqual(before.params);
	expect(after.animations).toEqual(preview.animations);
	expect(getChannel({ animations: after.animations, propertyPath: "transform.positionX" })?.keys.map(({ time, value }) => [time, value]))
		.toEqual([[t(0), 0], [t(1), 80], [t(2), 100]]);
	expect(after.animations?.["transform.positionY"]).toEqual(before.animations["transform.positionY"]);
	expect(after.humanFields).toEqual(["keyframes.transform.positionX"]);
	expectOneUndo(h, before);
});

test.each(["corner", "edge"] as const)("%s scaling keeps the authored scale keys", (handle) => {
	const before = { ...clip(), animations: { "transform.scaleX": keys(0.2, 0.4) } };
	const h = setup(before);
	const { bounds } = h.handles.selectedWithBounds!;
	const corner = "bottom-right";
	const pos = handle === "corner" ? getCornerPosition({ bounds, corner }) :
		{ x: bounds.cx + bounds.width / 2, y: bounds.cy };
	const x = bounds.cx + 2 * (pos.x - bounds.cx);
	const y = bounds.cy + 2 * (pos.y - bounds.cy);
	const event = h.event(pos.x, pos.y, "pointerdown");
	if (handle === "corner") h.handles.onCornerPointerDown({ event, corner });
	else h.handles.onEdgePointerDown({ event, edge: "right" });
	h.handles.onPointerMove({ event: h.event(x, y, "pointermove") });
	const preview = h.preview();
	expect(h.transform().scaleX).toBeCloseTo(0.6);
	h.handles.onPointerUp(h.event(x, y));
	const channel = getChannel({ animations: h.element().animations, propertyPath: "transform.scaleX" });
	expect(channel?.keys.map(({ time }) => time)).toEqual([t(0), t(1), t(2)]);
	expect(channel?.keys[0]).toEqual(before.animations["transform.scaleX"].keys[0]);
	expect(channel?.keys[2]).toEqual(before.animations["transform.scaleX"].keys[1]);
	expect(h.element().params["transform.scaleY"]).toBeCloseTo(handle === "corner" ? 0.4 : 0.2);
	expect(h.element().animations).toEqual(preview.animations);
	expect(h.element().params).toEqual(preview.params);
	expectOneUndo(h, before);
});

test.each([false, true])("rotation changes only the rotation property (keyed = %s)", (keyed) => {
	const before = { ...clip(), animations: {
		"transform.positionX": keys(0, 100),
		...(keyed && { "transform.rotate": keys(0, 30) }),
	} };
	const h = setup(before);
	if (keyed) h.editor.playback.seek({ time: t(2) });
	const { cx, cy } = h.handles.selectedWithBounds!.bounds;
	h.handles.onRotationPointerDown({ event: h.event(cx + 120, cy, "pointerdown") });
	h.handles.onPointerMove({ event: h.event(cx, cy + 120, "pointermove") });
	const preview = h.preview();
	h.handles.onPointerUp(h.event(cx, cy + 120));
	const after = h.element();
	expect(after.params).toEqual({ ...before.params, ...(!keyed && { "transform.rotate": 90 }) });
	expect(after.animations).toEqual(preview.animations);
	if (keyed) {
		expect(getChannel({ animations: after.animations, propertyPath: "transform.rotate" })?.keys[1]).toEqual({
			...before.animations["transform.rotate"]!.keys[1], value: 120,
		});
	}
	expect(after.humanFields).toEqual([keyed ? "keyframes.transform.rotate" : "params.transform.rotate"]);
	expectOneUndo(h, before);
});

test("a group handle keys an in-range member at the playhead and scales all the keys of an out-of-range one", () => {
	const before = { ...clip(), animations: { "transform.scaleX": keys(0.2, 0.4) } };
	const later = { ...clip("later", 100), startTime: t(2), animations: { "transform.scaleX": keys(0.2, 0.4) } };
	const overlay: VideoTrack = { id: "overlay", name: "Overlay", type: "video", hidden: false, muted: false, elements: [later] };
	const h = setup(before, overlay);
	const corner = "bottom-right";
	const { bounds } = h.handles.selectedWithBounds!;
	const pos = getCornerPosition({ bounds, corner });
	const x = bounds.cx + 2 * (pos.x - bounds.cx);
	const y = bounds.cy + 2 * (pos.y - bounds.cy);
	h.handles.onCornerPointerDown({ event: h.event(pos.x, pos.y, "pointerdown"), corner });
	h.handles.onPointerMove({ event: h.event(x, y, "pointermove") });
	h.handles.onPointerUp(h.event(x, y));
	expect(getChannel({ animations: h.element().animations, propertyPath: "transform.scaleX" })?.keys.map(({ time }) => time))
		.toEqual([t(0), t(1), t(2)]);
	// The playhead is not in it: a key at the playhead would not show, and a plain value neither (the keys draw
	// it), so its keys scale by the drag (here twice the size).
	const other = h.tracks().overlay[0].elements[0];
	expect(other.params["transform.scaleX"]).toBe(0.2);
	const scaled = getChannel({ animations: other.animations, propertyPath: "transform.scaleX" })?.keys;
	expect(scaled?.map(({ time }) => time)).toEqual([t(0), t(2)]);
	expect(scaled?.[0].value).toBeCloseTo(0.4);
	expect(scaled?.[1].value).toBeCloseTo(0.8);
	h.editor.command.undo();
	expect(h.element()).toEqual(before);
	expect(h.tracks().overlay[0].elements[0]).toEqual(later);
	expect(h.editor.command.canUndo()).toBe(false);
});

const key = (animations: unknown, propertyPath: string, ticks: number, value: number) => upsertPathKeyframe({
	animations: animations as never, propertyPath: propertyPath as never, time: mediaTime({ ticks }), value,
	channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value,
}) as Record<string, unknown>;
const keyedClip = (animations: Record<string, unknown>) => ({
	id: "a", type: "video", name: "a", startTime: 0, duration: 120_000,
	params: { "transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0 },
	animations,
}) as unknown as VisualElement;
const values = (animations: unknown, propertyPath: string) => getElementKeyframes({ animations: animations as never })
	.filter((entry) => entry.propertyPath === propertyPath).map((entry) => entry.value);

test("a canvas drag of several clips changes all the keys of a keyframed clip the playhead is not in (its end included)", () => {
	// A pan from 50 to 150, and a mirrored push-in from -2 to -4 whose first key has a curve handle.
	let animations = key(key(undefined, "transform.positionX", 0, 50), "transform.positionX", 60_000, 150);
	animations = key(key(animations, "transform.scaleX", 0, -2), "transform.scaleX", 60_000, -4);
	const channel = getChannel({ animations: animations as never, propertyPath: "transform.scaleX" as never }) as { keys: object[] };
	animations = setChannel({ animations: animations as never, propertyPath: "transform.scaleX" as never, channel: {
		...channel, keys: channel.keys.map((entry, index) => index === 0 ? { ...entry, rightHandle: { dt: 10_000, dv: -1 } } : entry),
	} as never }) as Record<string, unknown>;
	const element = keyedClip(animations);
	// The playhead at the clip's end: the canvas shows the next clip there.
	const target = captureTransformGestureTarget({ element, timelineTime: 120_000 });
	expect(target.isWithinRange).toBe(false);
	const patch = buildTransformGesturePatch({ target, values: {
		"transform.positionX": target.values["transform.positionX"] + 40,
		"transform.scaleX": target.values["transform.scaleX"] * 1.5,
		"transform.positionY": 12,
	} });
	expect(values(patch.animations, "transform.positionX")).toEqual([90, 190]);
	expect(values(patch.animations, "transform.scaleX")).toEqual([-3, -6]);
	const handle = (getChannel({ animations: patch.animations as never, propertyPath: "transform.scaleX" as never }) as { keys: { rightHandle?: { dv: number } }[] }).keys[0].rightHandle;
	expect(handle?.dv).toBeCloseTo(-1.5, 9);
	// What has no keys is written as before.
	expect(patch.params).toEqual({ "transform.positionY": 12 });
	// Scaled to nothing, a key stops at the smallest size, still mirrored; scaled down again, nothing changes.
	const shrunk = buildTransformGesturePatch({ target, values: { "transform.scaleX": 0 } });
	expect(values(shrunk.animations, "transform.scaleX")).toEqual([-0.01, -0.01]);
	const atFloor = captureTransformGestureTarget({ element: keyedClip(shrunk.animations as Record<string, unknown>), timelineTime: 120_000 });
	expect(buildTransformGesturePatch({ target: atFloor, values: { "transform.scaleX": -0.005 } }).animations).toBeUndefined();
	// Shown below the smallest size (a group shrink can leave a key there), there is no true ratio: its keys move
	// by the difference instead, and none goes below the smallest size.
	const tiny = key(key(undefined, "transform.scaleY", 0, 0.4), "transform.scaleY", 60_000, 0.005);
	const tinyTarget = captureTransformGestureTarget({ element: keyedClip(tiny), timelineTime: 120_000 });
	const lifted = buildTransformGesturePatch({ target: tinyTarget, values: { "transform.scaleY": 0.01 } });
	expect(values(lifted.animations, "transform.scaleY").map((value) => Number(Number(value).toFixed(6)))).toEqual([0.405, 0.01]);
	const through = buildTransformGesturePatch({ target: tinyTarget, values: { "transform.scaleY": -0.395 } });
	expect(values(through.animations, "transform.scaleY").map((value) => Number(Number(value).toFixed(6)))).toEqual([0.01, -0.395]);
	// Inside the clip it is still one key at the playhead, the others as they were.
	const inside = captureTransformGestureTarget({ element, timelineTime: 30_000 });
	const keyed = buildTransformGesturePatch({ target: inside, values: { "transform.positionX": inside.values["transform.positionX"] + 5 } });
	expect(values(keyed.animations, "transform.positionX")).toEqual([50, 105, 150]);
	expect(keyed.params).toEqual({});
});

test("any number of a clip is dragged the same way, a graphic's own setting too", () => {
	const key = (animations: unknown, propertyPath: string, time: number, value: number) =>
		upsertPathKeyframe({ animations: animations as never, propertyPath: propertyPath as never, time: mediaTime({ ticks: time }), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value }) as Record<string, unknown>;
	const keyed = key(key(undefined, "params.lightTargetX", 0, 10), "params.lightTargetX", 60_000, 30);
	const element = { ...keyedClip(keyed), params: { lightTargetY: 5 } } as unknown as VisualElement;
	const start = { "params.lightTargetX": 20, "params.lightTargetY": 5, "transform.positionZ": 0 };
	const moved = { "params.lightTargetX": 25, "params.lightTargetY": 8, "transform.positionZ": 40 };
	const keysOf = (animations: unknown) => (getChannel({ animations: animations as never, propertyPath: "params.lightTargetX" as never }) as { keys: { value: number }[] }).keys.map(({ value }) => value);
	const inside = buildTransformGesturePatch({ target: captureGestureTarget({ element, timelineTime: 30_000, values: start }), values: moved });
	// Without keyframes the setting itself, by its own name.
	expect(inside.params).toEqual({ lightTargetY: 8, "transform.positionZ": 40 });
	expect(keysOf(inside.animations)).toEqual([10, 25, 30]);
	const past = buildTransformGesturePatch({ target: captureGestureTarget({ element, timelineTime: 120_000, values: start }), values: moved });
	expect(keysOf(past.animations)).toEqual([15, 35]);
});

test("a clip that wiggles is dragged by its own value, and one that loops as a whole, or by the keyframe it stands on", () => {
	const wiggle = { kind: "wiggle", amount: 40, perSecond: 2, seed: 3 } as const;
	const wiggling = { ...keyedClip(setRule({ animations: undefined, propertyPath: "transform.positionX", rule: wiggle }) as never), params: { "transform.positionX": 100 } } as unknown as VisualElement;
	const target = captureTransformGestureTarget({ element: wiggling, timelineTime: 30_000 });
	expect(target.values["transform.positionX"]).toBe(100);
	const moved = buildTransformGesturePatch({ target, values: { "transform.positionX": 105 } });
	expect(moved).toEqual({ params: { "transform.positionX": 105 } });
	// Made twice as large, a size sways twice as far.
	const breathing = { ...keyedClip({ "transform.scaleX": { keys: [], rule: { kind: "sway", amount: 0.04, seconds: 2 } } } as never), params: { "transform.scaleX": 1 } } as unknown as VisualElement;
	const resized = buildTransformGesturePatch({ target: captureTransformGestureTarget({ element: breathing, timelineTime: 30_000 }), values: { "transform.scaleX": 2 } });
	expect(resized).toEqual({ params: { "transform.scaleX": 2 }, animations: { "transform.scaleX": { keys: [], rule: { kind: "sway", amount: 0.08, seconds: 2 } } } });

	const two = [[0, 0], [12_000, 60]].reduce<ElementAnimations | undefined>((animations, [time, value]) => upsertPathKeyframe({ animations, propertyPath: "transform.positionX", time: mediaTime({ ticks: time }), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value: given }) => given }), undefined);
	const looping = { ...keyedClip(setRule({ animations: two, propertyPath: "transform.positionX", rule: { kind: "loop", mode: "repeat" } }) as never), params: {} } as unknown as VisualElement;
	const second = captureTransformGestureTarget({ element: looping, timelineTime: 15_000 });
	expect(second.values["transform.positionX"]).toBe(15);
	const keysAfter = (from: typeof second) => {
		const { animations } = buildTransformGesturePatch({ target: from, values: { "transform.positionX": from.values["transform.positionX"] + 35 } });
		return (getChannel({ animations, propertyPath: "transform.positionX" }) as { keys: { time: number; value: number }[] }).keys.map(({ time, value }) => [time, value]);
	};
	// No keyframe is added to the round: the movement goes along, as under a clip the playhead is not in.
	expect(keysAfter(second)).toEqual([[0, 35], [12_000, 95]]);
	expect(keysAfter(captureTransformGestureTarget({ element: looping, timelineTime: 0 }))).toEqual([[0, 35], [12_000, 60]]);
	// A movement that plays once still gets a keyframe where the playhead is.
	const once = { ...looping, animations: two } as unknown as VisualElement;
	expect(keysAfter(captureTransformGestureTarget({ element: once, timelineTime: 3000 }))).toEqual([[0, 0], [3000, 50], [12_000, 60]]);
});
