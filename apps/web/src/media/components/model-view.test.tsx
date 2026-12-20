import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ClipMediaAsset } from "@/media/types";
import type { ParamValues } from "@/params";
import type { ImageElement, TimelineElement } from "@/timeline";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { ModelView } = await import("./model-view");
const { sourceViewTakes, useSourceView } = await import("@/media/source-view");
const { setModelContextLost } = await import("@/model3d/graphics");

const dom = new Window({ url: "http://localhost:3000/" });
const frames: FrameRequestCallback[] = [];
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLButtonElement: dom.HTMLButtonElement,
	WheelEvent: dom.WheelEvent,
	// The picture has room from the start.
	ResizeObserver: class {
		constructor(private tell: (entries: unknown[]) => void) {}
		observe(target: unknown) { this.tell([{ target, contentRect: { width: 400, height: 200 } }]); }
		unobserve() {}
		disconnect() {}
	},
	requestAnimationFrame: (run: FrameRequestCallback) => frames.push(run),
	cancelAnimationFrame: (id: number) => { delete frames[id - 1]; },
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
/** What a canvas here lacks: something to draw on, and a size. Other windows share it, so it goes again. */
const pictureParts = { getContext(this: unknown) { return { canvas: this }; }, setPointerCapture() {}, clientHeight: 200 };
const ownParts = Object.keys(pictureParts).map((key) => [key, Object.getOwnPropertyDescriptor(dom.HTMLCanvasElement.prototype, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	for (const [key, value] of Object.entries(pictureParts)) Object.defineProperty(dom.HTMLCanvasElement.prototype, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	for (const [key, descriptor] of ownParts) {
		if (descriptor) Object.defineProperty(dom.HTMLCanvasElement.prototype, key, descriptor);
		else Reflect.deleteProperty(dom.HTMLCanvasElement.prototype, key);
	}
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	frames.length = 0;
	dom.document.body.innerHTML = "";
	setModelContextLost(false);
	useSourceView.getState().close();
	EditorCore.reset();
});

const robot = { id: "robot", name: "Robot", type: "image", file: { name: "robot.glb" } } as ClipMediaAsset;

/** The view of a model with these animations, and what was drawn of it. */
async function openView({ animations = [], fails, scene3d = false }: { animations?: { name: string; seconds: number }[]; fails?: string; scene3d?: boolean } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture().map((scene) => (scene3d && scene.id === "main" ? { ...scene, space: "3d" as const } : scene));
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p1", name: "Robots", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [robot] });
	useSourceView.getState().open("robot");
	const drawn: { params: ParamValues; time?: number }[] = [];
	const close = mock(() => {});
	const read = mock(async () => {
		if (fails) throw new Error(fails);
		return { animations, draw: (_: unknown, moment: { params: ParamValues; time?: number }) => { drawn.push(moment); }, close };
	});
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><ModelView asset={robot} read={read} /></LocaleProvider>); });
	return { editor, drawn, read, close, last: () => drawn[drawn.length - 1] };
}
const view = () => dom.document.querySelector("[data-source-view]")!;
const button = (label: string) => view().querySelector(`button[aria-label='${label}']`) as unknown as HTMLButtonElement | null;
const press = (type: string, init: object) => act(async () => {
	view().querySelector("canvas")!.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, pointerId: 1, ...init }));
});
const added = (editor: ReturnType<typeof EditorCore.getInstance>) => {
	const { tracks } = editor.scenes.getActiveScene();
	return [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track): TimelineElement[] => track.elements)
		.find((clip): clip is ImageElement => "mediaId" in clip && clip.mediaId === "robot");
};

test("a model is turned by a drag, the arrows and its own button, and Add gives the clip the side seen (#1892)", async () => {
	const { editor, drawn, last, close } = await openView();
	expect(last().params).toMatchObject({ cameraOrbit: 0, cameraElevation: 0, cameraDistance: 3.5 });
	expect(view().textContent).toContain("No animation in this file");
	expect(dom.document.activeElement).toBe(view() as never);

	// A press that hardly moves is not a drag.
	const before = drawn.length;
	await press("pointerdown", { clientX: 100, clientY: 100 });
	await press("pointermove", { clientX: 102, clientY: 101 });
	expect(drawn).toHaveLength(before);
	await press("pointermove", { clientX: 50, clientY: 100 });
	await press("pointerup", { clientX: 50, clientY: 100 });
	expect(last().params).toMatchObject({ cameraOrbit: 45, cameraElevation: 0 });
	await press("pointermove", { clientX: 0, clientY: 0 });
	expect(last().params.cameraOrbit).toBe(45);

	await act(async () => { sourceViewTakes("frame-step-backward"); });
	expect(last().params.cameraOrbit).toBe(60);
	await act(async () => { view().dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
	expect(last().params.cameraElevation).toBe(15);

	// By itself only when asked, until the person looks from somewhere else.
	expect(frames.filter(Boolean)).toHaveLength(0);
	await act(async () => button("Turn by itself")!.click());
	expect(button("Turn by itself")!.getAttribute("aria-pressed")).toBe("true");
	expect(frames.filter(Boolean)).toHaveLength(1);
	await act(async () => { sourceViewTakes("jump-forward"); });
	expect(button("Turn by itself")!.getAttribute("aria-pressed")).toBe("false");
	expect(frames.filter(Boolean)).toHaveLength(0);
	expect(last().params.cameraOrbit).toBe(-30);

	await act(async () => button("Add to timeline")!.click());
	expect(added(editor)?.params).toMatchObject({ cameraOrbit: -30, cameraElevation: 15, lightX: 0.1, lightZ: 5.8 });
	expect(useSourceView.getState().mediaId).toBeNull();
	await act(async () => root!.unmount());
	root = null;
	expect(close).toHaveBeenCalledTimes(1);
});

test("Reset view is what the + adds; in a 3D scene the model itself is turned", async () => {
	const { editor, last } = await openView({ scene3d: true });
	await act(async () => { sourceViewTakes("jump-backward"); });
	await act(async () => button("Reset view")!.click());
	expect(last().params.cameraOrbit).toBe(0);
	await act(async () => { sourceViewTakes("jump-backward"); });
	await act(async () => button("Add to scene")!.click());
	const params = added(editor)!.params;
	expect(params.rotationY).toBe(-90);
	expect(params.cameraOrbit ?? 0).toBe(0);
});

test("its animations play on request, starting with the first, and the clip gets the one seen", async () => {
	const { editor, last } = await openView({ animations: [{ name: "Idle", seconds: 2 }, { name: "Run", seconds: 1 }] });
	expect(view().querySelector("[role='combobox']")?.getAttribute("aria-label")).toBe("Animation");
	expect(last()).toMatchObject({ time: 0, params: { modelAnimationName: "Idle", modelAnimationLoop: "loop" } });
	expect(frames.filter(Boolean)).toHaveLength(0);
	await act(async () => button("Play")!.click());
	const now = performance.now();
	const step = () => act(async () => {
		const run = frames.findLast(Boolean)!;
		frames.length = 0;
		run(now + 10_000);
	});
	// A page that was away goes on where it was, not ten seconds later.
	await step();
	expect(last().time).toBeCloseTo(0.1);
	await act(async () => { sourceViewTakes("toggle-play"); });
	expect(button("Play")).not.toBeNull();
	expect(frames.filter(Boolean)).toHaveLength(0);
	await act(async () => button("Add to timeline")!.click());
	expect(added(editor)?.params).toMatchObject({ modelAnimationName: "Idle", modelAnimationLoop: "loop" });
});

test("a model that cannot be read says why; lost graphics can be retried and the model is read again", async () => {
	await openView({ fails: "The 3D model file is incomplete or damaged" });
	expect(view().querySelector("[role='status']")?.textContent).toContain("This model cannot be shown.");
	expect(button("Add to timeline")!.disabled).toBe(true);
	await act(async () => { root?.unmount(); });

	const { read, close, last } = await openView();
	await act(async () => { sourceViewTakes("frame-step-backward"); });
	await act(async () => setModelContextLost(true));
	expect(close).toHaveBeenCalledTimes(1);
	expect(view().textContent).toContain("3D graphics are unavailable.");
	await act(async () => ([...view().querySelectorAll("button")].find((node) => node.textContent === "Retry 3D graphics") as unknown as HTMLButtonElement).click());
	expect(read).toHaveBeenCalledTimes(2);
	expect(last().params.cameraOrbit).toBe(15);
});
