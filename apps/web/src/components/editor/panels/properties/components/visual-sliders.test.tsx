import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { fromSliderPosition, scrubPerPixel, settleOnDetent, SLIDER_POSITIONS, toSliderPosition } from "@/params/slider-scale";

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
	return selected && <ElementParamsTab element={selected.element} trackId="t-main" paramKeys={paramKeys as never} sectionKey="transform" />;
}

async function show(paramKeys: string[]) {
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
	editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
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
		// Rotate works in degrees with a mark at 0; shake is curved, so its position is not its value.
		// In the settings' own order: rotate, shake, then opacity.
		const [rotate, shake, opacity] = sliders;
		expect([rotate.getAttribute("aria-valuemin"), rotate.getAttribute("aria-valuemax"), rotate.getAttribute("aria-valuenow")]).toEqual(["-180", "180", "0"]);
		expect([opacity.getAttribute("aria-valuemin"), opacity.getAttribute("aria-valuemax")]).toEqual(["0", "1"]);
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
});
