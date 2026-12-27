import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { VideoElement } from "@/timeline";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { PreviewPointerCapture } = await import("@/preview/pointer-capture");
const { pressAreaShift } = await import("./handle-primitives");
const { PreviewViewportProvider } = await import("./preview-viewport");
const { TransformHandles } = await import("./transform-handles");

const dom = new Window();
let coarse = false;
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	Object.assign(dom, { matchMedia: () => ({ matches: coarse }) });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

/** A selected 1920 × 1080 clip in the middle of its frame, shown at `scale`: its box and its handles' press areas, from the middle. */
async function shown(scale: number, params: VideoElement["params"] = {}, viewSize = { width: 10_000, height: 10_000 }) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const clip = video("clip", 0, 4) as VideoElement;
	getHost(scenes).tracks.main.elements = [{ ...clip, params: { ...clip.params, ...params } }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.playback.seek({ time: t(1) });
	editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "clip" }] });
	const viewport = {
		pointerCapture: new PreviewPointerCapture(),
		canvasToOverlay: ({ canvasX, canvasY }: { canvasX: number; canvasY: number }) => ({ x: viewSize.width / 2 + (canvasX - 960) * scale, y: viewSize.height / 2 + (canvasY - 540) * scale }),
		getDisplayScale: () => ({ x: scale, y: scale }),
		viewSize,
	};
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><PreviewViewportProvider value={viewport as never}><TransformHandles /></PreviewViewportProvider></LocaleProvider>);
	});
	const handles = [...dom.document.querySelectorAll("button")].map((button) => {
		const { style } = button as unknown as HTMLElement;
		const drawn = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec((button.firstElementChild as unknown as HTMLElement).style.transform);
		const [x, y, size] = [Number.parseFloat(style.left) - viewSize.width / 2, Number.parseFloat(style.top) - viewSize.height / 2, Math.max(Number.parseFloat(style.width), coarse ? 32 : 0)];
		return { x, y, size, drawnX: x + Number(drawn?.[1] ?? 0), drawnY: y + Number(drawn?.[2] ?? 0) };
	});
	/** Whether a press this far from the middle lands on a handle. */
	const taken = (x: number, y: number) => handles.some((handle) => Math.abs(handle.x - x) < handle.size / 2 && Math.abs(handle.y - y) < handle.size / 2);
	return { handles, taken };
}

test("the middle of a small box stays free of its handles, so a press there moves the clip and a double click opens it", async () => {
	for (coarse of [false, true]) {
		// 57.6 × 32.4 px, and 28.8 × 16.2 px: the height of a line of text in a tall frame on a laptop.
		for (const [width, scale] of [[57.6, 0.03], [28.8, 0.015]]) {
			const height = (width * 9) / 16;
			const { handles, taken } = await shown(scale);
			expect(handles).toHaveLength(8);
			for (const [x, y] of [[0, 0], [0, height / 5], [0, -height / 5], [width / 5, 0], [-width / 5, height / 5]]) expect([coarse, width, x, y, taken(x, y)]).toEqual([coarse, width, x, y, false]);
			// The handles are still drawn on the box, and a press on them takes them.
			for (const [x, y] of [[0, height / 2], [width / 2, 0], [-width / 2, height / 2]]) {
				expect(taken(x, y)).toBe(true);
				expect(handles.some(({ drawnX, drawnY }) => Math.abs(drawnX - x) < 0.01 && Math.abs(drawnY - y) < 0.01)).toBe(true);
			}
			await act(async () => { root.unmount(); });
			dom.document.body.innerHTML = "";
		}
	}
	coarse = false;
	// A box with room keeps them centred on its edge.
	const { handles } = await shown(0.2);
	expect(handles.every(({ x, y, drawnX, drawnY }) => x === drawnX && y === drawnY)).toBe(true);
});

test("a clip that fills the frame at Fit has its turn handle inside the preview", async () => {
	// The frame with 9 px of room above and below, as Fit leaves it.
	const view = { width: 1100, height: 558 };
	for (coarse of [false, true]) {
		const radius = coarse ? 16 : 10;
		const { handles } = await shown(0.5, {}, view);
		const turn = handles.at(-1);
		expect([turn?.x, turn?.y]).toEqual([0, radius - view.height / 2]);
		await act(async () => { root.unmount(); });
		dom.document.body.innerHTML = "";
	}
	coarse = false;
	// With room it stands above the box; far out of view (zoomed in) it stays with its box.
	expect((await shown(0.2, {}, view)).handles.at(-1)?.y).toBe(-108 - 24);
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	expect((await shown(2, {}, view)).handles.at(-1)?.y).toBe(-1080 - 24);
});

test("a turned box moves them along its own sides", () => {
	const shift = pressAreaShift({ toward: { x: 0, y: 1 }, box: { width: 200, height: 16 }, rotation: 90, coarse: false });
	expect([shift.x, shift.y].map((value) => Math.round(value * 100) / 100 + 0)).toEqual([-5, 0]);
});
