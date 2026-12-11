import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { boundsLeaveCanvas, getElementBounds } from "@/preview/element-bounds";
import { resetTextMeasurementContext } from "@/text/measure-element";
import { fixture, t, text } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TextOffCanvasHint } = await import("./text-off-canvas-hint");

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family))
	?? GlobalFonts.families[0]?.family ?? "sans-serif";
const canvasSize = { width: 1920, height: 1080 };
const LONG = "M".repeat(60);
const title = (params: { content: string } & Record<string, number | string>): TextElement => {
	const element = text("title", 0, 4);
	return { ...element, params: { ...element.params, fontFamily: FONT, fontSize: 15, ...params } };
};
/** The same text as a caption: word timings make it wrap at its maximum line width. */
const caption = (element: TextElement): TextElement => ({
	...element,
	caption: {
		approximate: true,
		words: String(element.params.content).split(" ").map((word, index) => ({ text: word, start: index * 0.2, end: index * 0.2 + 0.2 })),
	},
});
// Bounds measure with the editor's own context, made from the OffscreenCanvas installed below.
const leaves = (element: TextElement) => {
	const bounds = getElementBounds({ element, canvasSize, localTime: 0 });
	if (!bounds) throw new Error("no bounds");
	return boundsLeaveCanvas({ bounds, canvasSize });
};

describe("a text that runs past the canvas edge", () => {
	test("a long title, or a short one moved to the edge, leaves the canvas; a short one in the middle does not", () => {
		expect(leaves(title({ content: LONG }))).toBe(true);
		expect(leaves(title({ content: "Hello" }))).toBe(false);
		expect(leaves(title({ content: "Hello", "transform.positionX": 930 }))).toBe(true);
		expect(leaves(title({ content: "Hello", "transform.positionY": -520 }))).toBe(true);
	});

	test("a long caption fits once it has a maximum line width; a single long word still does not", () => {
		const sentence = Array.from({ length: 12 }, () => "words").join(" ");
		expect(leaves(caption(title({ content: sentence, fontSize: 5 })))).toBe(true);
		expect(leaves(caption(title({ content: sentence, fontSize: 5, "caption.maxWidth": 1200 })))).toBe(false);
		expect(leaves(caption(title({ content: LONG, fontSize: 5, "caption.maxWidth": 1200 })))).toBe(true);
		// A title without word timings does not wrap at all.
		expect(leaves(title({ content: sentence, fontSize: 5, "caption.maxWidth": 1200 }))).toBe(true);
	});

	test("a rotated box is checked by its corners", () => {
		// Wider than tall: low in the frame it fits lying down, not standing up.
		const low = title({ content: "Hello", fontSize: 10, "transform.positionY": 420 });
		expect(leaves(low)).toBe(false);
		expect(leaves({ ...low, params: { ...low.params, "transform.rotate": 90 } })).toBe(true);
		expect(leaves({ ...low, params: { ...low.params, "transform.rotate": 90, "transform.positionY": 0 } })).toBe(false);
	});
});

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
	// The editor measures text with an offscreen canvas.
	OffscreenCanvas: Canvas,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	// A context an earlier test made (from a fake canvas, or none) would measure instead of this real one.
	resetTextMeasurementContext();
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
	// Last, once the real canvas is gone: the files after this one make their own context.
	resetTextMeasurementContext();
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

async function hintFor(element: TextElement) {
	if (root) await act(async () => { root?.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", duration: t(4), createdAt: date, updatedAt: date },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize, background: { type: "color", color: "#000000" } },
		currentSceneId: "main", scenes, version: 1,
	} });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><TextOffCanvasHint element={element} /></LocaleProvider>); });
	return dom.document.querySelector("[role=status]")?.textContent ?? null;
}

describe("the Text tab", () => {
	test("says so under the content when part of the text is outside the canvas, and nothing otherwise", async () => {
		expect(await hintFor(title({ content: LONG }))).toBe("Part of this text is outside the canvas. Make it smaller, move it, or add line breaks.");
		expect(await hintFor(title({ content: "Hello" }))).toBeNull();
		// Only a caption wraps at a maximum line width, so only a caption is told to set one.
		expect(await hintFor(caption(title({ content: LONG })))).toContain("set a maximum line width");
	});
});
