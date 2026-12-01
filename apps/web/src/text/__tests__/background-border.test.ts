import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { measureTextElement } from "../measure-element";
import { drawStyledText } from "../draw-styled";
import type { TextElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";
const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const time = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
/** A quote card: bold text in a navy box with a red frame. */
const card = (params: Record<string, unknown> = {}): TextElement => ({
	id: "card", name: "Card", type: "text", startTime: time(0), duration: time(2), trimStart: time(0), trimEnd: time(0),
	params: {
		content: "QUOTE", fontFamily: FONT, fontSize: 10, fontWeight: "bold", color: "#ffffff",
		"background.enabled": true, "background.color": "#000080", "background.cornerRadius": 0,
		"background.paddingX": 40, "background.paddingY": 40, "background.borderColor": "#ff0000", "background.borderWidth": 8,
		...params,
	},
});

function draw(element: TextElement) {
	const canvas = createCanvas(640, 360);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	const layout = measureTextElement({ element, canvasHeight: 360, localTime: time(0.5), ctx });
	ctx.translate(320, 180);
	drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: String(element.params["background.color"]) });
	const data = ctx.getImageData(0, 0, 640, 360).data;
	const rect = layout.visualRect;
	const at = (x: number, y: number) => {
		const i = (Math.round(180 + y) * 640 + Math.round(320 + x)) * 4;
		return [data[i], data[i + 1], data[i + 2], data[i + 3]];
	};
	return { rect, at, layout };
}

test("the box's border is drawn inside its edge, over the fill, and the box keeps its size", () => {
	const framed = draw(card());
	const plain = draw(card({ "background.borderWidth": 0 }));
	expect(framed.rect).toEqual(plain.rect);
	const { rect, at } = framed;
	const middle = rect.top + rect.height / 2;
	// Just inside the left edge: the frame. Further in (padding, no glyphs): the fill. Outside: nothing.
	expect(at(rect.left + 2, middle)).toEqual([255, 0, 0, 255]);
	expect(at(rect.left + 14, middle)).toEqual([0, 0, 128, 255]);
	expect(at(rect.left - 3, middle)[3]).toBe(0);
	expect(plain.at(rect.left + 2, middle)).toEqual([0, 0, 128, 255]);
});

test("a box with only a border (transparent fill) still draws its frame and keeps its size", () => {
	const outline = draw(card({ "background.color": "transparent" }));
	const filled = draw(card());
	expect(outline.rect).toEqual(filled.rect);
	const { rect, at } = outline;
	const middle = rect.top + rect.height / 2;
	expect(at(rect.left + 2, middle)).toEqual([255, 0, 0, 255]);
	expect(at(rect.left + 14, middle)[3]).toBe(0);
});

test("the border's width and color come from the params", () => {
	const small = draw(card()).layout.resolvedBackground;
	expect(small.borderWidth).toBe(8);
	expect(small.borderColor).toBe("#ff0000");
});
