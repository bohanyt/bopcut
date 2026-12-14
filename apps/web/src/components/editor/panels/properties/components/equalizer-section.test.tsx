import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { audio, fixture, getHost } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { EqualizerSection } = await import("./equalizer-section");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;

function setup(params: Record<string, number | string | boolean> = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const voice = audio("voice", 0, 6, 0);
	voice.params = { ...voice.params, ...params };
	getHost(scenes).tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [voice] }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return selected ? <EqualizerSection element={selected.element} trackId="audio" /> : null;
}

const stored = () => {
	const [selected] = EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return (selected?.element as { params: Record<string, unknown> }).params;
};
const dot = (band: string) => dom.document.querySelector(`[data-eq-band="${band}"]`) as unknown as HTMLButtonElement;

async function render(params?: Record<string, number | string | boolean>) {
	setup(params);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	const graph = dom.document.querySelector("[data-equalizer-graph]") as unknown as HTMLElement;
	graph.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
}

async function pointer(target: Element, type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
	await act(async () => {
		target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, ...extra }) as never);
	});
}

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const proto = dom.HTMLElement.prototype as unknown as { setPointerCapture: () => void; releasePointerCapture: () => void };
	proto.setPointerCapture = () => {};
	proto.releasePointerCapture = () => {};
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
beforeEach(() => {
	globalThis.requestAnimationFrame = (() => 1) as never;
	globalThis.cancelAnimationFrame = () => {};
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

test("a clip without an equalizer shows a flat curve, a dot per band and the equalizer on", async () => {
	await render();
	expect([...dom.document.querySelectorAll("[data-eq-band]")].map((node) => node.getAttribute("data-eq-band")))
		.toEqual(["lowCut", "low", "mid1", "mid2", "mid3", "high", "highCut"]);
	expect(dot("mid2").getAttribute("aria-valuetext")).toBe("Mid 2: off");
	expect(dom.document.querySelector("[aria-label='Equalizer on']")?.getAttribute("aria-checked")).toBe("true");
	expect(dom.document.querySelector("[aria-label='Preset']")).not.toBeNull();
});

test("dragging a dot is one change: heard while it moves, one Undo step when let go", async () => {
	const editor = (await render(), EditorCore.getInstance());
	const target = dot("mid2");
	await pointer(target, "pointerdown", 150, 100);
	await pointer(target, "pointermove", 150, 75);
	await pointer(target, "pointermove", 180, 50);
	// While dragging, only the preview has it.
	expect(stored().eqMid2Db).toBeUndefined();
	expect(editor.timeline.getPreviewTracks()?.audio[0].elements[0]).toMatchObject({ params: { eqMid2Db: 12 } });
	await pointer(target, "pointerup", 180, 50);
	expect(stored()).toMatchObject({ eqMid2Db: 12, eqMid2Hz: Math.round(1000 * 1000 ** (30 / 300)) });
	expect(dot("mid2").getAttribute("aria-valuetext")).toBe("Mid 2: 2 kHz, +12.0 dB");
	await act(async () => { editor.command.undo(); });
	expect(stored().eqMid2Db).toBeUndefined();
});

test("a press without a move only picks the band, and a cancelled drag leaves the clip as it was", async () => {
	await render();
	const target = dot("high");
	await pointer(target, "pointerdown", 250, 100);
	await pointer(target, "pointerup", 251, 100);
	expect(stored().eqHighDb).toBeUndefined();
	expect(dom.document.querySelector("[data-equalizer-band]")?.getAttribute("data-equalizer-band")).toBe("high");
	await pointer(target, "pointerdown", 250, 100);
	await pointer(target, "pointermove", 250, 40);
	await pointer(target, "pointercancel", 250, 40);
	expect(stored().eqHighDb).toBeUndefined();
	expect(EditorCore.getInstance().timeline.isPreviewActive()).toBe(false);
});

test("keys nudge the focused dot and a double-click resets it; Delete stays the editor's", async () => {
	await render({ eqMid1Db: 2, eqLowCut: true });
	const key = async (band: string, name: string) => {
		const event = new dom.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
		await act(async () => { dot(band).dispatchEvent(event as never); });
		return event;
	};
	await key("mid1", "ArrowUp");
	expect(stored().eqMid1Db).toBe(2.5);
	// Delete deletes the clip in the editor, so the dot leaves it alone.
	expect((await key("mid1", "Delete")).defaultPrevented).toBe(false);
	expect(stored().eqMid1Db).toBe(2.5);
	await act(async () => { dot("mid1").dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as never); });
	expect(stored()).toMatchObject({ eqMid1Db: 0, eqMid1Q: 1 });
	await act(async () => { dot("lowCut").dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as never); });
	expect(stored().eqLowCut).toBe(false);
});

test("the wheel changes the width of a mid dot that is on, as one change; over a band that is off the panel scrolls", async () => {
	await render({ eqMid1Db: 3 });
	const wheel = async (band: string, deltaY: number) => {
		const event = new dom.WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
		await act(async () => { dot(band).dispatchEvent(event as never); });
		return event;
	};
	expect((await wheel("lowCut", -100)).defaultPrevented).toBe(false);
	expect((await wheel("mid2", -100)).defaultPrevented).toBe(false);
	expect(EditorCore.getInstance().timeline.isPreviewActive()).toBe(false);
	expect((await wheel("mid1", -100)).defaultPrevented).toBe(true);
	await wheel("mid1", -100);
	expect(EditorCore.getInstance().timeline.getPreviewTracks()?.audio[0].elements[0]).toMatchObject({ params: { eqMid1Q: 1.32 } });
	expect(stored().eqMid1Q).toBeUndefined();
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
	expect(stored().eqMid1Q).toBe(1.32);
});

test("a drag cancelled midway (Escape) puts the band back and saves nothing", async () => {
	await render();
	const target = dot("mid3");
	await pointer(target, "pointerdown", 200, 100);
	await pointer(target, "pointermove", 200, 60);
	expect(EditorCore.getInstance().timeline.isPreviewActive()).toBe(true);
	await act(async () => { EditorCore.getInstance().timeline.cancelPreviewGesture(); });
	expect(EditorCore.getInstance().timeline.isPreviewActive()).toBe(false);
	await pointer(target, "pointermove", 200, 40);
	await pointer(target, "pointerup", 200, 40);
	expect(stored().eqMid3Db).toBeUndefined();
	expect(EditorCore.getInstance().timeline.isPreviewActive()).toBe(false);
});

test("the switch bypasses the equalizer and keeps its bands", async () => {
	await render({ eqMid3Db: 4 });
	const toggle = dom.document.querySelector("[aria-label='Equalizer on']") as unknown as HTMLElement;
	await act(async () => { toggle.click(); });
	expect(stored()).toMatchObject({ eqBypass: true, eqMid3Db: 4 });
});
