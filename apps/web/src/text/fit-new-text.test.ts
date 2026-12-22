import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { buildAgentElement } from "@/agent/elements";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import type { TextElement } from "@/timeline";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { fitNewTextToCanvas } from "./fit-new-text";
import { textWidthShare } from "./frame-room";
import { getTextMeasurementContext, measureTextElement } from "./measure-element";

// A font that exists on this machine: CI runners have no Arial.
const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const VERTICAL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };

const newText = (content: string) =>
	buildTextElement({
		raw: { ...DEFAULTS.text.element, params: { ...DEFAULTS.text.element.params, content, fontFamily: FONT } },
		startTime: ZERO_MEDIA_TIME,
	});
const widthOf = (element: Omit<TextElement, "id">, canvas: { height: number }) =>
	measureTextElement({ element: { ...element, id: "" }, canvasHeight: canvas.height, localTime: 0, ctx: getTextMeasurementContext() }).visualRect.width;

test("the default text added to a vertical frame starts inside it", () => {
	const built = newText("Teks bawaan");
	// At the default size it is wider than the frame.
	expect(widthOf(built, VERTICAL)).toBeGreaterThan(VERTICAL.width);
	const fitted = fitNewTextToCanvas({ element: built, canvas: VERTICAL });
	expect(fitted.params.fontSize).toBeLessThan(15);
	expect(widthOf(fitted, VERTICAL)).toBeLessThanOrEqual(VERTICAL.width * textWidthShare(VERTICAL));
	// Smaller only as far as it has to be.
	expect(widthOf(fitted, VERTICAL)).toBeGreaterThan(VERTICAL.width * textWidthShare(VERTICAL) * 0.9);
});

test("a new text that already fits keeps the default size", () => {
	const built = newText("Teks bawaan");
	expect(fitNewTextToCanvas({ element: built, canvas: WIDE })).toBe(built);
});

test("a scaled-up text is fitted with its scale", () => {
	const built = newText("Hi");
	const scaled = { ...built, params: { ...built.params, "transform.scaleX": 6, "transform.scaleY": 6 } };
	const fitted = fitNewTextToCanvas({ element: scaled, canvas: VERTICAL });
	expect(widthOf(fitted, VERTICAL) * 6).toBeLessThanOrEqual(VERTICAL.width * textWidthShare(VERTICAL));
});

test("an agent's text left at the default size starts inside the frame; one it sized keeps its size", () => {
	const build = (params: Record<string, string | number>) =>
		buildAgentElement({ e: { name: "Title", start: 0, duration: 2, text: "Teks bawaan", params: { fontFamily: FONT, ...params } }, trackId: "t", canvas: VERTICAL, keyframes: [], attachments: [], rules: [], motions: [] });
	const plain = build({});
	expect(plain.params.fontSize).toBeLessThan(15);
	expect(widthOf(plain, VERTICAL)).toBeLessThanOrEqual(VERTICAL.width * textWidthShare(VERTICAL));
	expect(build({ fontSize: 15 }).params.fontSize).toBe(15);
	expect(build({ "transform.scaleX": 0.5 }).params.fontSize).toBe(15);
});
