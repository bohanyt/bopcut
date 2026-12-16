import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { EffectElement, VideoElement } from "@/timeline";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";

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
const { buildDefaultEffectInstance } = await import("@/effects");
const { curvePoints, MAX_CURVE_POINTS, STRAIGHT_CURVE } = await import("@/effects/curves/curve");
const { toLevel } = await import("@/effects/curves/curve-view");
const { ClipEffectsTab, StandaloneEffectTab } = await import("./effects-tab");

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
let editor: ReturnType<typeof EditorCore.getInstance>;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	Object.assign(dom.HTMLElement.prototype, { setPointerCapture: () => {}, releasePointerCapture: () => {} });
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

/** A clip with a blur and curves, or an adjustment layer of curves; the graph is drawn 255 pixels wide and high, a level each. */
async function show(params: Record<string, string> = {}, { layer = false } = {}) {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const curves = buildDefaultEffectInstance({ effectType: "curves", id: "fx" });
	curves.params = { ...curves.params, ...params };
	const clip = video("clip", 0, 4);
	getHost(scenes).tracks.main.elements = [{ ...clip, effects: [buildDefaultEffectInstance({ effectType: "blur", id: "blur" }), curves] } as VideoElement];
	if (layer) {
		const { id, name, startTime, duration, trimStart, trimEnd } = clip;
		const element = { id, name, startTime, duration, trimStart, trimEnd, type: "effect", effectType: "curves", params: curves.params } as EffectElement;
		getHost(scenes).tracks.main.elements = [];
		getHost(scenes).tracks.overlay = [{ id: "look", name: "Look", type: "effect", hidden: false, elements: [element] }];
	}
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	function Panel() {
		const element = useEditor((e) => {
			const { main, overlay } = e.scenes.getActiveScene().tracks;
			return layer ? overlay[0].elements[0] : main.elements[0];
		});
		return layer ? <StandaloneEffectTab element={element as EffectElement} trackId="look" /> : <ClipEffectsTab element={element as VideoElement} trackId="t-main" />;
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	one("[data-curve-plot]").getBoundingClientRect = () => ({ left: 0, top: 0, right: 255, bottom: 255, width: 255, height: 255, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
}

const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const one = (selector: string) => all(selector)[0];
const graph = () => one("[data-curve-graph]");
const point = (index: number) => one(`[data-curve-point="${index}"]`);
const button = (label: string) => one(`button[aria-label="${label}"]`) as HTMLButtonElement;
const saved = (key = "master") => {
	const { main, overlay } = editor.scenes.getActiveScene().tracks;
	const layer = overlay[0]?.elements[0] as EffectElement | undefined;
	return String((main.elements[0] as VideoElement | undefined)?.effects?.find(({ id }) => id === "fx")?.params[key] ?? layer?.params[key]);
};
const levels = (key = "master") => curvePoints(saved(key)).map(({ x, y }) => [toLevel(x), toLevel(y)]);
const undo = () => act(async () => { editor.command.undo(); });
const click = (target: HTMLElement) => act(async () => { target.click(); });
const focusedPoint = () => dom.document.activeElement?.getAttribute("data-curve-point");

async function pointer(target: HTMLElement, type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
	await act(async () => {
		target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, pointerType: "mouse", ...extra }) as never);
	});
}
async function press(target: HTMLElement, key: string, extra: Record<string, unknown> = {}) {
	const event = new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
	await act(async () => { target.dispatchEvent(event as never); });
	return event;
}
async function type(label: string, text: string, key = "Enter") {
	const field = one(`input[aria-label="${label}"]`) as HTMLInputElement;
	await act(async () => { field.focus(); });
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(field, text);
		field.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
	if (key) await press(field, key);
}

const BENT = "0/0 0.4/0.2 1/1";

test("the four curves share one graph, and the blur beside them keeps its own fields", async () => {
	await show();
	expect(all("[data-curve-graph]")).toHaveLength(1);
	expect(all("[data-curve-channel]").map(({ textContent }) => textContent)).toEqual(["RGB", "Red", "Green", "Blue"]);
	expect(all("[data-curve-point]").map((node) => node.getAttribute("aria-valuetext"))).toEqual(["In 0, out 0", "In 255, out 255"]);
	expect(one("[data-curve-status]").textContent).toBe("Click the line to add a point.");
});

test("it opens on a bent curve, says which are bent, and keeps the other bent ones behind it", async () => {
	await show({ green: BENT, blue: "0/0.1 1/1" });
	expect(graph().getAttribute("aria-label")).toBe("Curve graph: Green");
	expect(all("[data-bent]").map((node) => node.getAttribute("aria-label"))).toEqual(["Green, changed", "Blue, changed"]);
	expect(all("[data-curve-behind]").map((node) => node.getAttribute("data-curve-behind"))).toEqual(["blue"]);
	await click(one('[data-curve-channel="red"]'));
	expect(graph().getAttribute("aria-label")).toBe("Curve graph: Red");
	expect(all("[data-curve-behind]").map((node) => node.getAttribute("data-curve-behind"))).toEqual(["green", "blue"]);
});

test("a press on the line adds a point and goes on as its drag: previewed, then one Undo step", async () => {
	await show();
	await pointer(graph(), "pointerdown", 128, 127);
	expect(all("[data-curve-point]")).toHaveLength(3);
	await pointer(graph(), "pointermove", 128, 100);
	await pointer(graph(), "pointermove", 118, 77);
	expect(saved()).toBe(STRAIGHT_CURVE);
	expect(editor.timeline.isPreviewActive()).toBe(true);
	expect(one("[data-curve-readout]").textContent).toBe("118 → 178");
	await pointer(graph(), "pointerup", 118, 77);
	expect(levels()).toEqual([[0, 0], [118, 178], [255, 255]]);
	expect(editor.timeline.isPreviewActive()).toBe(false);
	await undo();
	expect(saved()).toBe(STRAIGHT_CURVE);
	expect(editor.command.canUndo()).toBe(false);
});

test("a press away from the line adds nothing; the mouse over the line shows where a click would", async () => {
	await show();
	await pointer(graph(), "pointerdown", 60, 60);
	await pointer(graph(), "pointerup", 60, 60);
	expect(editor.command.canUndo()).toBe(false);
	await pointer(graph(), "pointermove", 128, 127);
	expect(all("[data-curve-offered]")).toHaveLength(1);
	await pointer(graph(), "pointermove", 60, 60);
	expect(all("[data-curve-offered]")).toHaveLength(0);
});

test("a tap adds a point; a finger that scrolls from the line does not", async () => {
	await show();
	const touch = { pointerType: "touch" };
	await pointer(graph(), "pointerdown", 128, 110, touch);
	expect(editor.timeline.isPreviewActive()).toBe(false);
	await pointer(graph(), "pointercancel", 128, 150, touch);
	await pointer(graph(), "pointerup", 128, 110, touch);
	expect(saved()).toBe(STRAIGHT_CURVE);
	await pointer(graph(), "pointerdown", 128, 110, touch);
	await pointer(graph(), "pointerup", 130, 112, touch);
	expect(levels()).toHaveLength(3);
	await undo();
	expect(saved()).toBe(STRAIGHT_CURVE);
});

test("a press on a point without a move changes nothing", async () => {
	await show({ master: BENT });
	await pointer(point(1), "pointerdown", 102, 204);
	await pointer(point(1), "pointerup", 103, 204);
	expect(editor.command.canUndo()).toBe(false);
	expect(saved()).toBe(BENT);
});

test("a point dragged off the graph goes with the drag's one Undo step, and is kept when dragged back", async () => {
	await show({ master: BENT });
	await pointer(point(1), "pointerdown", 102, 204);
	await pointer(point(1), "pointermove", 102, 320);
	expect(one("[data-curve-readout]").textContent).toBe("Let go to remove");
	await pointer(point(1), "pointermove", 102, 180);
	expect(one("[data-curve-readout]").textContent).toBe("102 → 75");
	await pointer(point(1), "pointermove", 102, 320);
	await pointer(point(1), "pointerup", 102, 320);
	expect(saved()).toBe(STRAIGHT_CURVE);
	await undo();
	expect(saved()).toBe(BENT);
});

test("Escape during a drag puts the curve back, without the point the press added", async () => {
	await show();
	await pointer(graph(), "pointerdown", 128, 127);
	await pointer(graph(), "pointermove", 128, 60);
	await act(async () => { editor.timeline.cancelPreviewGesture(); });
	expect(all("[data-curve-point]")).toHaveLength(2);
	await pointer(graph(), "pointermove", 128, 40);
	await pointer(graph(), "pointerup", 128, 40);
	expect(saved()).toBe(STRAIGHT_CURVE);
	expect([editor.timeline.isPreviewActive(), editor.command.canUndo()]).toEqual([false, false]);
});

test("by keyboard: Enter adds a point and moves to it, arrows move it, Delete removes it", async () => {
	await show();
	await act(async () => { point(0).focus(); });
	await press(point(0), "Enter");
	expect(levels()).toEqual([[0, 0], [128, 128], [255, 255]]);
	expect(focusedPoint()).toBe("1");
	await press(point(1), "ArrowUp");
	await press(point(1), "ArrowLeft", { shiftKey: true });
	expect(levels()[1]).toEqual([118, 129]);
	expect(point(1).getAttribute("aria-valuetext")).toBe("In 118, out 129");
	await undo();
	expect(levels()[1]).toEqual([128, 129]);
	expect((await press(point(1), "Delete")).defaultPrevented).toBe(true);
	expect(saved()).toBe(STRAIGHT_CURVE);
	expect(focusedPoint()).toBe("0");
});

test("Delete on an end point changes nothing, and does not go on to the clip", async () => {
	await show({ master: BENT });
	for (const index of [0, 2]) expect((await press(point(index), "Delete")).defaultPrevented).toBe(true);
	expect(saved()).toBe(BENT);
	await act(async () => { point(0).focus(); });
	expect(button("Remove point").disabled).toBe(true);
	// A key held for an arrow against the edge leaves no empty Undo steps.
	await press(point(0), "ArrowLeft");
	expect(editor.command.canUndo()).toBe(false);
});

test("the buttons add, remove and reset, each as one Undo step, and reset only the curve shown", async () => {
	await show({ red: BENT, blue: BENT });
	expect(one("[data-curve-status]").textContent).toBe("Point 2 of 3");
	await click(button("Add point"));
	expect(levels("red")).toHaveLength(4);
	expect(focusedPoint()).toBe("2");
	await click(button("Remove point"));
	expect(saved("red")).toBe(BENT);
	await click(button("Reset the Red curve"));
	expect([saved("red"), saved("blue")]).toEqual([STRAIGHT_CURVE, BENT]);
	expect(button("Reset the Red curve").disabled).toBe(true);
	await undo();
	expect(saved("red")).toBe(BENT);
	await undo();
	expect(levels("red")).toHaveLength(4);
});

test("a typed level moves the picked point, between its neighbours; Escape drops it", async () => {
	await show({ master: BENT });
	await type("Brightness coming out (0 to 255)", "90");
	expect(levels()[1]).toEqual([102, 90]);
	await type("Brightness going in (0 to 255)", "400");
	expect(levels()[1]).toEqual([254, 90]);
	await type("Brightness going in (0 to 255)", "10", "Escape");
	expect([levels()[1], editor.timeline.isPreviewActive()]).toEqual([[254, 90], false]);
	await undo();
	await undo();
	expect(saved()).toBe(BENT);
	expect(editor.command.canUndo()).toBe(false);
});

test("a level still being typed is saved before a drag starts from it", async () => {
	await show({ master: BENT });
	await type("Brightness coming out (0 to 255)", "100", "");
	await pointer(point(1), "pointerdown", 102, 155);
	await pointer(point(1), "pointermove", 102, 145);
	await pointer(point(1), "pointerup", 102, 145);
	expect(levels()[1]).toEqual([102, 110]);
	await undo();
	expect(levels()[1]).toEqual([102, 100]);
});

test("a full curve takes no more points", async () => {
	const full = Array.from({ length: MAX_CURVE_POINTS }, (_, at) => `${(at / 15).toFixed(4)}/${(at / 15).toFixed(4)}`).join(" ");
	await show({ master: full });
	expect(button("Add point").disabled).toBe(true);
	await pointer(graph(), "pointerdown", 128, 127);
	await pointer(graph(), "pointerup", 128, 127);
	expect(editor.command.canUndo()).toBe(false);
});

test("a drag that starts in the graph does not move the effect in the list", async () => {
	await show();
	const started = new dom.Event("dragstart", { bubbles: true, cancelable: true });
	await act(async () => { graph().dispatchEvent(started as never); });
	expect(started.defaultPrevented).toBe(true);
	expect(all("li").some(({ className }) => className.includes("opacity-40"))).toBe(false);
});

test("an adjustment layer's curves work the same", async () => {
	await show({}, { layer: true });
	await pointer(graph(), "pointerdown", 128, 127);
	await pointer(graph(), "pointermove", 128, 77);
	await pointer(graph(), "pointerup", 128, 77);
	expect(levels()[1]).toEqual([128, 178]);
	await undo();
	expect(saved()).toBe(STRAIGHT_CURVE);
});
