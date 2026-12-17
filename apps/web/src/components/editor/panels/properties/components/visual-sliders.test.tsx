import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { fromSliderPosition, keyedSliderValue, scrubPerPixel, settleOnDetent, SLIDER_POSITIONS, toSliderPosition } from "@/params/slider-scale";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { ElementParamsTab } = await import("./element-params-tab");
const { ParamSlider } = await import("./property-param-field");

describe("slider scale", () => {
	test("a linear slider maps the range evenly; a quadratic one gives the low end most of the travel", () => {
		const linear = { min: 0, max: 100, curve: "linear" as const };
		const quadratic = { min: 0, max: 100, curve: "quadratic" as const };
		expect(toSliderPosition(25, linear)).toBe(250);
		expect(toSliderPosition(25, quadratic)).toBe(500);
		expect(fromSliderPosition(500, quadratic)).toBe(25);
		expect(fromSliderPosition(SLIDER_POSITIONS, quadratic)).toBe(100);
		// Typed values past the slider's range sit at its ends.
		expect(toSliderPosition(400, quadratic)).toBe(SLIDER_POSITIONS);
		expect(toSliderPosition(-5, linear)).toBe(0);
	});

	test("a key press moves a curved slider by at least one step, which one position may not reach", () => {
		const scale = { min: 0, max: 100, curve: "quadratic" as const };
		const at15 = toSliderPosition(15, scale);
		// One position from 15 is about 15.04: snapped to the step of 1, it would stay 15.
		expect(fromSliderPosition(at15 + 1, scale)).toBeLessThan(15.5);
		expect(keyedSliderValue({ value: 15, position: at15 + 1, scale, step: 1 })).toBe(16);
		expect(keyedSliderValue({ value: 15, position: at15 - 1, scale, step: 1 })).toBe(14);
		// From a value between two steps (a keyframed value at the playhead), the next one that way, not two.
		expect(keyedSliderValue({ value: 15.6, position: toSliderPosition(15.6, scale) + 1, scale, step: 1 })).toBe(16);
		expect(keyedSliderValue({ value: 15.2, position: toSliderPosition(15.2, scale) - 1, scale, step: 1 })).toBe(15);
		// A Page key where ten positions are still less than a step goes one step too.
		expect(keyedSliderValue({ value: 5, position: toSliderPosition(5, scale) + 10, scale, step: 1 })).toBe(6);
		// A move of a step or more (End, Page Up higher up) keeps the slider's own value.
		expect(keyedSliderValue({ value: 15, position: SLIDER_POSITIONS, scale, step: 1 })).toBe(100);
		expect(keyedSliderValue({ value: 80, position: toSliderPosition(80, scale) + 10, scale, step: 1 }))
			.toBe(fromSliderPosition(toSliderPosition(80, scale) + 10, scale));
		// Speed: a log slider with a step of 0.01 leaves 1x both ways.
		const speed = { min: 0.1, max: 5, curve: "log" as const };
		expect(keyedSliderValue({ value: 1, position: toSliderPosition(1, speed) + 1, scale: speed, step: 0.01 })).toBe(1.01);
		expect(keyedSliderValue({ value: 1, position: toSliderPosition(1, speed) - 1, scale: speed, step: 0.01 })).toBe(0.99);
		expect(keyedSliderValue({ value: 0.99, position: toSliderPosition(0.99, speed) + 1, scale: speed, step: 0.01 })).toBe(1);
		// At the ends it stays inside the range.
		expect(keyedSliderValue({ value: 0, position: 0, scale, step: 1 })).toBe(0);
		expect(keyedSliderValue({ value: 99.9, position: SLIDER_POSITIONS, scale, step: 1 })).toBe(100);
	});

	test("near the detent the value settles on it", () => {
		const scale = { min: -180, max: 180, curve: "linear" as const };
		expect(settleOnDetent(4, 0, scale)).toBe(0);
		expect(settleOnDetent(9, 0, scale)).toBe(9);
		expect(settleOnDetent(4, undefined, scale)).toBe(4);
	});

	test("dragging a bounded field crosses its range in about 300 px; an unbounded one moves by its step", () => {
		expect(scrubPerPixel({ min: 0, max: 1, step: 0.01 })).toBeCloseTo(1 / 300, 6);
		expect(scrubPerPixel({ min: -360, max: 360, step: 1 })).toBeCloseTo(2.4, 6);
		expect(scrubPerPixel({ min: -100_000, step: 1 })).toBe(0.5);
		expect(scrubPerPixel({ min: 0.01, step: 0.01 })).toBe(0.01);
	});
});

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

function Panel({ paramKeys }: { paramKeys: string[] }) {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const elements = useEditor((e) => e.selection.getSelectedElements());
	const [selected] = editor.timeline.getElementsWithTracks({ elements });
	return selected && <ElementParamsTab element={selected.element} trackId={elements[0].trackId} paramKeys={paramKeys as never} sectionKey="transform" />;
}

async function show(paramKeys: string[], clip = { trackId: "t-main", elementId: "bg" }) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.selection.setSelectedElements({ elements: [clip] });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Panel paramKeys={paramKeys} /></LocaleProvider>); });
}

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
beforeEach(() => {
	dom.document.body.innerHTML = "";
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	EditorCore.reset();
});

describe("a video clip's settings", () => {
	test("opacity, rotate and shake get a slider on the same row as their number; position does not", async () => {
		await show(["transform.positionX", "transform.rotate", "opacity", "shake.intensity"]);
		const sliders = [...dom.document.querySelectorAll("[role=slider]")];
		expect(sliders).toHaveLength(3);
		// Rotate works in degrees with a mark at 0, opacity in percent; shake is curved, so its position is not its value.
		// In the settings' own order: rotate, shake, then opacity.
		const [rotate, shake, opacity] = sliders;
		expect([rotate.getAttribute("aria-valuemin"), rotate.getAttribute("aria-valuemax"), rotate.getAttribute("aria-valuenow")]).toEqual(["-180", "180", "0"]);
		expect([opacity.getAttribute("aria-valuemin"), opacity.getAttribute("aria-valuemax")]).toEqual(["0", "100"]);
		expect(shake.getAttribute("aria-valuemax")).toBe(String(SLIDER_POSITIONS));
		expect(shake.getAttribute("aria-valuetext")).toBe("0");
		// Each slider shares a row with its number field.
		for (const slider of sliders) {
			const row = slider.closest(".flex.items-center.gap-2");
			expect(row?.querySelector("input")).not.toBeNull();
		}
	});

	test("every number field can be dragged, also without a short label", async () => {
		await show(["transform.positionX", "opacity"]);
		const handles = [...dom.document.querySelectorAll("button.cursor-ew-resize")];
		expect(handles).toHaveLength(2);
	});

	test("the number and its slider follow a finger dragging the number's handle, and release saves once", async () => {
		await show(["transform.positionX", "transform.rotate"]);
		const editor = EditorCore.getInstance();
		const saved = () => editor.scenes.getActiveScene().tracks.main.elements[0].params;
		const [position, rotate] = [...dom.document.querySelectorAll("button.cursor-ew-resize")];
		const shownIn = (handle: unknown) => (handle as HTMLElement).parentElement?.querySelector("input")?.value;
		const pointer = ({ type, on, clientX }: { type: string; on: unknown; clientX: number }) => act(async () => {
			(on as EventTarget).dispatchEvent(new dom.PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, pointerType: "touch", clientX }) as never);
		});
		// A finger's handle is its own to drag: the panel behind it does not scroll.
		expect(position.className).toContain("touch-none");

		await pointer({ type: "pointerdown", on: position, clientX: 100 });
		await pointer({ type: "pointermove", on: dom.document, clientX: 140 });
		// Position moves two canvas pixels per pixel dragged: crossing a frame does not take a screen's width.
		expect(shownIn(position)).toBe("80");
		expect(saved()["transform.positionX"] ?? 0).toBe(0);
		await pointer({ type: "pointerup", on: dom.document, clientX: 140 });
		expect(shownIn(position)).toBe("80");
		expect(saved()["transform.positionX"]).toBe(80);

		await pointer({ type: "pointerdown", on: rotate, clientX: 100 });
		await pointer({ type: "pointermove", on: dom.document, clientX: 110 });
		const during = shownIn(rotate);
		expect(during).not.toBe("0");
		expect(dom.document.querySelector("[role=slider]")?.getAttribute("aria-valuenow")).toBe(during ?? "");
		await pointer({ type: "pointercancel", on: dom.document, clientX: 110 });
		expect(shownIn(rotate)).toBe("0");
		expect(saved()["transform.rotate"] ?? 0).toBe(0);
		// The whole drag was one step, and the dropped one left none.
		await act(async () => { editor.command.undo(); });
		expect(saved()["transform.positionX"] ?? 0).toBe(0);
		expect(editor.command.canUndo()).toBe(false);
	});

	test("arrow keys move a curved slider, as a blur's intensity has, by its step", async () => {
		EditorCore.reset();
		EditorCore.getInstance().save.stop();
		// The panel saves each press and shows the saved value again, as ElementParamsTab does.
		let value = 15;
		let commits = 0;
		const { createRoot } = await import("react-dom/client");
		root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		const draw = () => root?.render(
			<ParamSlider label="Intensity" scale={{ min: 0, max: 100, curve: "quadratic" }} step={1} value={value} format={String}
				onSliding={() => {}} onSlide={(next) => { value = Math.round(next); }} onCommit={() => { commits++; }} onReset={() => {}} />,
		);
		await act(async () => { draw(); });
		const slider = dom.document.querySelector("[role=slider]") as unknown as HTMLElement;
		const press = (key: string) => act(async () => {
			slider.focus();
			slider.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as never);
			draw();
		});
		for (const _ of [1, 2, 3]) await press("ArrowRight");
		expect(value).toBe(18);
		await press("ArrowLeft");
		expect(value).toBe(17);
		// Each press is saved by itself.
		expect(commits).toBe(4);
	});

	test("a text's numbers take what is typed to the hundredth (the size to the tenth); their sliders keep coarser stops", async () => {
		await show(["fontSize", "letterSpacing", "lineHeight"], { trackId: "t-text", elementId: "title" });
		const saved = () => EditorCore.getInstance().scenes.getActiveScene().tracks.overlay[0].elements[0].params;
		const inputs = [...dom.document.querySelectorAll("input")] as unknown as HTMLInputElement[];
		const type = (input: HTMLInputElement, value: string) => act(async () => {
			input.focus();
			Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
			input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			input.blur();
		});
		expect(inputs).toHaveLength(3);
		for (const [index, value] of ["4.4", "-0.34", "1.08"].entries()) await type(inputs[index], value);
		expect(saved()).toMatchObject({ fontSize: 4.4, lineHeight: 1.08, letterSpacing: -0.34 });
		const sliders = [...dom.document.querySelectorAll("[role=slider]")] as unknown as HTMLElement[];
		for (const slider of sliders) await act(async () => {
			slider.focus();
			slider.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }) as never);
		});
		expect(saved()).toMatchObject({ fontSize: 4.5, lineHeight: 1.15, letterSpacing: -0.2 });
	});

	test("arrow keys and Home on a slider save the value, one Undo step per press, and leave the detent", async () => {
		await show(["transform.rotate", "opacity"]);
		const editor = EditorCore.getInstance();
		const saved = () => editor.scenes.getActiveScene().tracks.main.elements[0].params;
		const [rotate, opacity] = [...dom.document.querySelectorAll("[role=slider]")];
		const press = ({ on, key }: { on: unknown; key: string }) => act(async () => {
			(on as HTMLElement).focus();
			(on as EventTarget).dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as never);
		});

		// Rotate's detent at 0 does not pull a key press back to it.
		await press({ on: rotate, key: "ArrowRight" });
		await press({ on: rotate, key: "ArrowRight" });
		expect(saved()["transform.rotate"]).toBe(2);
		expect(editor.timeline.isPreviewActive()).toBe(false);
		await press({ on: opacity, key: "Home" });
		expect(saved().opacity).toBe(0);
		expect(opacity.getAttribute("aria-valuenow")).toBe("0");

		await act(async () => { editor.command.undo(); });
		expect(saved().opacity ?? 1).toBe(1);
		await act(async () => { editor.command.undo(); });
		expect(saved()["transform.rotate"]).toBe(1);
	});
});
