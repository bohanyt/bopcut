import { afterEach, expect, test } from "bun:test";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { ElementRef, SceneTracks, VideoElement } from "@/timeline";
import { TIMELINE_DRAG_THRESHOLD_PX } from "@/timeline/components/interaction";
import { mediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { ElementInteractionController, type ElementInteractionDeps } from "./element-interaction-controller";

const DRAG = TIMELINE_DRAG_THRESHOLD_PX + 2;
const video = (id: string, start = 0): VideoElement => ({
	id, type: "video", name: id, mediaId: id,
	startTime: mediaTime({ ticks: start }), duration: mediaTime({ ticks: 30_000 }),
	trimStart: ZERO_MEDIA_TIME, trimEnd: ZERO_MEDIA_TIME,
	params: { "transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0, opacity: 1 },
});
const scene = (elements: VideoElement[]): SceneTracks => ({
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements }, audio: [], overlay: [],
});
let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

function harness(initial: SceneTracks, selected: ElementRef[]) {
	let tracks = initial;
	const page = Object.assign(new EventTarget(), { activeElement: null });
	const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", { configurable: true, value: page });
	const box = () => ({ left: 0, top: 0, width: 800, height: 400 });
	const commits: unknown[] = [];
	const deps: ElementInteractionDeps = {
		viewport: {
			getZoomLevel: () => 1,
			getTracksScrollEl: () => ({ scrollLeft: 0, getBoundingClientRect: box }) as HTMLDivElement,
			getTracksContainerEl: () => ({ getBoundingClientRect: box }) as HTMLDivElement,
			getHeaderEl: () => ({ getBoundingClientRect: () => ({ height: 0 }) }) as HTMLElement,
		},
		input: { isShiftHeld: () => false },
		scene: { getTracks: () => tracks, getActiveFps: () => ({ numerator: 30, denominator: 1 }) },
		selection: {
			getSelected: () => selected,
			isSelected: (ref) => selected.some((s) => s.elementId === ref.elementId && s.trackId === ref.trackId),
			select: () => {}, handleClick: () => {}, selectMany: (refs) => { selected.splice(0, selected.length, ...refs); }, clearKeyframeSelection: () => {},
		},
		playback: { getCurrentTime: () => ZERO_MEDIA_TIME },
		timeline: { moveElements: (args) => { commits.push(args); }, beginPreviewGesture: () => ({ finish: () => {}, cancel: () => {} }) },
		snap: { isEnabled: () => false },
	};
	const controller = new ElementInteractionController({ depsRef: { current: deps } });
	cleanup = () => { controller.destroy(); if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc); else Reflect.deleteProperty(globalThis, "document"); };
	const mouseDown = (id: string, keys: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) => {
		const el = tracks.main.elements.find((e) => e.id === id)!;
		controller.onElementMouseDown({
			event: {
				button: 0, clientX: 100, clientY: 100, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...keys,
				stopPropagation: () => {},
				currentTarget: { ownerDocument: page, getBoundingClientRect: () => ({ left: 100, top: 100 }) },
			} as unknown as ReactMouseEvent,
			element: el, track: tracks.main,
		});
	};
	const dragAndUp = (beforeUp?: (h: { setTracks: (n: SceneTracks) => void }) => void) => {
		page.dispatchEvent(Object.assign(new Event("mousemove"), { clientX: 100 + DRAG, clientY: 100 }));
		beforeUp?.({ setTracks: (n) => { tracks = n; } });
		page.dispatchEvent(Object.assign(new Event("mouseup"), { button: 0, clientX: 100 + DRAG * 2, clientY: 100 }));
	};
	const move = (clientX: number, clientY: number) => page.dispatchEvent(Object.assign(new Event("mousemove"), { clientX, clientY }));
	/** A pointer down on a clip (a finger by default); answers whether it was stopped. */
	const pointerDown = (id: string, { pointerId = 7, pointerType = "touch" }: { pointerId?: number; pointerType?: string } = {}) => {
		const el = tracks.main.elements.find((e) => e.id === id)!;
		let stopped = false;
		controller.onElementMouseDown({
			event: {
				pointerType, pointerId, button: 0, clientX: 100, clientY: 100, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
				stopPropagation: () => { stopped = true; },
				currentTarget: { ownerDocument: page, getBoundingClientRect: () => ({ left: 100, top: 100 }) },
			} as unknown as ReactMouseEvent,
			element: el, track: tracks.main,
		});
		return stopped;
	};
	const pointer = (type: "pointermove" | "pointerup" | "pointercancel", pointerId: number, clientX = 100) =>
		page.dispatchEvent(Object.assign(new Event(type), { pointerId, button: 0, clientX, clientY: 100 }));
	return { commits, mouseDown, dragAndUp, move, pointerDown, pointer, controller, deps, idle: () => controller.view.kind === "idle" };
}

test("a finger on a selected clip drags it; a second finger does not, and the press is not stopped (a long press opens the menu)", () => {
	const h = harness(scene([video("a")]), [{ trackId: "main", elementId: "a" }]);
	expect(h.pointerDown("a")).toBe(false);
	h.pointer("pointermove", 9, 100 + DRAG * 3);
	expect(h.idle()).toBe(true);
	// Mouse events do not move a drag a finger started.
	h.move(100 + DRAG * 3, 100);
	expect(h.idle()).toBe(true);
	h.pointer("pointermove", 7, 100 + DRAG);
	expect(h.controller.view.kind).toBe("dragging");
	h.pointer("pointerup", 9, 100 + DRAG * 2);
	expect(h.commits.length).toBe(0);
	h.pointer("pointerup", 7, 100 + DRAG * 2);
	expect(h.commits.length).toBe(1); expect(h.idle()).toBe(true);
});
test("the browser taking the touch over cancels the drag", () => {
	const h = harness(scene([video("a")]), [{ trackId: "main", elementId: "a" }]);
	// As the timeline does: cancelling the gesture ends it.
	h.deps.timeline.beginPreviewGesture = (onCancel) => ({ finish: () => {}, cancel: onCancel });
	h.pointerDown("a");
	h.pointer("pointermove", 7, 100 + DRAG);
	expect(h.controller.view.kind).toBe("dragging");
	h.pointer("pointercancel", 9);
	expect(h.controller.view.kind).toBe("dragging");
	h.pointer("pointercancel", 7);
	expect(h.idle()).toBe(true);
	h.pointer("pointerup", 7, 100 + DRAG * 2);
	expect(h.commits.length).toBe(0);
});
test("a finger on a clip not selected starts nothing (it pans, a tap selects); the tap's mouse down is left out, a real mouse still drags", () => {
	const h = harness(scene([video("a")]), []);
	h.pointerDown("a");
	expect(h.idle()).toBe(true);
	h.mouseDown("a");
	expect(h.idle()).toBe(true);
	h.pointerDown("a", { pointerType: "mouse", pointerId: 1 });
	expect(h.idle()).toBe(true);
	h.mouseDown("a"); h.dragAndUp();
	expect(h.commits.length).toBe(1); expect(h.idle()).toBe(true);
});

test("normal drag commits moveElements once", () => {
	const h = harness(scene([video("a")]), [{ trackId: "main", elementId: "a" }]);
	h.mouseDown("a"); h.dragAndUp();
	expect(h.commits.length).toBe(1); expect(h.idle()).toBe(true);
});
test("clip removed before mouseup does not commit", () => {
	const h = harness(scene([video("a")]), [{ trackId: "main", elementId: "a" }]);
	h.mouseDown("a"); h.dragAndUp((x) => x.setTracks(scene([])));
	expect(h.commits.length).toBe(0); expect(h.idle()).toBe(true);
});
test("track removed before mouseup does not commit", () => {
	const main = scene([video("a")]).main;
	const h = harness(scene([video("a")]), [{ trackId: "main", elementId: "a" }]);
	h.mouseDown("a"); h.dragAndUp((x) => x.setTracks({ ...scene([video("a")]), main: { ...main, id: "replaced" } }));
	expect(h.commits.length).toBe(0); expect(h.idle()).toBe(true);
});
test("one of two dragged clips removed before mouseup does not commit", () => {
	const h = harness(scene([video("a"), video("b", 60_000)]), [{ trackId: "main", elementId: "a" }, { trackId: "main", elementId: "b" }]);
	h.mouseDown("a"); h.dragAndUp((x) => x.setTracks(scene([video("a")])));
	expect(h.commits.length).toBe(0); expect(h.idle()).toBe(true);
});

test("the drag view stays the same object while what it shows is the same, and the pointer x is live", () => {
	const h = harness(scene([video("a"), video("b", 60_000)]), [{ trackId: "main", elementId: "a" }]);
	h.mouseDown("a");
	h.move(100 + DRAG, 100);
	const first = h.controller.view;
	h.move(100 + DRAG + 0.2, 100);
	expect(h.controller.view).toBe(first);
	expect(h.controller.getPointerX()).toBe(100 + DRAG + 0.2);
	h.move(100 + DRAG + 40, 100);
	const later = h.controller.view;
	expect(later).not.toBe(first);
	if (first.kind !== "dragging" || later.kind !== "dragging") throw new Error("Expected a drag");
	// The moving clips and their tracks are worked out once per drag.
	expect(later.memberTimeOffsets).toBe(first.memberTimeOffsets);
	h.move(100 + DRAG + 40, 130);
	expect(h.controller.view).not.toBe(later);
	// Release, so the drag's timeline gesture ends with the test.
	h.dragAndUp();
	expect(h.idle()).toBe(true);
});

test("after a drag of one clip, a click on another clip that started no press here (its edge zone) still selects it", () => {
	const picked: string[] = [];
	const h = harness(scene([video("a"), video("b", 30_000)]), [{ trackId: "main", elementId: "a" }]);
	h.deps.selection.select = (ref) => { picked.push(ref.elementId); };
	const click = (id: string) => h.controller.onElementClick({
		event: { stopPropagation: () => {}, metaKey: false, ctrlKey: false, shiftKey: false } as unknown as ReactMouseEvent,
		element: video(id), track: scene([]).main,
	});
	h.mouseDown("a"); h.dragAndUp();
	// The drag ended off its clip, so no click came for it; the next click is on b's edge zone.
	click("b");
	expect(picked).toEqual(["b"]);
	// The click ending a drag on its own clip is still not a click (here a clip that was not selected).
	h.deps.selection.isSelected = () => false;
	h.mouseDown("a"); h.dragAndUp();
	const afterDrag = [...picked];
	click("a");
	expect(picked).toEqual(afterDrag);
});

test("a drag released off its clip leaves no stale state: a later click on that clip's edge zone selects it", async () => {
	const picked: string[] = [];
	const h = harness(scene([video("a"), video("b", 30_000)]), []);
	h.deps.selection.isSelected = () => false;
	h.deps.selection.select = (ref) => { picked.push(ref.elementId); };
	h.mouseDown("a"); h.dragAndUp();
	// No click came (released on empty track); the person clicks elsewhere, then on a's edge zone.
	await new Promise((resolve) => setTimeout(resolve, 0));
	picked.length = 0;
	h.controller.onElementClick({
		event: { stopPropagation: () => {}, metaKey: false, ctrlKey: false, shiftKey: false } as unknown as ReactMouseEvent,
		element: video("a"), track: scene([]).main,
	});
	expect(picked).toEqual(["a"]);
});

test("Ctrl on a clip adds it to the selection once: its click after the press changes nothing", () => {
	const toggles: string[] = [];
	const h = harness(scene([video("a"), video("b", 30_000)]), [{ trackId: "main", elementId: "a" }]);
	h.deps.selection.handleClick = ({ elementId, isMultiKey }) => { toggles.push(`${elementId}:${isMultiKey}`); };
	h.deps.selection.select = (ref) => { toggles.push(`select ${ref.elementId}`); };
	h.mouseDown("b", { ctrlKey: true });
	h.controller.onElementClick({
		event: { stopPropagation: () => {}, metaKey: false, ctrlKey: true, shiftKey: false } as unknown as ReactMouseEvent,
		element: video("b"), track: scene([]).main,
	});
	expect(toggles).toEqual(["b:true"]);
});

test("Ctrl+Shift+click picks every clip on the track and drags them together; with Alt it adds the track", () => {
	const selected: ElementRef[] = [];
	const h = harness(scene([video("a"), video("b", 30_000), video("c", 60_000)]), selected);
	h.mouseDown("b", { ctrlKey: true, shiftKey: true });
	expect(selected.map(({ elementId }) => elementId)).toEqual(["a", "b", "c"]);
	h.dragAndUp();
	expect((h.commits[0] as { moves: { elementId: string }[] }).moves.map(({ elementId }) => elementId).sort()).toEqual(["a", "b", "c"]);

	const kept: ElementRef[] = [{ trackId: "captions", elementId: "cap" }, { trackId: "main", elementId: "a" }];
	const h2 = harness(scene([video("a"), video("b", 30_000)]), kept);
	h2.mouseDown("a", { ctrlKey: true, shiftKey: true, altKey: true });
	expect(kept).toEqual([{ trackId: "captions", elementId: "cap" }, { trackId: "main", elementId: "a" }, { trackId: "main", elementId: "b" }]);
});
