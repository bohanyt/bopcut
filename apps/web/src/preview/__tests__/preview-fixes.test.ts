import { afterEach, expect, test } from "bun:test";
import { CONTROLLER_ID } from "@/attach/controller";
import { EditorCore } from "@/core";
import { PreviewInteractionController } from "@/preview/controllers/preview-interaction-controller";
import { snapPosition, snapScale, snapScaleAxes, type SnapLine } from "@/preview/preview-snap";
import { t, text } from "@/timeline/__tests__/compound-fixtures";
import { graphic, pointer, previewDeps, previewEditor } from "./controller-harness";

afterEach(() => EditorCore.reset());

const canvasSize = { width: 1000, height: 1000 };
const snapThreshold = { x: 8, y: 8 };

test("snapping measures a flipped element by its size, and a flipped axis keeps its sign", () => {
	// A square flipped horizontally and turned 45°: its box must not shrink to nothing.
	const flipped = snapScale({ proposedScale: 1, position: { x: 145, y: 300 }, baseWidth: -200, baseHeight: 200, rotation: 45, canvasSize, snapThreshold });
	const plain = snapScale({ proposedScale: 1, position: { x: 145, y: 300 }, baseWidth: 200, baseHeight: 200, rotation: 45, canvasSize, snapThreshold });
	expect(flipped).toEqual(plain);
	expect(Number.isFinite(flipped.snappedScale) && Math.abs(flipped.snappedScale - 1) < 0.25).toBe(true);
	const moved = snapPosition({ proposedPosition: { x: 104, y: 300 }, canvasSize, elementSize: { width: -200, height: 200 }, snapThreshold });
	expect(moved).toEqual(snapPosition({ proposedPosition: { x: 104, y: 300 }, canvasSize, elementSize: { width: 200, height: 200 }, snapThreshold }));
	const axes = (scaleX: number, baseWidth: number) => snapScaleAxes({ proposedScaleX: scaleX, proposedScaleY: 1, position: { x: 104, y: 300 },
		baseWidth, baseHeight: 200, canvasSize, snapThreshold });
	const flippedAxes = axes(-1, -200), plainAxes = axes(1, 200);
	expect(flippedAxes.x.snappedScale).toBeCloseTo(-plainAxes.x.snappedScale, 9);
	expect(flippedAxes.x.activeLines).toEqual(plainAxes.x.activeLines);
});

test("the side of a slightly turned clip follows the pointer instead of sticking to an edge that hardly moves", () => {
	const full = { width: 1920, height: 1080 };
	const at = (proposedScaleX: number, rotation: number) => snapScaleAxes({ proposedScaleX, proposedScaleY: 0.85, position: { x: 0, y: 0 },
		baseWidth: 1920, baseHeight: 1080, rotation, canvasSize: full, snapThreshold: { x: 17, y: 17 } }).x.snappedScale;
	for (let scale = 0.6; scale < 1; scale += 0.02) expect(Math.abs(at(scale, 6) - scale) * 960).toBeLessThanOrEqual(34);
	// Upright it still snaps to the canvas edge.
	expect(at(0.99, 0)).toBeCloseTo(1, 9);
});

test("dragging an unselected group snaps with the element under the pointer", () => {
	const { editor, scenes, setTracks } = previewEditor();
	const small = graphic("small", { "transform.positionX": 150, "transform.scaleX": 0.2, "transform.scaleY": 0.2 });
	const wide = graphic("wide", { "transform.positionX": 6, "transform.scaleX": 2, "transform.scaleY": 0.6 });
	small.groupId = wide.groupId = "group";
	setTracks({ ...scenes[0].tracks, overlay: [
		{ id: "t-small", name: "Small", type: "graphic", hidden: false, elements: [small] },
		{ id: "t-wide", name: "Wide", type: "graphic", hidden: false, elements: [wide] },
	] });
	editor.selection.clearSelection();
	const lines = { current: [] as SnapLine[] };
	const controller = new PreviewInteractionController({ depsRef: { current: previewDeps(editor, lines) } });
	const event = pointer();
	try {
		// The wide element sits 6 px right of the canvas center. Dragging it 5 px left brings it within
		// the 8 px threshold, so it snaps to the center and the small member moves by the same 6 px.
		controller.onPointerDown(event(966, 540, "pointerdown"));
		controller.onPointerMove(event(961, 540, "pointermove"));
		expect(lines.current.some((line) => line.type === "vertical" && line.position === 0)).toBe(true);
		const x = (id: string) => {
			const elements: { id: string; params: Record<string, unknown> }[] =
				(editor.timeline.getPreviewTracks()?.overlay ?? []).flatMap((track) => [...track.elements]);
			return elements.find((element) => element.id === id)?.params["transform.positionX"];
		};
		expect(x("wide")).toBe(0);
		expect(x("small")).toBe(144);
	} finally {
		controller.destroy();
	}
});

test("a click goes through a controller to the clip under it, until the controller is selected", () => {
	const { editor, scenes, setTracks } = previewEditor();
	setTracks({ ...scenes[0].tracks, overlay: [
		{ id: "t-ctrl", name: "Controller", type: "graphic", hidden: false, elements: [{ ...graphic("ctrl", {}), definitionId: CONTROLLER_ID }] },
		{ id: "t-box", name: "Box", type: "graphic", hidden: false, elements: [graphic("box", {})] },
	] });
	editor.selection.clearSelection();
	const controller = new PreviewInteractionController({ depsRef: { current: previewDeps(editor) } });
	const event = pointer();
	const params = (id: string) => editor.timeline.getElementsWithTracks({ elements: [{ trackId: id === "box" ? "t-box" : "t-ctrl", elementId: id }] })[0].element.params;
	try {
		controller.onPointerDown(event(960, 540, "pointerdown"));
		controller.onPointerUp(event(960, 540, "pointerup"));
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "t-box", elementId: "box" }]);
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-ctrl", elementId: "ctrl" }] });
		controller.onPointerDown(event(960, 540, "pointerdown"));
		controller.onPointerMove(event(1200, 700, "pointermove"));
		controller.onPointerUp(event(1200, 700, "pointerup"));
		expect([params("ctrl")["transform.positionX"], params("box")["transform.positionX"]]).toEqual([240, 0]);
	} finally {
		controller.destroy();
	}
});

test("the mark of the controller a selected clip is attached to is dragged and clicked itself, and a double-click goes to the clip under it", () => {
	const { editor, scenes, setTracks } = previewEditor();
	// Text has no size where nothing measures it: a double-click is seen here by the clip it takes out of its group.
	const box = { ...graphic("box", {}), groupId: "g" };
	setTracks({ ...scenes[0].tracks, overlay: [
		{ id: "t-box", name: "Box", type: "graphic", hidden: false, elements: [box] },
		{ id: "t-ctrl", name: "Controller", type: "graphic", hidden: false, elements: [{ ...graphic("ctrl", {}), definitionId: CONTROLLER_ID }] },
	] });
	const BOX = { trackId: "t-box", elementId: "box" }, CTRL = { trackId: "t-ctrl", elementId: "ctrl" };
	editor.timeline.attachElements({ elements: [BOX], to: "ctrl" });
	editor.selection.setSelectedElements({ elements: [BOX] });
	const controller = new PreviewInteractionController({ depsRef: { current: previewDeps(editor) } });
	const event = pointer();
	const x = (ref: typeof BOX) => Number(editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element.params["transform.positionX"] ?? 0);
	try {
		controller.onPointerDown(event(965, 540, "pointerdown"));
		controller.onPointerMove(event(1065, 540, "pointermove"));
		controller.onPointerUp(event(1065, 540, "pointerup"));
		expect([x(CTRL), x(BOX)]).toEqual([100, 0]);
		expect(editor.selection.getSelectedElements()).toEqual([CTRL]);
		editor.command.undo();
		// Beside the mark it is the selected clip that moves.
		editor.selection.setSelectedElements({ elements: [BOX] });
		controller.onPointerDown(event(1000, 540, "pointerdown"));
		controller.onPointerMove(event(1100, 540, "pointermove"));
		controller.onPointerUp(event(1100, 540, "pointerup"));
		expect([x(CTRL), x(BOX)]).toEqual([0, 100]);
		editor.command.undo();
		editor.selection.setSelectedElements({ elements: [CTRL] });
		controller.onDoubleClick(event(960, 540, "dblclick") as never);
		expect(editor.selection.getSelectedElements()).toEqual([BOX]);
	} finally {
		controller.destroy();
	}
});

test("leaving a text field on the canvas keeps the typed text as one Undo step", () => {
	const { editor, scenes, setTracks } = previewEditor();
	const title = text("title", 0, 10);
	title.params.content = "before";
	setTracks({ ...scenes[0].tracks, overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [title] }] });
	const controller = new PreviewInteractionController({ depsRef: { current: previewDeps(editor) } });
	try {
		// Enter text editing as a double-click does: a preview gesture plus the edited element.
		const internals = controller as unknown as {
			gestureOwner: ReturnType<typeof editor.timeline.beginPreviewGesture> | null;
			editingTextState: { trackId: string; elementId: string; element: typeof title } | null;
		};
		internals.gestureOwner = editor.timeline.beginPreviewGesture(() => {});
		internals.editingTextState = { trackId: "t-text", elementId: "title", element: title };
		controller.previewTextEdit("after edit");
		controller.commitTextEdit();
		const shown = () => editor.scenes.getActiveScene().tracks.overlay[0].elements[0].params.content;
		expect([editor.timeline.isPreviewActive(), shown(), controller.editingText]).toEqual([false, "after edit", null]);
		// The blur that follows an Escape adds no second step.
		controller.commitTextEdit();
		editor.command.undo();
		expect([shown(), editor.command.canUndo()]).toEqual(["before", false]);
	} finally {
		controller.destroy();
	}
});

test("moving the playhead keeps the text typed on the canvas, in one Undo step, and closes its field", () => {
	const { editor, scenes, setTracks } = previewEditor();
	const title = text("title", 0, 10);
	title.params.content = "before";
	setTracks({ ...scenes[0].tracks, overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [title] }] });
	const base = previewDeps(editor);
	const deps = {
		...base,
		scene: { ...base.scene, getCurrentTime: () => editor.playback.getCurrentTime() },
		playback: { getIsPlaying: () => editor.playback.getIsPlaying(), pause: () => editor.playback.pause(), subscribe: (listener: () => void) => editor.playback.subscribe(listener) },
	};
	const controller = new PreviewInteractionController({ depsRef: { current: deps } });
	const content = () => editor.scenes.getActiveScene().tracks.overlay[0].elements[0].params.content;
	try {
		editor.playback.seek({ time: t(1) });
		controller.editText({ trackId: "t-text", elementId: "title", element: title });
		controller.previewTextEdit("after edit");
		// Something else about playback changing leaves the field open.
		editor.playback.setVolume({ volume: 0.5 });
		expect(controller.editingText).not.toBeNull();
		// A click on the timeline moves the playhead and does not take the focus from the field.
		editor.playback.seek({ time: t(4) });
		expect(controller.editingText).toBeNull();
		expect(content()).toBe("after edit");
		expect(editor.timeline.isPreviewActive()).toBe(false);
		editor.command.undo();
		expect([content(), editor.command.canUndo()]).toEqual(["before", false]);
	} finally {
		controller.destroy();
	}
});
