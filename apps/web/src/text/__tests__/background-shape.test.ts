import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { measureTextElement, textBackgroundShape } from "../measure-element";
import { drawStyledText } from "../draw-styled";
import { makeCaption } from "../caption";
import { pickTextStyle } from "../style";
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
const WIDTH = 960;
const HEIGHT = 540;

/** White text in a solid blue box, padded a little so neighbouring lines' boxes do not meet. */
const text = (content: string, params: Record<string, unknown> = {}, caption?: TextElement["caption"]): TextElement => ({
	id: "text", name: "Text", type: "text", startTime: time(0), duration: time(2), trimStart: time(0), trimEnd: time(0),
	...(caption && { caption }),
	params: {
		content, fontFamily: FONT, fontSize: 10, color: "#ffffff", textAlign: "center", lineHeight: 1.6,
		"background.enabled": true, "background.color": "#0000ff", "background.cornerRadius": 0,
		"background.paddingX": 3, "background.paddingY": 3,
		...params,
	},
});

function draw(element: TextElement, seconds = 0.5) {
	const canvas = createCanvas(WIDTH, HEIGHT);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	const layout = measureTextElement({ element, canvasHeight: HEIGHT, localTime: time(seconds), ctx });
	ctx.translate(WIDTH / 2, HEIGHT / 2);
	drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: String(element.params["background.color"]) });
	const data = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
	const at = (x: number, y: number) => {
		const i = (Math.round(HEIGHT / 2 + y) * WIDTH + Math.round(WIDTH / 2 + x)) * 4;
		return [data[i], data[i + 1], data[i + 2], data[i + 3]];
	};
	const measure = (value: string) => {
		const probe = createCanvas(1, 1).getContext("2d");
		probe.font = layout.fontString;
		return probe.measureText(value).width;
	};
	// The middle of line `row`, in the text's own space.
	const lineY = (row: number) => row * layout.lineHeightPx - layout.block.visualCenterOffset;
	return { at, layout, measure, lineY };
}

const BLUE = [0, 0, 255, 255];

test("each line gets its own box, as wide as that line", () => {
	const content = "A MUCH WIDER LINE\nshort";
	const block = draw(text(content));
	const line = draw(text(content, { "background.shape": "line" }));
	const wide = line.layout.lineMetrics[0].width;
	const narrow = line.layout.lineMetrics[1].width;
	// Left of the short line, on its row: the whole-text box fills it, a box per line does not.
	const x = -wide / 2 + 2;
	expect(x).toBeLessThan(-narrow / 2 - 10);
	expect(block.at(x, block.lineY(1))).toEqual(BLUE);
	expect(line.at(x, line.lineY(1))[3]).toBe(0);
	// The wide line's box and the padding around the short line are filled.
	expect(line.at(x, line.lineY(0) - line.layout.lineHeightPx / 2 + 1)).toEqual(BLUE);
	expect(line.at(-narrow / 2 - 1, line.lineY(1))).toEqual(BLUE);
	// The per-line boxes stay inside the text's bounds, which do not change.
	expect(line.layout.visualRect).toEqual(block.layout.visualRect);
});

test("each word gets its own box, with the space between words left open", () => {
	const content = "WORD WORD";
	const line = draw(text(content, { "background.shape": "line" }));
	const word = draw(text(content, { "background.shape": "word" }));
	const total = word.layout.lineMetrics[0].width;
	const gap = -total / 2 + word.measure("WORD") + word.measure(" ") / 2;
	expect(line.at(gap, 0)).toEqual(BLUE);
	expect(word.at(gap, 0)[3]).toBe(0);
	// Each word's box reaches past its letters by the padding.
	expect(word.at(-total / 2 - 1, 0)).toEqual(BLUE);
	expect(word.at(total / 2 + 1, 0)).toEqual(BLUE);
});

test("a caption's word boxes match its words, also when the words are placed by the caption layout", () => {
	const caption = makeCaption("WORD WORD", 2, [
		{ text: "WORD", start: 0, end: 1 },
		{ text: "WORD", start: 1, end: 2 },
	]);
	const { at, layout } = draw(text("WORD WORD", { "background.shape": "word" }, caption));
	const [first, second] = layout.wordRuns!;
	const gap = (first.x + first.width + second.x) / 2;
	expect(at(gap, first.y)[3]).toBe(0);
	expect(at(first.x - 1, first.y)).toEqual(BLUE);
	expect(at(second.x + second.width + 1, second.y)).toEqual(BLUE);
});

test("with words revealed as they are spoken, a line's box covers only the words shown so far", () => {
	const caption = makeCaption("FIRST SECOND", 2, [
		{ text: "FIRST", start: 0, end: 1 },
		{ text: "SECOND", start: 1, end: 2 },
	]);
	const reveal = { "caption.reveal": true, "caption.revealFade": 0.1, "caption.revealPop": 1 };
	const early = draw(text("FIRST SECOND", { ...reveal, "background.shape": "line" }, caption), 0.5);
	const later = draw(text("FIRST SECOND", { ...reveal, "background.shape": "line" }, caption), 1.5);
	const block = draw(text("FIRST SECOND", { ...reveal }, caption), 0.5);
	const [first, second] = early.layout.wordRuns!;
	const inSecond = second.x + second.width / 2;
	// The whole-text box is there from the start; the line's box reaches the second word once it is said.
	expect(block.at(inSecond, second.y)).toEqual(BLUE);
	expect(early.at(inSecond, second.y)[3]).toBe(0);
	expect(early.at(first.x - 1, first.y)).toEqual(BLUE);
	expect(later.at(second.x + second.width + 1, second.y)).toEqual(BLUE);
});

test("a word's box fades in with its word", () => {
	const caption = makeCaption("FIRST SECOND", 2, [
		{ text: "FIRST", start: 0, end: 1 },
		{ text: "SECOND", start: 1, end: 2 },
	]);
	const reveal = { "caption.reveal": true, "caption.revealFade": 0.2, "caption.revealPop": 1, "background.shape": "word" };
	const { at, layout } = draw(text("FIRST SECOND", reveal, caption), 1.1);
	const second = layout.wordRuns![1];
	const alpha = at(second.x - 1, second.y)[3];
	expect(alpha).toBeGreaterThan(0);
	expect(alpha).toBeLessThan(255);
});

test("a see-through color is laid on once where line boxes overlap", () => {
	const content = "SAME\nSAME";
	const { at, layout, lineY } = draw(text(content, { "background.shape": "line", "background.color": "#0000ff80", "background.paddingY": 30 }));
	const width = layout.lineMetrics[0].width;
	const x = -width / 2 - 1;
	const between = (lineY(0) + lineY(1)) / 2;
	const single = at(x, lineY(0) - layout.lineHeightPx / 2)[3];
	expect(single).toBeGreaterThan(100);
	expect(at(x, between)[3]).toBe(single);
});

test("an active word that grows takes its box with it, and the text's bounds make room", () => {
	const caption = makeCaption("ONE TWO", 2, [
		{ text: "ONE", start: 0, end: 1 },
		{ text: "TWO", start: 1, end: 2 },
	]);
	const active = { "caption.activeEnabled": true, "caption.activeScale": 1.5, "caption.activeColor": "#ffff00" };
	const plain = draw(text("ONE TWO", { "background.shape": "word" }, caption));
	const grown = draw(text("ONE TWO", { ...active, "background.shape": "word" }, caption), 0.5);
	const first = grown.layout.wordRuns![0];
	const padding = 3 * grown.layout.fontSizeRatio;
	// Past the plain box's left edge, inside the grown one.
	const x = first.x - padding - first.width * 0.1;
	expect(plain.at(x, first.y)[3]).toBe(0);
	expect(grown.at(x, first.y)).toEqual(BLUE);
	expect(grown.layout.visualRect.left).toBeLessThanOrEqual(first.x + first.width / 2 - (first.width / 2 + padding) * 1.5);
});

test("the shape is a style: presets keep it, and an unknown shape draws one box", () => {
	expect(pickTextStyle({ "background.shape": "word", content: "x" })).toEqual({ "background.shape": "word" });
	expect(textBackgroundShape("line")).toBe("line");
	expect(textBackgroundShape("circle")).toBe("block");
	expect(textBackgroundShape(undefined)).toBe("block");
});
