import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { NormalizedCubicBezier } from "@/animation/types";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { BezierGraph } = await import("./bezier-graph");

const dom = new Window();
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true,
	requestAnimationFrame: (run: FrameRequestCallback) => { frames.set(nextFrame, run); return nextFrame++; },
	cancelAnimationFrame: (id: number) => { frames.delete(id); },
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	// happy-dom has no pointer capture.
	Object.assign(dom.Element.prototype, { setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false });
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	frames.clear();
	EditorCore.reset();
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

const runFrames = () => act(async () => {
	const queued = [...frames.values()];
	frames.clear();
	for (const run of queued) run(0);
});

test("dragging a handle reads the graph's box once and sends one preview per frame, the newest move", async () => {
	const changes: NormalizedCubicBezier[] = [];
	const ends: NormalizedCubicBezier[] = [];
	const { createRoot } = await import("react-dom/client");
	const container = dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement;
	root = createRoot(container);
	await act(async () => root?.render(<LocaleProvider initialLocale="en">
		<BezierGraph value={[0.25, 0.1, 0.25, 1]} onChange={(value) => changes.push(value)} onChangeEnd={(value) => ends.push(value)} />
	</LocaleProvider>));
	const svg = container.querySelector("svg")!;
	let boxReads = 0;
	// A 200 x 200 graph at the page's corner.
	svg.getBoundingClientRect = () => { boxReads += 1; return { left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON() {} } as never; };
	const handle = container.querySelector("circle[role='slider']");
	const pointer = (type: string, target: unknown, clientX: number, clientY: number) => act(async () => {
		(target as { dispatchEvent(event: unknown): void }).dispatchEvent(new dom.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX, clientY }));
	});

	await pointer("pointerdown", handle, 50, 150);
	for (const x of [60, 80, 100, 120]) await pointer("pointermove", svg, x, 100);
	expect(changes).toHaveLength(0);
	await runFrames();
	expect(changes).toHaveLength(1);
	const [first] = changes;
	// Five moves after the box was read once.
	await pointer("pointermove", svg, 140, 100);
	await runFrames();
	expect(changes).toHaveLength(2);
	expect(changes[1][0]).toBeGreaterThan(first[0]);
	// The last move counts even if its frame has not come when the pointer is let go.
	await pointer("pointermove", svg, 180, 100);
	await pointer("pointerup", svg, 180, 100);
	expect(changes).toHaveLength(3);
	expect(ends).toEqual([changes[2]]);
	expect(boxReads).toBe(1);
	await runFrames();
	expect(changes).toHaveLength(3);
});
