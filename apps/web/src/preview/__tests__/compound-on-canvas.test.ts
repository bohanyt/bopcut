import { afterEach, beforeEach, expect, test } from "bun:test";
import { EditorCore } from "@/core";
import { CONTROLLER_ID } from "@/attach/controller";
import { compoundBounds, getShownElements } from "@/preview/compound-bounds";
import { PreviewInteractionController } from "@/preview/controllers/preview-interaction-controller";
import { TransformHandleController } from "@/preview/controllers/transform-handle-controller";
import { getHitElements } from "@/preview/hit-test";
import type { SnapLine } from "@/preview/preview-snap";
import { scene, t } from "@/timeline/__tests__/compound-fixtures";
import type { CompoundElement, GraphicElement, SceneTracks, TimelineElement, TScene } from "@/timeline";
import { graphic, pointer, previewDeps, previewEditor } from "./controller-harness";

// A shape is as tall as the canvas at a scale of 1: 1080 px square here.
const square = (id: string, x: number, y: number, side: number, extra: Partial<GraphicElement> = {}): GraphicElement => ({
	...graphic(id, { "transform.positionX": x, "transform.positionY": y, "transform.scaleX": side / 1080, "transform.scaleY": side / 1080 }), ...extra,
});
const compound = (id: string, sceneId: string, params: Record<string, number> = {}, extra: Partial<CompoundElement> = {}): CompoundElement => {
	const { definitionId: _, ...base } = graphic(id, params);
	return { ...base, type: "compound", sceneId, ...extra } as unknown as CompoundElement;
};
const layers = (main: SceneTracks["main"], ...elements: TimelineElement[]): SceneTracks => ({
	main: { ...main, elements: [] }, audio: [],
	overlay: elements.map((element, i) => ({ id: `l${i}`, name: "Layer", type: "video", hidden: false, muted: false, elements: [element] }) as unknown as SceneTracks["overlay"][number]),
});

let editor: EditorCore, project: TScene[];
/** The open timeline with a compound clip (track "clip") over a shape that fills the middle (track "under"). */
function open(inside: TimelineElement[], clip: CompoundElement, extra: TScene[] = []) {
	const set = previewEditor();
	editor = set.editor;
	const [host] = set.scenes;
	const content = scene("inside", layers(host.tracks.main, ...inside));
	const track = (id: string, element: TimelineElement) => ({ id, name: id, type: "video", hidden: false, muted: false, elements: [element] }) as unknown as SceneTracks["overlay"][number];
	host.tracks = { ...host.tracks, main: { ...host.tracks.main, elements: [] }, audio: [], overlay: [track("clip", clip), track("under", square("below", 0, 0, 1080))] };
	project = [host, content, ...extra];
	editor.scenes.setScenes({ scenes: project, activeSceneId: "main" });
	editor.selection.clearSelection();
}
const CLIP = { trackId: "clip", elementId: "c" }, BELOW = { trackId: "under", elementId: "below" };
const shown = (time = t(2)) => getShownElements({
	tracks: editor.scenes.getActiveScene().tracks, currentTime: time, canvasSize: { width: 1920, height: 1080 }, mediaAssets: [], scenes: editor.scenes.getScenes(),
});
const at = (x: number, y: number, time?: number) => getHitElements({ canvasX: x, canvasY: y, elementsWithBounds: shown(time as never) }).map(({ elementId }) => elementId);
const box = () => {
	const { cx, cy, width, height, rotation } = shown().find(({ elementId }) => elementId === "c")!.bounds;
	return [cx, cy, width, height, rotation].map((value) => Math.round(value * 100) / 100);
};
const numbers = () => {
	const { params } = editor.timeline.getElementsWithTracks({ elements: [CLIP] })[0].element;
	return ["positionX", "positionY", "scaleX", "scaleY", "rotate"].map((key) => Math.round(Number(params[`transform.${key}`]) * 1000) / 1000);
};

beforeEach(() => EditorCore.reset());
afterEach(() => EditorCore.reset());

// Two squares at the lower left: 100 px around (300, 800) and (600, 800).
const pair = () => [square("one", -660, 260, 100), square("two", -360, 260, 100)];

test("a compound clip's box is around what it shows, moved, scaled and turned with the clip", () => {
	open(pair(), compound("c", "inside"));
	expect(box()).toEqual([450, 800, 400, 100, 0]);
	open(pair(), compound("c", "inside", { "transform.positionX": 100, "transform.positionY": -50 }));
	expect(box()).toEqual([550, 750, 400, 100, 0]);
	open(pair(), compound("c", "inside", { "transform.scaleX": 0.5, "transform.scaleY": 2 }));
	expect(box()).toEqual([705, 1060, 200, 200, 0]);
	// A quarter turn about the middle of the canvas: what was to the left goes up, what was below goes left.
	open(pair(), compound("c", "inside", { "transform.rotate": 90 }));
	expect(box()).toEqual([700, 30, 400, 100, 90]);
});

test("a click takes a compound clip only where it draws something", () => {
	open(pair(), compound("c", "inside"));
	expect([at(600, 800), at(450, 800)]).toEqual([["c", "below"], ["below"]]);
	open(pair(), compound("c", "inside", { "transform.rotate": 90, "transform.positionX": 300, "transform.scaleX": 0.5, "transform.scaleY": 0.5 }));
	// "two", 360 px left of the middle and 260 px below it: at half size and a quarter turn, 130 px left and 180 px up of the clip's place.
	expect([at(1130, 360), at(1130, 285)]).toEqual([["c", "below"], ["below"]]);
});

test("what is inside counts at its own time: the box keeps its size, a click takes what is drawn at that moment", () => {
	const late = square("two", -360, 260, 100, { startTime: t(5), duration: t(1) });
	open([pair()[0], late], compound("c", "inside", {}, { trimStart: t(1), duration: t(8) }));
	expect(box()).toEqual([450, 800, 400, 100, 0]);
	// Its own fifth second is the clip's fourth.
	expect([at(600, 800, t(3.5)), at(600, 800, t(4.5))].map((ids) => ids.includes("c"))).toEqual([false, true]);
	// A piece that ends before it has only the first.
	open([pair()[0], late], compound("c", "inside", {}, { duration: t(4) }));
	expect(box()).toEqual([300, 800, 100, 100, 0]);
});

test("hidden clips, controllers and what runs out of its canvas are not part of it; with nothing left it has no box", () => {
	open([...pair(), square("gone", 700, -300, 200, { hidden: true }), square("control", 700, -300, 200, { definitionId: CONTROLLER_ID }), square("half", -960, 260, 200)], compound("c", "inside"));
	expect(box()).toEqual([325, 800, 650, 200, 0]);
	open([square("gone", 0, 0, 200, { hidden: true })], compound("c", "inside"));
	expect(shown().map(({ elementId }) => elementId)).toEqual(["below"]);
	// One that shows itself, which no edit makes, does not go on for ever.
	const self = scene("self", layers(project[1].tracks.main, compound("again", "self"), square("one", 0, 0, 100)));
	expect(getShownElements({ tracks: layers(project[1].tracks.main, compound("c", "self")), currentTime: t(2), canvasSize: { width: 1920, height: 1080 }, mediaAssets: [], scenes: [self] })[0].bounds.width).toBeCloseTo(100, 6);
});

test("a compound clip inside another, and a 3D scene by its whole canvas", () => {
	const deeper = scene("deeper", layers({ id: "m", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, ...pair()));
	open([compound("nested", "deeper", { "transform.scaleX": 0.5, "transform.scaleY": 0.5 })], compound("c", "inside", { "transform.positionX": 100 }), [deeper]);
	expect(box()).toEqual([805, 670, 200, 50, 0]);
	expect([at(880, 670), at(805, 670)].map((ids) => ids.includes("c"))).toEqual([true, false]);
	open([square("card", 0, 0, 200)], compound("c", "inside", { "transform.scaleX": 0.5, "transform.scaleY": 0.5 }));
	project[1].space = "3d";
	editor.scenes.setScenes({ scenes: [...project], activeSceneId: "main" });
	expect(box()).toEqual([960, 540, 960, 540, 0]);
	// Its empty corners let a click through, the card in the middle does not.
	expect([at(960, 540), at(700, 350)].map((ids) => ids.includes("c"))).toEqual([true, false]);
});

test("something that moves inside is taken where it is at that moment, also outside the box", () => {
	const key = (id: string, time: number, value: number) => ({ id, time: t(time), value, segmentToNext: "linear", tangentMode: "flat" });
	const moving = { ...square("moving", 0, 0, 100), animations: { "transform.positionX": { keys: [key("a", 0, -700), key("b", 10, 700)] } } } as unknown as GraphicElement;
	open([moving], compound("c", "inside"));
	expect(box()).toEqual([960, 540, 100, 100, 0]);
	expect([at(400, 540, t(1)), at(960, 540, t(1)), at(1520, 540, t(9))].map((ids) => ids.includes("c"))).toEqual([true, false, true]);
});

test("the box is read again when the clip's content changes", () => {
	open(pair(), compound("c", "inside"));
	const { element, bounds } = getShownElements({ tracks: project[0].tracks, currentTime: t(2), canvasSize: { width: 1920, height: 1080 }, mediaAssets: [], scenes: project })[1];
	const width = (scenes: TScene[]) => compoundBounds({
		element: element as CompoundElement, frame: { cx: 960, cy: 540, width: 1920, height: 1080, rotation: 0 }, canvasSize: { width: 1920, height: 1080 }, mediaAssets: [], scenes,
	})?.width;
	expect([bounds.width, width(project)]).toEqual([400, 400]);
	expect(width([project[0], { ...project[1], tracks: { ...project[1].tracks, overlay: project[1].tracks.overlay.slice(1) } }])).toBeCloseTo(100, 6);
});

function drag(controller: Pick<PreviewInteractionController, "onPointerDown" | "onPointerMove" | "onPointerUp">, from: [number, number], to: [number, number]) {
	const event = pointer();
	controller.onPointerDown(event(...from, "pointerdown"));
	controller.onPointerMove(event(...to, "pointermove"));
	controller.onPointerUp(event(...to, "pointerup"));
}

test("a compound clip is clicked and dragged on the picture, and its box snaps, not its canvas", () => {
	open(pair(), compound("c", "inside"));
	const lines = { current: [] as SnapLine[] };
	const controller = new PreviewInteractionController({ depsRef: { current: previewDeps(editor, lines) } });
	try {
		drag(controller, [600, 800], [600, 800]);
		expect(editor.selection.getSelectedElements()).toEqual([CLIP]);
		// Between its squares: a click goes to what is seen there, a drag moves the selected clip.
		drag(controller, [470, 800], [470, 700]);
		expect(numbers().slice(0, 2)).toEqual([0, -100]);
		expect(editor.command.canUndo()).toBe(true);
		editor.command.undo();
		// The middle of its box is 510 px left of the canvas's: 505 px to the right brings it near enough to snap there.
		const event = pointer();
		controller.onPointerDown(event(600, 800, "pointerdown"));
		controller.onPointerMove(event(1105, 700, "pointermove"));
		expect(lines.current).toContainEqual({ type: "vertical", position: 0 });
		controller.onPointerUp(event(1105, 700, "pointerup"));
		expect(numbers().slice(0, 2)).toEqual([510, -100]);
		expect(box()[0]).toBe(960);
	} finally {
		controller.destroy();
	}
});

test("a click in a gap of the selected clip takes what is under it", () => {
	open([square("one", -300, 0, 100), square("two", 300, 0, 100)], compound("c", "inside"));
	editor.selection.setSelectedElements({ elements: [CLIP] });
	const controller = new PreviewInteractionController({ depsRef: { current: previewDeps(editor) } });
	try {
		drag(controller, [960, 540], [960, 540]);
		expect(editor.selection.getSelectedElements()).toEqual([BELOW]);
	} finally {
		controller.destroy();
	}
});

test("a double-click on a compound clip opens it", () => {
	open(pair(), compound("c", "inside"));
	const opened: unknown[] = [];
	const deps = previewDeps(editor);
	const controller = new PreviewInteractionController({ depsRef: { current: { ...deps, scene: { ...deps.scene, openCompound: (clip) => opened.push(clip) } } } });
	try {
		controller.onDoubleClick(pointer()(450, 800, "dblclick") as never);
		expect(opened).toEqual([]);
		controller.onDoubleClick(pointer()(600, 800, "dblclick") as never);
		expect(opened).toEqual([CLIP]);
	} finally {
		controller.destroy();
	}
});

test("its handles size and turn it about the middle of its box, which stays where it is", () => {
	open(pair(), compound("c", "inside", { "transform.positionX": 200, "transform.positionY": -200 }));
	editor.selection.setSelectedElements({ elements: [CLIP] });
	const deps = previewDeps(editor);
	const controller = new TransformHandleController({ depsRef: { current: { ...deps, input: { isShiftHeld: () => true } } } });
	const use = (down: (event: ReturnType<ReturnType<typeof pointer>>) => void, from: [number, number], to: [number, number]) => {
		const event = pointer();
		down(event(...from, "pointerdown"));
		controller.onPointerMove({ event: event(...to, "pointermove") });
		controller.onPointerUp(event(...to, "pointerup"));
	};
	try {
		expect(box()).toEqual([650, 600, 400, 100, 0]);
		use((event) => controller.onCornerPointerDown({ event, corner: "bottom-right" }), [850, 650], [1050, 700]);
		expect(box()).toEqual([650, 600, 800, 200, 0]);
		expect(numbers()).toEqual([710, -460, 2, 2, 0]);
		editor.command.undo();
		use((event) => controller.onEdgePointerDown({ event, edge: "right" }), [850, 600], [750, 600]);
		expect(box()).toEqual([650, 600, 200, 100, 0]);
		editor.command.undo();
		use((event) => controller.onRotationPointerDown({ event }), [650, 526], [724, 600]);
		expect(box()).toEqual([650, 600, 400, 100, 90]);
		expect(numbers()[4]).toBe(90);
		editor.command.undo();
		expect(numbers()).toEqual([200, -200, 1, 1, 0]);
	} finally {
		controller.destroy();
	}
});
