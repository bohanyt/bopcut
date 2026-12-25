import { expect, mock, test } from "bun:test";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { getElementBounds, getVisibleElementsWithBounds, shownTransform } from "@/preview/element-bounds";
import { placeAround } from "@/preview/transform-gesture";
import { hitTest } from "@/preview/hit-test";
import type { SceneTracks, TextElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { editedText } = await import("@/preview/components/text-edit-overlay");

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family))
	?? GlobalFonts.families[0]?.family ?? "sans-serif";
const canvasSize = { width: 1920, height: 1080 };
const ctx = createCanvas(16, 16).getContext("2d") as unknown as CanvasRenderingContext2D;

const textElement = (content: string): TextElement => ({
	id: "title",
	name: "Title",
	type: "text",
	startTime: 0 as MediaTime,
	duration: (2 * TICKS_PER_SECOND) as MediaTime,
	trimStart: 0 as MediaTime,
	trimEnd: 0 as MediaTime,
	params: { content, fontFamily: FONT, fontSize: 15 },
});

const bounds = (content: string) =>
	getElementBounds({ element: textElement(content), canvasSize, localTime: 0, textContext: ctx });

test("a text with all its characters deleted can still be clicked in the preview", () => {
	for (const content of ["", "\n"]) {
		const empty = bounds(content);
		if (!empty) throw new Error("no bounds");
		const line = bounds("M");
		if (!line) throw new Error("no bounds");
		// At least about one line tall and as wide as that, around the text's position.
		expect(empty.height).toBeGreaterThanOrEqual(line.height * 0.9);
		expect(empty.width).toBeGreaterThanOrEqual(line.height * 0.9);
		const hit = hitTest({
			canvasX: empty.cx,
			canvasY: empty.cy,
			elementsWithBounds: [{ trackId: "t", elementId: "title", element: textElement(content), bounds: empty }],
		});
		expect(hit?.elementId).toBe("title");
	}
});

test("a text with characters keeps its own bounds", () => {
	const long = bounds("A long line of text");
	const short = bounds("A");
	if (!long || !short) throw new Error("no bounds");
	expect(long.width).toBeGreaterThan(short.width * 4);
});

test("a narrow text of many lines has a box as wide as its widest line, not as wide as it is tall", () => {
	const line = bounds("SETAHUN");
	const tall = bounds(Array.from({ length: 12 }, () => "SETAHUN").join("\n"));
	if (!line || !tall) throw new Error("no bounds");
	expect(tall.height).toBeGreaterThan(line.width * 2);
	expect(tall.width).toBeCloseTo(line.width, 3);
});

test("deleting every character on the canvas leaves no text, not a line break", () => {
	expect(editedText("\n")).toBe("");
	expect(editedText("")).toBe("");
	expect(editedText("Two\nlines")).toBe("Two\nlines");
	expect(editedText("\n\n")).toBe("\n\n");
});

test("a text aligned to one side is resized and turned around the middle of its box", () => {
	const shared = globalThis.OffscreenCanvas;
	Object.assign(globalThis, { OffscreenCanvas: class { getContext() { return ctx; } } });
	try {
		for (const textAlign of ["left", "right", "center"]) {
			const plain = textElement("A long line of text");
			const params = { ...plain.params, textAlign, "transform.positionX": 40, "transform.positionY": -30, "transform.rotate": 30, "transform.scaleX": 1.2, "transform.scaleY": 0.8 };
			const element = { ...plain, params } as TextElement;
			const tracks = { overlay: [{ id: "t", type: "text", name: "T", hidden: false, elements: [element] }], main: { id: "m", type: "video", elements: [] }, audio: [] } as unknown as SceneTracks;
			const [seen] = getVisibleElementsWithBounds({ tracks, currentTime: 0, canvasSize, mediaAssets: [] });
			const from = shownTransform({ element, localTime: 0, tracks });
			if (textAlign === "center") {
				expect(seen.middle).toBeUndefined();
				continue;
			}
			expect(Math.abs(seen.middle?.x ?? 0)).toBeGreaterThan(100);
			const change = { scaleX: 2, scaleY: 1.5, rotate: 75 };
			const place = placeAround(seen.middle, from, change);
			const changed = { ...element, params: { ...params, ...place, "transform.scaleX": 2, "transform.scaleY": 1.5, "transform.rotate": 75 } } as TextElement;
			const after = getElementBounds({ element: changed, canvasSize, localTime: 0, textContext: ctx });
			expect(after?.cx).toBeCloseTo(seen.bounds.cx, 4);
			expect(after?.cy).toBeCloseTo(seen.bounds.cy, 4);
		}
	} finally {
		Object.assign(globalThis, { OffscreenCanvas: shared });
	}
});
