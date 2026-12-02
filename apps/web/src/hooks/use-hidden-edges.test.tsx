import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useRef } from "react";
import { useHiddenEdges } from "./use-hidden-edges";

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

test("a row wider than its box says which side hides content, and follows scrolling and resizing", async () => {
	const box = { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 };
	const resized: Array<() => void> = [];
	const observed: Element[] = [];
	const OriginalResizeObserver = globalThis.ResizeObserver;
	globalThis.ResizeObserver = class {
		constructor(callback: () => void) { resized.push(callback); }
		observe(target: Element) { observed.push(target); }
		unobserve() {}
		disconnect() { resized.length = 0; }
	} as never;
	const seen: Array<{ start: boolean; end: boolean }> = [];
	function Row() {
		const scrollRef = useRef<HTMLDivElement>(null);
		const contentRef = useRef<HTMLDivElement>(null);
		seen.push(useHiddenEdges({ scrollRef, contentRef }));
		return <div ref={(node) => {
			scrollRef.current = node;
			if (node) for (const key of Object.keys(box) as Array<keyof typeof box>) Object.defineProperty(node, key, { configurable: true, get: () => box[key] });
		}}><div ref={contentRef} /></div>;
	}
	try {
		const { createRoot } = await import("react-dom/client");
		const container = dom.document.createElement("div");
		dom.document.body.appendChild(container);
		const root = createRoot(container as never);
		await act(async () => root.render(<Row />));
		expect(seen.at(-1)).toEqual({ start: false, end: true });
		expect(observed.length).toBe(2);
		const scroller = container.firstElementChild!;
		await act(async () => { box.scrollLeft = 300; scroller.dispatchEvent(new dom.Event("scroll")); });
		expect(seen.at(-1)).toEqual({ start: true, end: true });
		await act(async () => { box.scrollLeft = 600; scroller.dispatchEvent(new dom.Event("scroll")); });
		expect(seen.at(-1)).toEqual({ start: true, end: false });
		// The window grows wide enough for every tool: no arrows.
		await act(async () => { box.clientWidth = 1000; box.scrollLeft = 0; for (const callback of resized) callback(); });
		expect(seen.at(-1)).toEqual({ start: false, end: false });
		const renders = seen.length;
		await act(async () => { scroller.dispatchEvent(new dom.Event("scroll")); });
		// Nothing changed: the same answer, so the toolbar's arrows keep their state.
		expect(seen.at(-1)).toBe(seen[renders - 1]);
		await act(async () => root.unmount());
		expect(resized.length).toBe(0);
	} finally {
		globalThis.ResizeObserver = OriginalResizeObserver;
	}
});
