import { afterEach, expect, test } from "bun:test";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { FrameRate } from "opencut-wasm";
import type { VideoElement } from "@/timeline";
import type { ScalarAnimationKey, SelectedKeyframeRef } from "@/animation/types";
import { TIMELINE_DRAG_THRESHOLD_PX } from "@/timeline/components/interaction";
import { isTimelineGestureActive } from "@/timeline/gesture-state";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { addMediaTime, mediaTime, roundFrameTicks, roundFrameTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { currentEdgeScrollDrag, startEdgeScrollDrag } from "@/timeline/edge-scroll-drag";
import { KeyframeDragController, type KeyframeDragConfig } from "./keyframe-drag-controller";

const DRAG = TIMELINE_DRAG_THRESHOLD_PX + 2;
const PPS = BASE_TIMELINE_PIXELS_PER_SECOND;
const START = 400;
const PARAMS = {
	"transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1,
	"transform.rotate": 0, opacity: 1,
};
const NTSC = { numerator: 30_000, denominator: 1_001 };
const FILM = { numerator: 24_000, denominator: 1_001 };
const D = [17, 31, 53, 89, 127, 211, 333, 401, 503, 607, 733, 811, 919, 1003, 1111, 1203, 1309, 1417, 1501, 1619];

let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; });

const keyRef = (id: string): SelectedKeyframeRef => ({ trackId: "main", elementId: "c", propertyPath: "opacity", keyframeId: id });
const clip = (start: number, keyTicks: number[], duration = 600_000): VideoElement => ({
	id: "c", type: "video", name: "c", mediaId: "m",
	startTime: mediaTime({ ticks: start }), duration: mediaTime({ ticks: duration }),
	trimStart: ZERO_MEDIA_TIME, trimEnd: ZERO_MEDIA_TIME, params: PARAMS,
	animations: { opacity: { keys: keyTicks.map<ScalarAnimationKey>((time, i) => ({
		id: `k${i}`, time: mediaTime({ ticks: time }), value: 1, segmentToNext: "linear", tangentMode: "flat",
	})) } },
});

/** The timeline's tracks area: 100 px from the page's left edge, scrolled `scrollLeft`. */
const tracksArea = () => Object.assign(new EventTarget(), { scrollLeft: 0, getBoundingClientRect: () => ({ left: 100 }) });

function harness(element: VideoElement, fps: FrameRate, selected = [keyRef("k0")], grabbed = selected, viewport: ReturnType<typeof tracksArea> | null = null) {
	const view = new EventTarget();
	const page = Object.assign(new EventTarget(), { activeElement: null, defaultView: view });
	const commits: unknown[] = [];
	let cancelPrevious: (() => void) | undefined;
	const prev = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", { configurable: true, value: page });
	const cfg: KeyframeDragConfig = {
		zoomLevel: 1, getFps: () => fps, element, displayedStartTime: element.startTime, selectedKeyframes: selected,
		isKeyframeSelected: () => true, setKeyframeSelection: () => {}, toggleKeyframeSelection: () => {},
		selectKeyframeRange: () => {}, executeCommand: (command) => { commits.push(command); },
		beginPreviewGesture: (cancel) => {
			cancelPrevious?.();
			cancelPrevious = cancel;
			return { finish: () => { cancelPrevious = undefined; }, cancel };
		},
		seek: () => {}, getTotalDuration: () => mediaTime({ ticks: 1_000_000 }),
	};
	const c = new KeyframeDragController({ configRef: { current: cfg } });
	const before = cleanup;
	cleanup = () => {
		c.destroy();
		if (prev) Object.defineProperty(globalThis, "document", prev);
		else Reflect.deleteProperty(globalThis, "document");
		before?.();
	};
	const press = ({ button = 0, pointer }: { button?: number; pointer?: { pointerType: string; pointerId: number } }) => c.onKeyframeMouseDown({
		event: { button, clientX: START, clientY: 0, metaKey: false, ctrlKey: false, shiftKey: false, ...pointer,
			preventDefault: () => {}, stopPropagation: () => {},
			currentTarget: { ownerDocument: page, closest: (selector: string) => (selector === "[data-timeline-tracks]" ? viewport : null) } } as unknown as ReactMouseEvent,
		keyframes: grabbed,
	});
	const down = (button = 0) => press({ button });
	const fingerDown = (pointerId: number) => press({ pointer: { pointerType: "touch", pointerId } });
	const finger = ({ type, x, pointerId }: { type: string; x: number; pointerId: number }) =>
		page.dispatchEvent(Object.assign(new Event(type), { clientX: x, pointerId, button: 0 }));
	const move = (x: number) => page.dispatchEvent(Object.assign(new Event("mousemove"), { clientX: x }));
	const up = (button = 0) => page.dispatchEvent(Object.assign(new Event("mouseup"), { button }));
	const drag = (x: number) => { down(); move(START + DRAG); move(x); return c.keyframeDragState.deltaTicks; };
	const xFor = (ticks: number) => START + (ticks / TICKS_PER_SECOND) * PPS;
	return { drag, move, down, up, finger, fingerDown, view, commits, xFor, destroy: () => c.destroy(), state: () => c.keyframeDragState, raw: (x: number) => Math.round(((x - START) / PPS) * TICKS_PER_SECOND) };
}

test("grabbed key anchors frame snapping when it is not the first selected key", () => {
	const fps = NTSC;
	const offFrame = 55_555;
	const onFrame = roundFrameTime({ time: mediaTime({ ticks: 30_000 }), fps });
	expect(roundFrameTime({ time: mediaTime({ ticks: offFrame }), fps })).not.toBe(mediaTime({ ticks: offFrame }));
	const sel = [keyRef("k0"), keyRef("k1")];
	const element = clip(0, [offFrame, onFrame]);
	const anchor = addMediaTime({ a: element.startTime, b: onFrame });
	const h = harness(element, fps, sel, [keyRef("k1")]);
	for (const raw of D) {
		const landed = addMediaTime({ a: anchor, b: mediaTime({ ticks: h.drag(h.xFor(raw)) }) });
		expect(landed).toBe(roundFrameTime({ time: landed, fps }));
	}
});

test("fractional fps: anchor timeline time stays on frame grid for many drags", () => {
	for (const fps of [NTSC, FILM]) {
		const rel = roundFrameTime({ time: mediaTime({ ticks: 55_555 }), fps });
		const element = clip(12_345, [rel]);
		const anchor = addMediaTime({ a: element.startTime, b: rel });
		const h = harness(element, fps);
		for (const raw of D) {
			const landed = addMediaTime({ a: anchor, b: mediaTime({ ticks: h.drag(h.xFor(raw)) }) });
			expect(landed).toBe(roundFrameTime({ time: landed, fps }));
		}
	}
});

test("30 fps on-frame keys match roundFrameTicks delta snapping", () => {
	const fps = { numerator: 30, denominator: 1 };
	const step = TICKS_PER_SECOND / 30;
	const h = harness(clip(step * 4, [step * 10]), fps);
	for (const raw of D) {
		const x = h.xFor(raw);
		expect(h.drag(x)).toBe(roundFrameTicks({ ticks: h.raw(x), fps }));
	}
});

test("two keyframes keep their spacing while dragging", () => {
	const t0 = roundFrameTime({ time: mediaTime({ ticks: 20_000 }), fps: NTSC });
	const t1 = roundFrameTime({ time: mediaTime({ ticks: 80_000 }), fps: NTSC });
	const sel = [keyRef("k0"), keyRef("k1")];
	const h = harness(clip(0, [t0, t1]), NTSC, sel);
	h.down(); h.move(START + DRAG); h.move(START + 90);
	const d = h.state().deltaTicks;
	expect(addMediaTime({ a: t1, b: mediaTime({ ticks: d }) }) - addMediaTime({ a: t0, b: mediaTime({ ticks: d }) })).toBe(t1 - t0);
});

test("counts as a gesture from the press to the release", () => {
	const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 });
	h.down();
	// A draft applied before the first move would be lost when the drag commits.
	expect(isTimelineGestureActive()).toBe(true);
	h.move(START + DRAG);
	expect(isTimelineGestureActive()).toBe(true);
	h.up();
	expect(isTimelineGestureActive()).toBe(false);
});

test("middle-button press does not start a keyframe drag", () => {
	const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 });
	h.down(1);
	h.move(START + DRAG);
	expect(isTimelineGestureActive()).toBe(false);
	h.up(1);
	expect(h.commits).toHaveLength(0);
});

test("secondary release leaves keyframe drag active and window blur cancels it", () => {
	const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 });
	h.down();
	h.move(START + DRAG);
	h.up(2);
	expect(isTimelineGestureActive()).toBe(true);
	expect(h.commits).toHaveLength(0);
	h.view.dispatchEvent(new Event("blur"));
	expect(isTimelineGestureActive()).toBe(false);
	h.up();
	expect(h.commits).toHaveLength(0);
});

test("a keyframe drag that is cancelled or torn down stops the timeline's edge scroll (#1536)", () => {
	const start = () => {
		const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 }, [keyRef("k0")], [keyRef("k0")], tracksArea());
		h.down();
		h.move(START + DRAG);
		expect(currentEdgeScrollDrag()).not.toBeNull();
		return h;
	};
	start().view.dispatchEvent(new Event("blur"));
	expect(currentEdgeScrollDrag()).toBeNull();
	start().destroy();
	expect(currentEdgeScrollDrag()).toBeNull();
	const finger = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 }, [keyRef("k0")], [keyRef("k0")], tracksArea());
	finger.fingerDown(7);
	finger.finger({ type: "pointermove", x: START + DRAG, pointerId: 7 });
	expect(currentEdgeScrollDrag()).not.toBeNull();
	finger.finger({ type: "pointercancel", x: START + DRAG, pointerId: 7 });
	expect(currentEdgeScrollDrag()).toBeNull();
});

test("a keyframe drag outside a tracks area does not scroll the timeline", () => {
	const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 });
	h.down();
	h.move(START + DRAG);
	h.move(START + 200);
	expect(h.state().deltaTicks).toBeGreaterThan(0);
	expect(currentEdgeScrollDrag()).toBeNull();
	h.up();
});

test("clamps at both clip ends", () => {
	const fps = { numerator: 30, denominator: 1 };
	const dur = 100_000;
	const h = harness(clip(0, [95_000], dur), fps);
	expect(h.drag(h.xFor(500_000))).toBe(dur - 95_000);
	expect(harness(clip(0, [3_000], dur), fps).drag(h.xFor(-500_000))).toBe(-3_000);
});

test("drag back to start yields zero delta", () => {
	const fps = NTSC;
	const h = harness(clip(roundFrameTime({ time: mediaTime({ ticks: 1_000 }), fps }), [roundFrameTime({ time: mediaTime({ ticks: 40_000 }), fps })]), fps);
	h.down(); h.move(START + DRAG); h.move(START + 120);
	expect(h.state().deltaTicks).not.toBe(0);
	h.move(START);
	expect(h.state().deltaTicks).toBe(0);
});

test("a finger drags a keyframe with its own pointer: the mouse and another finger do not move or drop it", () => {
	const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 });
	h.fingerDown(7);
	expect(isTimelineGestureActive()).toBe(true);
	// A finger sends no mouse moves, and a second finger is not this drag.
	h.move(START + 200);
	h.finger({ type: "pointermove", x: START + 200, pointerId: 8 });
	expect(h.state().deltaTicks).toBe(0);
	h.finger({ type: "pointermove", x: START + DRAG, pointerId: 7 });
	h.finger({ type: "pointermove", x: h.xFor(60_000), pointerId: 7 });
	const moved = h.state().deltaTicks;
	expect(moved).toBeGreaterThan(0);
	h.finger({ type: "pointerup", x: h.xFor(60_000), pointerId: 8 });
	h.up();
	expect(isTimelineGestureActive()).toBe(true);
	expect(h.commits).toHaveLength(0);
	h.finger({ type: "pointerup", x: h.xFor(60_000), pointerId: 7 });
	expect(isTimelineGestureActive()).toBe(false);
	expect(h.commits).toHaveLength(1);
});

test("the browser taking a finger's touch over cancels its keyframe drag", () => {
	const h = harness(clip(0, [30_000]), { numerator: 30, denominator: 1 });
	h.fingerDown(7);
	h.finger({ type: "pointermove", x: START + DRAG, pointerId: 7 });
	h.finger({ type: "pointermove", x: h.xFor(60_000), pointerId: 7 });
	h.finger({ type: "pointercancel", x: h.xFor(60_000), pointerId: 7 });
	expect(isTimelineGestureActive()).toBe(false);
	h.finger({ type: "pointerup", x: h.xFor(60_000), pointerId: 7 });
	expect(h.commits).toHaveLength(0);
});

test("a keyframe follows the timeline scrolling under a still pointer, which scrolls it at its edges (#1536)", () => {
	const viewport = tracksArea();
	const h = harness(clip(0, [0, 300_000], 6_000_000), { numerator: 30, denominator: 1 }, [keyRef("k0")], [keyRef("k0")], viewport);
	h.down();
	expect(currentEdgeScrollDrag()).toBeNull();
	h.move(START + DRAG);
	// From the drag on, the timeline reads its pointer to scroll at the edges.
	expect(currentEdgeScrollDrag()?.()).toBe(START + DRAG);
	h.move(START + PPS);
	expect(h.state().deltaTicks).toBe(TICKS_PER_SECOND);
	expect(currentEdgeScrollDrag()?.()).toBe(START + PPS);
	// The timeline scrolls two seconds under the still pointer: the keyframe goes with it.
	viewport.scrollLeft = 2 * PPS;
	viewport.dispatchEvent(new Event("scroll"));
	expect(h.state().deltaTicks).toBe(3 * TICKS_PER_SECOND);
	h.up();
	expect(h.commits).toHaveLength(1);
	expect(currentEdgeScrollDrag()).toBeNull();
	// After the drag, a scroll moves nothing.
	viewport.scrollLeft = 0;
	viewport.dispatchEvent(new Event("scroll"));
	expect(h.state().deltaTicks).toBe(0);
});

test("a drag's late stop does not end the drag that started after it (#1536)", () => {
	const first = () => 1;
	const second = () => 2;
	const stopFirst = startEdgeScrollDrag(first);
	const stopSecond = startEdgeScrollDrag(second);
	stopFirst();
	expect(currentEdgeScrollDrag()).toBe(second);
	stopSecond();
	stopSecond();
	expect(currentEdgeScrollDrag()).toBeNull();
});

test("the timeline scrolls at its edges during a keyframe drag, and its tracks area is the one a press finds (#1536)", async () => {
	const source = (await Bun.file(new URL("../components/index.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("ref={tracksScrollRef}\n\t\t\t\t\t\tdata-timeline-tracks=\"\"");
	expect(source).toContain("isActive: clipDragPointerX !== null,\n\t\tgetMouseClientX: clipDragPointerX ?? noPointerX,");
});
