import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { EditorCore } from "@/core";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import { isTimelineGestureActive } from "@/timeline/gesture-state";
import { BASE_TIMELINE_PIXELS_PER_SECOND as pps } from "@/timeline/scale";
import { ElementInteractionController, type ElementInteractionDeps } from "./element-interaction-controller";
import { ResizeController, type ResizeConfig } from "./resize-controller";
import type { MouseEvent as ReactMouseEvent } from "react";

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
	host.tracks.main.elements = [video("lead", 0, 1), video("clip", 2, 3)];
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(5), createdAt: date, updatedAt: date },
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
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
const clip = () => tracks().main.elements.find(({ id }) => id === "clip")!;

function mouse(type: string, clientX: number, button = 0) {
	dom.document.dispatchEvent(new dom.MouseEvent(type, { clientX, clientY: 30, button }));
}

function mouseDown(clientX: number, button = 0) {
	return {
		button, clientX, clientY: 30, stopPropagation() {}, preventDefault() {},
		currentTarget: {
			ownerDocument: dom.document,
			getBoundingClientRect: () => ({ left: clientX - 10 }),
		},
	} as unknown as ReactMouseEvent;
}

function mover({ scroll = { scrollLeft: 0, scrollTop: 0 }, onHeldAtMainStart }: { scroll?: { scrollLeft: number; scrollTop: number }; onHeldAtMainStart?: () => void } = {}) {
	const box = () => ({ left: 0, top: 0, width: 1000, height: 400 });
	const deps: ElementInteractionDeps = {
		viewport: {
			getZoomLevel: () => 1,
			getTracksScrollEl: () => ({ ...scroll, getBoundingClientRect: box }) as HTMLDivElement,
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
			onHeldAtMainStart,
		},
		snap: { isEnabled: () => false },
	};
	const controller = new ElementInteractionController({ depsRef: { current: deps } });
	destroyController = () => controller.destroy();
	return controller;
}

function resizer(overrides: Partial<ResizeConfig> = {}) {
	const config: ResizeConfig = {
		zoomLevel: 1, snappingEnabled: false, isShiftHeld: () => false, getSceneTracks: tracks,
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(), getActiveProjectFps: () => fps,
		selectedElements: [],
		beginPreviewGesture: editor.timeline.beginPreviewGesture,
		discardPreview: () => editor.timeline.discardPreview(),
		previewElements: (updates) => editor.timeline.previewElementUpdates({ updates }),
		commitElements: (updates) => editor.timeline.updateElements({ updates }),
		...overrides,
	};
	resizeConfig = config;
	const controller = new ResizeController({ configRef: { current: config } });
	destroyController = () => controller.destroy();
	return controller;
}

/** The config the last `resizer()` reads live: a test changes its zoom mid-trim. */
let resizeConfig: ResizeConfig;

test.each(["middle press", "secondary release", "window blur"] as const)("clip move does not commit on %s", (interruption) => {
	const controller = mover();
	controller.onElementMouseDown({
		event: mouseDown(2 * pps + 10, interruption === "middle press" ? 1 : 0),
		element: clip(), track: tracks().main,
	});
	mouse("mousemove", 3 * pps + 10);
	if (interruption === "window blur") dom.dispatchEvent(new dom.Event("blur"));
	const button = interruption === "secondary release" ? 2 : interruption === "middle press" ? 1 : 0;
	mouse("mouseup", 3 * pps + 10, button);
	expect(clip().startTime).toBe(t(2));
	expect(editor.command.canUndo()).toBe(false);
	expect(controller.view.kind).toBe(interruption === "secondary release" ? "dragging" : "idle");
});

test("a dragged clip follows the tracks scrolling under a still pointer, not only the next move (#1418)", async () => {
	const scroll = { scrollLeft: 0, scrollTop: 0 };
	const controller = mover({ scroll });
	controller.onElementMouseDown({ event: mouseDown(2 * pps + 10), element: clip(), track: tracks().main });
	// Pressed, not yet dragged: a scroll does not start a drag.
	controller.followScroll();
	expect(controller.view.kind).toBe("idle");
	mouse("mousemove", 3 * pps + 10);
	const at = () => controller.view.kind === "dragging" ? controller.view.currentTime : null;
	expect(at()).toBe(t(3));
	// Edge scrolling moves the tracks one second; the pointer stays where it is.
	scroll.scrollLeft = pps;
	controller.followScroll();
	expect(at()).toBe(t(4));
	mouse("mouseup", 3 * pps + 10);
	expect(clip().startTime).toBe(t(4));
	// Not dragging: a scroll moves nothing.
	controller.followScroll();
	expect(controller.view.kind).toBe("idle");
	// The timeline runs it on every scroll of the tracks while a clip is dragged.
	const hook = await Bun.file(new URL("../hooks/element/use-element-interaction.ts", import.meta.url)).text();
	expect(hook).toMatch(/if \(!isElementDragging \|\| !scrollEl\) return;\s*const follow = \(\) => controller\.followScroll\(\);\s*scrollEl\.addEventListener\("scroll", follow, \{ passive: true \}\);\s*return \(\) => scrollEl\.removeEventListener\("scroll", follow\);\s*\}, \[isElementDragging, controller, tracksScrollRef\]\);/);
});

test.each(["secondary press", "secondary release", "window blur"] as const)("trim does not commit on %s", (interruption) => {
	const controller = resizer();
	controller.onResizeStart({
		event: mouseDown(5 * pps, interruption === "secondary press" ? 2 : 0),
		element: clip(), track: tracks().main, side: "right",
	});
	mouse("mousemove", 4 * pps);
	if (interruption === "window blur") dom.dispatchEvent(new dom.Event("blur"));
	mouse("mouseup", 4 * pps, interruption === "window blur" ? 0 : 2);
	expect(clip().duration).toBe(t(3));
	expect(editor.command.canUndo()).toBe(false);
	expect(editor.timeline.isPreviewActive()).toBe(interruption === "secondary release");
});

// A draft waits while a gesture runs (#1135): one applied between the press and the first move was
// lost when the trim or move committed on release.
test.each(["trim", "move", "click"] as const)("a %s counts as a timeline gesture from the press to the release", (kind) => {
	const press = () => kind === "trim"
		? resizer().onResizeStart({ event: mouseDown(2 * pps), element: clip(), track: tracks().main, side: "left" })
		: mover().onElementMouseDown({ event: mouseDown(2 * pps + 10), element: clip(), track: tracks().main });
	press();
	expect(isTimelineGestureActive()).toBe(true);
	if (kind !== "click") {
		mouse("mousemove", 2.5 * pps + 10);
		expect(isTimelineGestureActive()).toBe(true);
	}
	mouse("mouseup", kind === "click" ? 2 * pps + 10 : 2.5 * pps + 10);
	expect(isTimelineGestureActive()).toBe(false);
	// A press the window loses before any move ends too.
	press();
	dom.dispatchEvent(new dom.Event("blur"));
	expect(isTimelineGestureActive()).toBe(false);
});

test("clip move uses the drop position under the pointer after scrolling", () => {
	const scroll = { scrollLeft: 0, scrollTop: 0 };
	const controller = mover({ scroll });
	controller.onElementMouseDown({ event: mouseDown(2 * pps + 10), element: clip(), track: tracks().main });
	mouse("mousemove", 3 * pps + 10);
	scroll.scrollLeft = pps;
	mouse("mouseup", 3 * pps + 10);
	expect(clip().startTime).toBe(t(4));
	editor.command.undo();
	expect(clip().startTime).toBe(t(2));
	expect(editor.command.canUndo()).toBe(false);
});

test("a trim previews once per frame it reaches and builds its snap points once", () => {
	const scene = tracks();
	let reads = 0;
	// Snap points read every clip of a track: count those reads.
	const counted = { ...scene, main: { ...scene.main, get elements() { reads++; return scene.main.elements; } } };
	let previews = 0;
	const snapPoints: unknown[] = [];
	const controller = resizer({
		zoomLevel: 10, snappingEnabled: true, getSceneTracks: () => counted,
		previewElements: (updates) => { previews++; editor.timeline.previewElementUpdates({ updates }); },
		onSnapPointChange: (point) => snapPoints.push(point),
	});
	const right = 5 * 10 * pps;
	const frame = (10 * pps) / 30;
	controller.onResizeStart({ event: mouseDown(right), element: clip(), track: tracks().main, side: "right" });
	mouse("mousemove", right - frame);
	const readsAfterFirstMove = reads;
	for (const x of [right - frame - 1, right - frame - 2, right - 2 * frame, right - 2 * frame - 1]) {
		mouse("mousemove", x);
	}
	expect(previews).toBe(2);
	expect(reads).toBe(readsAfterFirstMove);
	expect(snapPoints).toEqual([null, null, null, null, null]);
	mouse("mouseup", right - 2 * frame - 1);
	expect(clip().duration).toBe(t(3 - 2 / 30));
});

test("a trimmed edge of media without words snaps into the quiet next to its sound, once the levels arrive", async () => {
	const snapPoints: ({ type: string } | null)[] = [];
	let asked = 0;
	const controller = resizer({
		zoomLevel: 10, snappingEnabled: true,
		onSnapPointChange: (point) => snapPoints.push(point),
		getSounds: () => {
			asked++;
			return Promise.resolve([{ text: "", start: 0.2, end: 2.3 }]);
		},
	});
	const at = (seconds: number) => seconds * 10 * pps;
	controller.onResizeStart({ event: mouseDown(at(5)), element: clip(), track: tracks().main, side: "right" });
	await Promise.resolve();
	await Promise.resolve();
	// The clip starts at 2 s, so its sound ends at 4.3 s on the timeline; unsnapped, 4.318 s rounds to 4.333 s.
	mouse("mousemove", at(4.318));
	mouse("mouseup", at(4.318));
	expect(asked).toBe(1);
	expect(snapPoints.at(-2)?.type).toBe("silence");
	expect(clip().duration).toBe(t(3 - 21 / 30));
});

test("media with words snaps to its words, and a trim never waits for its levels", () => {
	let asked = 0;
	const snapPoints: ({ type: string } | null)[] = [];
	const controller = resizer({
		zoomLevel: 10, snappingEnabled: true,
		onSnapPointChange: (point) => snapPoints.push(point),
		getWords: () => [{ text: "hi", start: 0.2, end: 2.3 }],
		getSounds: () => {
			asked++;
			return undefined;
		},
	});
	const at = (seconds: number) => seconds * 10 * pps;
	controller.onResizeStart({ event: mouseDown(at(5)), element: clip(), track: tracks().main, side: "right" });
	mouse("mousemove", at(4.318));
	mouse("mouseup", at(4.318));
	expect(asked).toBe(0);
	expect(snapPoints.at(-2)?.type).toBe("word");
	expect(clip().duration).toBe(t(3 - 21 / 30));
});

test("without snapping, the same trim lands on the nearest frame instead", () => {
	const controller = resizer({ zoomLevel: 10, getSounds: () => Promise.resolve([{ text: "", start: 0.2, end: 2.3 }]) });
	const at = (seconds: number) => seconds * 10 * pps;
	controller.onResizeStart({ event: mouseDown(at(5)), element: clip(), track: tracks().main, side: "right" });
	mouse("mousemove", at(4.318));
	mouse("mouseup", at(4.318));
	expect(clip().duration).toBe(t(3 - 20 / 30));
});

describe("the first clip on Main always starts at 0, and a trim or drag it holds back says so", () => {
	const lead = () => tracks().main.elements.find(({ id }) => id === "lead")!;
	const counter = () => {
		const calls = { count: 0 };
		return { calls, hint: () => { calls.count++; } };
	};

	test("dragging the first Main clip to the right leaves it at 0 and gives the hint; the second clip moves without one", () => {
		const { calls, hint } = counter();
		const controller = mover({ onHeldAtMainStart: hint });
		controller.onElementMouseDown({ event: mouseDown(10), element: lead(), track: tracks().main });
		mouse("mousemove", pps / 2 + 10);
		mouse("mouseup", pps / 2 + 10);
		expect(lead().startTime).toBe(t(0));
		expect(calls.count).toBe(1);

		controller.onElementMouseDown({ event: mouseDown(2 * pps + 10), element: clip(), track: tracks().main });
		mouse("mousemove", 3 * pps + 10);
		mouse("mouseup", 3 * pps + 10);
		expect(clip().startTime).toBe(t(3));
		expect(calls.count).toBe(1);
	});

	test("dragging both Main clips to the right holds them and gives the hint (#958)", () => {
		const { calls, hint } = counter();
		editor.selection.setSelectedElements({ elements: [
			{ trackId: tracks().main.id, elementId: "lead" }, { trackId: tracks().main.id, elementId: "clip" },
		] });
		const controller = mover({ onHeldAtMainStart: hint });
		controller.onElementMouseDown({ event: mouseDown(2 * pps + 10), element: clip(), track: tracks().main });
		mouse("mousemove", 3 * pps + 10);
		mouse("mouseup", 3 * pps + 10);
		expect([lead().startTime, clip().startTime]).toEqual([t(0), t(2)]);
		expect(calls.count).toBe(1);
	});

	test("trimming the first Main clip's start keeps it at 0 and gives the hint; trimming the second clip's start does not (#957)", () => {
		const { calls, hint } = counter();
		const controller = resizer({ onHeldAtMainStart: hint });
		controller.onResizeStart({ event: mouseDown(0), element: lead(), track: tracks().main, side: "left" });
		mouse("mousemove", pps / 2);
		mouse("mouseup", pps / 2);
		expect([lead().startTime, lead().duration]).toEqual([t(0), t(0.5)]);
		expect(calls.count).toBe(1);

		controller.onResizeStart({ event: mouseDown(2 * pps), element: clip(), track: tracks().main, side: "left" });
		mouse("mousemove", 2.5 * pps);
		mouse("mouseup", 2.5 * pps);
		expect([clip().startTime, clip().duration]).toEqual([t(2.5), t(2.5)]);
		expect(calls.count).toBe(1);
	});
});

/** The scrolling tracks area, as a trim reads it: where it is on screen, its scroll, and its scroll events. */
function tracksViewport(scrollLeft: number, left = 0) {
	const listeners = new Set<() => void>();
	return {
		scrollLeft,
		getBoundingClientRect: () => ({ left }),
		addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
		removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
		/** The area scrolled to `left`, as edge scrolling does while the pointer stays still. */
		scrollTo(left: number) {
			this.scrollLeft = left;
			for (const listener of [...listeners]) listener();
		},
		listening: () => listeners.size,
	};
}

test("a trim follows the timeline scrolling under the pointer, so an edge goes past what is in view (#1419)", () => {
	const viewport = tracksViewport(100, 40);
	const controller = resizer({ getTracksViewport: () => viewport as unknown as HTMLElement });
	controller.onResizeStart({ event: mouseDown(2 * pps), element: clip(), track: tracks().main, side: "left" });
	expect(controller.getPointerX()).toBe(2 * pps);
	// Edge scrolling moves the timeline one second while the pointer stays still: the edge follows.
	viewport.scrollTo(100 + pps);
	const preview = () => editor.timeline.getPreviewTracks()?.main.elements.find(({ id }) => id === "clip");
	expect([preview()?.startTime, preview()?.duration]).toEqual([t(3), t(2)]);
	// The pointer's own travel adds to it.
	mouse("mousemove", 2.5 * pps);
	expect(controller.getPointerX()).toBe(2.5 * pps);
	expect([preview()?.startTime, preview()?.duration]).toEqual([t(3.5), t(1.5)]);
	mouse("mouseup", 2.5 * pps);
	expect([clip().startTime, clip().duration]).toEqual([t(3.5), t(1.5)]);
	// Released: scrolling no longer trims, and nothing listens.
	expect(controller.getPointerX()).toBeNull();
	expect(viewport.listening()).toBe(0);
	viewport.scrollTo(100);
	expect([clip().startTime, clip().duration]).toEqual([t(3.5), t(1.5)]);
});

test("a zoom during a trim keeps the edge under the pointer (#1419)", () => {
	const viewport = tracksViewport(0);
	const controller = resizer({ getTracksViewport: () => viewport as unknown as HTMLElement });
	controller.onResizeStart({ event: mouseDown(2 * pps), element: clip(), track: tracks().main, side: "left" });
	mouse("mousemove", 3 * pps);
	const preview = () => editor.timeline.getPreviewTracks()?.main.elements.find(({ id }) => id === "clip");
	expect([preview()?.startTime, preview()?.duration]).toEqual([t(3), t(2)]);
	// Zoomed in twice around the pointer: 3 s stays under it, the view scrolls to keep it there.
	resizeConfig.zoomLevel = 2;
	viewport.scrollTo(3 * pps);
	expect([preview()?.startTime, preview()?.duration]).toEqual([t(3), t(2)]);
	// A pointer move is worth half the time now.
	mouse("mousemove", 4 * pps);
	expect([preview()?.startTime, preview()?.duration]).toEqual([t(3.5), t(1.5)]);
	mouse("mouseup", 4 * pps);
	expect([clip().startTime, clip().duration]).toEqual([t(3.5), t(1.5)]);
});

test("while a trim shortens the last clip, the timeline's previewed length follows it; the committed one waits (#1419)", () => {
	const controller = resizer();
	controller.onResizeStart({ event: mouseDown(5 * pps), element: clip(), track: tracks().main, side: "right" });
	mouse("mousemove", 4.5 * pps);
	expect([editor.timeline.getPreviewTotalDuration(), editor.timeline.getTotalDuration()]).toEqual([t(4.5), t(5)]);
	mouse("mouseup", 4.5 * pps);
	expect([editor.timeline.getPreviewTotalDuration(), editor.timeline.getTotalDuration()]).toEqual([t(4.5), t(4.5)]);
});

test("the timeline widens ahead of a trimmed edge so edge scrolling can follow it, and the trim's pointer drives it (#1419)", async () => {
	const source = await Bun.file(new URL("../components/index.tsx", import.meta.url)).text();
	expect(source).toContain("time: Math.max(timelineDuration, trimmedDuration),");
	expect(source).toContain("current.timeline.getPreviewTotalDuration()");
	expect(source).toMatch(/useEdgeAutoScroll\(\{\s*isActive: isResizing,\s*getMouseClientX: getResizePointerX,/);
});
