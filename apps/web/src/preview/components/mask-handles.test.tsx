import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { Mask, MaskMode, MaskType } from "@/masks/types";
import type { VideoElement } from "@/timeline";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { buildDefaultMaskInstance } = await import("@/masks");
const { activeMaskOf } = await import("@/masks/active-mask");
const { PreviewPointerCapture } = await import("@/preview/pointer-capture");
const { PreviewViewportProvider } = await import("./preview-viewport");
const { MaskHandles } = await import("./mask-handles");
const { PreviewInteractionOverlay } = await import("./preview-interaction-overlay");
const { usePropertiesStore } = await import("@/components/editor/panels/properties/stores/properties-store");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
/** What lies under the pointer, topmost first: the test page has no layout. */
let under: unknown[] = [];
let root: Root;
let editor: ReturnType<typeof EditorCore.getInstance>;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	Object.assign(dom.document, { elementsFromPoint: () => under });
	const captured = new Set<unknown>();
	Object.assign(dom.Element.prototype, {
		setPointerCapture(this: unknown) { captured.add(this); },
		hasPointerCapture(this: unknown) { return captured.has(this); },
		releasePointerCapture(this: unknown) { captured.delete(this); },
	});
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
	under = [];
	EditorCore.reset();
});

async function show(...list: { type: MaskType; mode?: MaskMode }[]) {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const masks = list.map(({ type, mode }, index) => ({ ...buildDefaultMaskInstance({ maskType: type }), id: `m${index + 1}`, ...(mode && { mode }) }) as Mask);
	getHost(scenes).tracks.main.elements = [{ ...video("clip", 0, 4), masks } as VideoElement];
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
	// One canvas pixel is one screen pixel.
	const viewport = {
		pointerCapture: new PreviewPointerCapture(),
		canvasToOverlay: ({ canvasX, canvasY }: { canvasX: number; canvasY: number }) => ({ x: canvasX, y: canvasY }),
		screenToCanvas: ({ clientX, clientY }: { clientX: number; clientY: number }) => ({ x: clientX, y: clientY }),
		getDisplayScale: () => ({ x: 1, y: 1 }),
		viewSize: { width: 1920, height: 1080 },
		screenPixelsToLogicalThreshold: () => ({ x: 0, y: 0 }),
		handlePanPointerDown: () => false,
	};
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<PreviewViewportProvider value={viewport as never}><MaskHandles /></PreviewViewportProvider>); });
}
const clip = () => editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement;
const active = () => activeMaskOf({ elementId: "clip", masks: clip().masks ?? [], recent: editor.selection.getRecentMasks() })?.id;
const others = () => [...dom.document.querySelectorAll("[data-other-mask]")].map((shape) => shape.getAttribute("data-other-mask"));
const other = (id: string) => dom.document.querySelector(`[data-other-mask='${id}'] svg`)!;
/** The active mask's own shape, which drags it. */
const shape = () => [...dom.document.querySelectorAll("svg")].filter((svg) => !svg.closest("[data-other-mask]") && !svg.closest("button")).at(-1)!;
const point = (target: { dispatchEvent: (event: never) => unknown }, type: string, x: number, y: number) =>
	act(async () => { target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }) as never); });
const centerX = (index: number) => (clip().masks![index].params as { centerX: number }).centerX;

test("the other masks' shapes show without handles, and one that is Off does not", async () => {
	await show({ type: "rectangle" }, { type: "ellipse", mode: "subtract" }, { type: "star", mode: "none" }, { type: "heart" });
	expect(active()).toBe("m1");
	expect(others()).toEqual(["m2"]);
	expect(dom.document.querySelectorAll("[data-other-mask] button")).toHaveLength(0);
	// The ellipse itself, not the dashed box its handles are on.
	expect(dom.document.querySelectorAll("[data-other-mask='m2'] svg")).toHaveLength(1);
	await act(async () => { editor.selection.setActiveMask({ elementId: "clip", maskId: "m3" }); });
	expect(others()).toEqual(["m1", "m2"]);
});

test("a press on another mask's shape makes it the active one, without an edit", async () => {
	await show({ type: "rectangle" }, { type: "ellipse", mode: "add" });
	const before = editor.scenes.getActiveScene();
	await point(other("m2"), "pointerdown", 900, 500);
	expect(active()).toBe("m2");
	expect(others()).toEqual(["m1"]);
	expect(editor.scenes.getActiveScene()).toBe(before);
	expect(editor.command.canUndo()).toBe(false);
});

test("where masks cross, a click picks the one under the active mask and a drag moves the active one", async () => {
	await show({ type: "rectangle" }, { type: "ellipse", mode: "add" });
	under = [shape(), other("m2")];
	await point(shape(), "pointerdown", 900, 500);
	await point(shape(), "pointermove", 902, 500);
	await point(shape(), "pointerup", 902, 500);
	expect(active()).toBe("m2");
	expect([centerX(0), centerX(1)]).toEqual([0, 0]);
	expect(editor.timeline.isPreviewActive()).toBe(false);
	expect(editor.command.canUndo()).toBe(false);

	under = [shape(), other("m1")];
	await point(shape(), "pointerdown", 900, 500);
	await point(shape(), "pointermove", 1092, 500);
	await point(shape(), "pointerup", 1092, 500);
	expect(active()).toBe("m2");
	expect(centerX(0)).toBe(0);
	expect(centerX(1)).toBeCloseTo(0.1, 5);
	await act(async () => { editor.command.undo(); });
	expect(centerX(1)).toBe(0);
	expect(editor.command.canUndo()).toBe(false);
});

test("the handles go to another mask when the active one is removed, and come back with Undo", async () => {
	await show({ type: "rectangle" }, { type: "ellipse", mode: "add" });
	await act(async () => { editor.selection.setActiveMask({ elementId: "clip", maskId: "m2" }); });
	await act(async () => { editor.timeline.removeMask({ trackId: "t-main", elementId: "clip", maskId: "m2" }); });
	expect(active()).toBe("m1");
	expect(others()).toEqual([]);
	expect(dom.document.querySelectorAll("button").length).toBeGreaterThan(0);
	await act(async () => { editor.command.undo(); });
	expect(active()).toBe("m2");
});

test("selected points are always of the active mask", async () => {
	await show({ type: "freeform" }, { type: "freeform", mode: "add" });
	const path = ["a", "b", "c"].map((id, index) => ({ id, x: index * 0.1, y: (index % 2) * 0.1, inX: 0, inY: 0, outX: 0, outY: 0 }));
	await act(async () => {
		editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "clip", patch: { masks: clip().masks!.map((mask) => ({ ...mask, params: { ...mask.params, path, closed: true } }) as Mask) } }] });
	});
	await act(async () => { editor.selection.setSelectedMaskPoints({ selection: { trackId: "t-main", elementId: "clip", maskId: "m2", pointIds: ["b"] } }); });
	expect(active()).toBe("m2");
	// The Delete key must not reach points of a mask no longer worked on.
	await act(async () => { editor.selection.setActiveMask({ elementId: "clip", maskId: "m1" }); });
	expect(editor.selection.getSelectedMaskPointSelection()).toBeNull();
	expect(active()).toBe("m1");
});

test("with Masks chosen, a clip that has a mask shows the mask's handles and one without keeps its own", async () => {
	await show({ type: "rectangle" });
	usePropertiesStore.setState({ activeTabPerType: { video: "masks" } });
	const viewport = {
		pointerCapture: new PreviewPointerCapture(),
		canvasToOverlay: ({ canvasX, canvasY }: { canvasX: number; canvasY: number }) => ({ x: canvasX, y: canvasY }),
		getDisplayScale: () => ({ x: 1, y: 1 }),
		viewSize: { width: 1920, height: 1080 },
	};
	await act(async () => { root.render(<PreviewViewportProvider value={viewport as never}><PreviewInteractionOverlay /></PreviewViewportProvider>); });
	const shown = () => [...dom.document.querySelectorAll("button")].map((button) => (button.closest("[data-mask-handles]") ? "mask" : "clip"));
	expect(new Set(shown())).toEqual(new Set(["mask"]));
	await act(async () => { editor.timeline.removeMask({ trackId: "t-main", elementId: "clip", maskId: "m1" }); });
	expect(new Set(shown())).toEqual(new Set(["clip"]));
	await act(async () => { editor.command.undo(); });
	expect(new Set(shown())).toEqual(new Set(["mask"]));
	usePropertiesStore.setState({ activeTabPerType: {} });
});
