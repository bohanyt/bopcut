import { expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useRef } from "react";
import { EditorCore } from "@/core";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import { isTimelineGestureActive } from "@/timeline/gesture-state";
import { useBookmarkDrag } from "./use-bookmark-drag";

/** Stands for the rest of the timeline, which renders when the hook's state changes. */
let renders = 0;
function Content() {
	renders++;
	return null;
}
function BookmarkTest({ zoomLevel = 1 }: { zoomLevel?: number }) {
	const scrollRef = useRef<HTMLDivElement>(null);
	const { handleBookmarkPointerDown } = useBookmarkDrag({ zoomLevel, scrollRef, snappingEnabled: false });
	return (
		<div ref={scrollRef}>
			<Content />
			<input aria-label="Text field" />
			<button onPointerDown={(event) => handleBookmarkPointerDown({ event, bookmark: { time: t(0) } })}>Bookmark</button>
		</div>
	);
}

test("a dragged bookmark follows the timeline scrolling under a still pointer (#1418)", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "project", name: "Project", duration: t(10), createdAt: new Date(), updatedAt: new Date() },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		scenes: fixture(), currentSceneId: "main", version: 31,
	} });
	editor.scenes.setScenes({ scenes: fixture(), activeSceneId: "main" });
	const move = spyOn(editor.scenes, "moveBookmark").mockResolvedValue(undefined);
	const dom = new Window();
	const globals = { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true };
	const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.body);
	try {
		act(() => root.render(<BookmarkTest />));
		const button = dom.document.querySelector("button")!;
		act(() => { button.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true, clientX: 10, button: 0, pointerId: 1 })); });
		act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointermove", { clientX: 40, pointerId: 1 })); });
		// Edge scrolling moves the timeline one second (50 px) while the pointer stays at 40 px.
		const scroller = button.parentElement!;
		scroller.scrollLeft = 50;
		act(() => { scroller.dispatchEvent(new dom.Event("scroll")); });
		act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointerup", { pointerId: 1 })); });
		expect(move.mock.calls.map(([{ toTime }]) => toTime)).toEqual([t(1.8)]);
		// Dropped: a scroll moves nothing.
		scroller.scrollLeft = 0;
		act(() => { scroller.dispatchEvent(new dom.Event("scroll")); });
		expect(move).toHaveBeenCalledTimes(1);
	} finally {
		act(() => root.unmount());
		for (const [key, value] of previous) {
			if (value) Object.defineProperty(globalThis, key, value);
			else Reflect.deleteProperty(globalThis, key);
		}
		move.mockRestore();
		EditorCore.reset();
	}
});

test("bookmark dragging releases the timeline gesture on drop, cancellation, and unmount", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "project", name: "Project", duration: t(10), createdAt: new Date(), updatedAt: new Date() },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		scenes: fixture(), currentSceneId: "main", version: 31,
	} });
	editor.scenes.setScenes({ scenes: fixture(), activeSceneId: "main" });
	const move = spyOn(editor.scenes, "moveBookmark").mockResolvedValue(undefined);
	const dom = new Window();
	const globals = { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true };
	const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.body);
	let unmounted = false;
	try {
		act(() => root.render(<BookmarkTest />));
		const start = () => {
			const button = dom.document.querySelector("button")!;
			act(() => { button.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true, clientX: 10, button: 0, pointerId: 1 })); });
			act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointermove", { clientX: 40, pointerId: 1 })); });
			expect(isTimelineGestureActive()).toBe(true);
		};
		start();
		// Another finger on the screen neither moves nor drops the bookmark.
		act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointermove", { clientX: 400, pointerId: 2 })); });
		act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointerup", { pointerId: 2 })); });
		expect(isTimelineGestureActive()).toBe(true);
		expect(move).toHaveBeenCalledTimes(0);
		act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointerup", { pointerId: 1 })); });
		expect(isTimelineGestureActive()).toBe(false);
		expect(move).toHaveBeenCalledTimes(1);
		const field = dom.document.querySelector("input")!;
		act(() => field.focus());
		expect(dom.document.activeElement).toBe(field);
		start();
		expect(dom.document.activeElement).not.toBe(field);
		act(() => { expect(cancelInteraction()).toBe(true); });
		expect(isTimelineGestureActive()).toBe(false);
		expect(move).toHaveBeenCalledTimes(1);
		start();
		act(() => { dom.dispatchEvent(new dom.PointerEvent("pointercancel")); });
		expect(isTimelineGestureActive()).toBe(false);
		expect(move).toHaveBeenCalledTimes(1);
		start();
		act(() => root.unmount());
		unmounted = true;
		expect(isTimelineGestureActive()).toBe(false);

		// At 1,500 px a second a frame is 50 px: moves inside it do not re-render.
		const zoomed = createRoot(document.body);
		act(() => zoomed.render(<BookmarkTest zoomLevel={30} />));
		start();
		const rendersInDrag = renders;
		for (const clientX of [41, 42, 43]) {
			act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointermove", { clientX, pointerId: 1 })); });
		}
		expect(renders).toBe(rendersInDrag);
		act(() => { dom.document.dispatchEvent(new dom.PointerEvent("pointermove", { clientX: 140, pointerId: 1 })); });
		expect(renders).toBeGreaterThan(rendersInDrag);
		act(() => zoomed.unmount());
	} finally {
		if (!unmounted) act(() => root.unmount());
		for (const [key, value] of previous) {
			if (value) Object.defineProperty(globalThis, key, value);
			else Reflect.deleteProperty(globalThis, key);
		}
		move.mockRestore();
		EditorCore.reset();
	}
});
