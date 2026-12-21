import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { EditorCore } from "@/core";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import { BASE_TIMELINE_PIXELS_PER_SECOND as pps } from "@/timeline/scale";
import { ElementInteractionController, type ElementInteractionDeps } from "./element-interaction-controller";
import type { MouseEvent as ReactMouseEvent } from "react";

// A clip dragged within Main, while Main closes its gaps by itself, goes in at a cut and the others
// make room, as on a magnetic main track; before, it was put on a new track above.

const fps = { numerator: 30, denominator: 1 };
let dom: Window;
let editor: EditorCore;
let previousDocument: PropertyDescriptor | undefined;
let destroyController: (() => void) | undefined;

beforeEach(() => {
	dom = new Window();
	previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", { configurable: true, value: dom.document });
	EditorCore.reset();
	editor = EditorCore.createRenderOnly();
	editor.audio.dispose();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.overlay = [];
	host.tracks.audio = [];
	host.tracks.main.elements = [video("A", 0, 2), video("B", 2, 3), video("C", 5, 2)];
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(7), createdAt: date, updatedAt: date },
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" }, ripplesMain: true },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});

afterEach(async () => {
	try {
		destroyController?.();
		destroyController = undefined;
		EditorCore.reset();
		await dom.close();
	} finally {
		if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
		else Reflect.deleteProperty(globalThis, "document");
	}
});

const tracks = () => editor.scenes.getActiveScene().tracks;
const clipOf = (id: string) => tracks().main.elements.find((clip) => clip.id === id)!;
const order = () => [...tracks().main.elements].sort((a, b) => a.startTime - b.startTime)
	.map((clip) => `${clip.id}@${clip.startTime / t(1)}`);

function mouse(type: string, clientX: number) {
	dom.document.dispatchEvent(new dom.MouseEvent(type, { clientX, clientY: 30, button: 0 }));
}

function mouseDown(clientX: number) {
	return {
		button: 0, clientX, clientY: 30, stopPropagation() {}, preventDefault() {},
		currentTarget: { ownerDocument: dom.document, getBoundingClientRect: () => ({ left: clientX - 10 }) },
	} as unknown as ReactMouseEvent;
}

function mover({ closes = true }: { closes?: boolean } = {}) {
	const box = () => ({ left: 0, top: 0, width: 2000, height: 400 });
	const deps: ElementInteractionDeps = {
		viewport: {
			getZoomLevel: () => 1,
			getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: box }) as HTMLDivElement,
			getTracksContainerEl: () => ({ getBoundingClientRect: box }) as HTMLDivElement,
			getHeaderEl: () => null,
		},
		input: { isShiftHeld: () => false },
		scene: { getTracks: tracks, getActiveFps: () => fps },
		selection: {
			getSelected: () => editor.selection.getSelectedElements(),
			isSelected: (ref) => editor.selection.getSelectedElements().some(
				(item) => item.elementId === ref.elementId && item.trackId === ref.trackId,
			),
			select: (ref) => editor.selection.setSelectedElements({ elements: [ref] }),
			handleClick: () => {},
			selectMany: () => {}, clearKeyframeSelection: () => editor.selection.clearKeyframeSelection(),
		},
		playback: { getCurrentTime: () => editor.playback.getCurrentTime() },
		timeline: {
			moveElements: (args) => editor.timeline.moveElements(args),
			beginPreviewGesture: editor.timeline.beginPreviewGesture,
			mainCloses: () => closes,
			placeOnMain: (args) => editor.timeline.placeMainClips(args),
		},
		snap: { isEnabled: () => false },
	};
	const controller = new ElementInteractionController({ depsRef: { current: deps } });
	destroyController = () => controller.destroy();
	return controller;
}

/** Drags clip `id`, held `grip` seconds into it, until the pointer is at `toSeconds`. */
function drag(id: string, toSeconds: number, { controller = mover(), grip = 0 }: { controller?: ElementInteractionController; grip?: number } = {}) {
	const clip = clipOf(id);
	controller.onElementMouseDown({ event: mouseDown((clip.startTime / t(1) + grip) * pps + 10), element: clip, track: tracks().main });
	mouse("mousemove", toSeconds * pps);
	const shown = controller.view.kind === "dragging" ? controller.view.dropTarget : undefined;
	mouse("mouseup", toSeconds * pps);
	return shown;
}

test("the last clip dragged onto the first half of the first goes in first, the others make room, as one Undo step", () => {
	const shown = drag("C", 0.5);
	// While dragged, the cut it goes in at is shown on Main's row, not a line for a new track.
	expect(shown).toMatchObject({ trackIndex: 0, isNewTrack: false, atCut: true, xPosition: t(0) });
	expect(order()).toEqual(["C@0", "A@2", "B@4"]);
	expect(tracks().overlay).toHaveLength(0);
	editor.command.undo();
	expect(order()).toEqual(["A@0", "B@2", "C@5"]);
	expect(editor.command.canUndo()).toBe(false);
});

test("the first clip dragged past the middle of the last goes in last, with no gap at the start", () => {
	drag("A", 6.5);
	expect(order()).toEqual(["B@0", "C@3", "A@5"]);
});

test("a clip held in its middle and dragged to the very start goes in first: where it goes follows the pointer", () => {
	// Held 1.5 s in, its start would be before 0 and stops there; the pointer is on the first half of A.
	drag("B", 0.3, { grip: 1.5 });
	expect(order()).toEqual(["B@0", "A@3", "C@5"]);
});

test("a clip let go where it already is, or on its own neighbour's near half, changes nothing", () => {
	drag("B", 2.5);
	drag("B", 4.5);
	expect(order()).toEqual(["A@0", "B@2", "C@5"]);
	expect(editor.command.canUndo()).toBe(false);
	expect(tracks().overlay).toHaveLength(0);
});

test("with gaps left open on Main, a clip dragged onto another goes to a new track as before", () => {
	drag("C", 0.5, { controller: mover({ closes: false }) });
	expect(tracks().main.elements.map(({ id }) => id)).toEqual(["A", "B"]);
	expect(tracks().overlay.flatMap(({ elements }) => elements.map(({ id }) => id))).toEqual(["C"]);
});
