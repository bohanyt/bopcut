import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import type { ParamValues } from "@/params";
import type { TextElement } from "@/timeline";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { distributeWordTimings } from "./caption";
import { drawStyledText } from "./draw-styled";
import { getTextVisualRect } from "./layout";
import { measureTextElement } from "./measure-element";

// A font that exists on this machine: CI runners have no Arial.
const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const HEIGHT = 1080;
const ctx = () => createCanvas(1920, HEIGHT).getContext("2d") as unknown as CanvasRenderingContext2D;
const title = (content: string, params: ParamValues = {}): TextElement => ({
	id: "t", name: "t", type: "text", startTime: 0 as MediaTime, duration: (2 * TICKS_PER_SECOND) as MediaTime, trimStart: 0 as MediaTime, trimEnd: 0 as MediaTime,
	params: { content, fontFamily: FONT, fontSize: 6, ...params },
});
const BOX = { "background.enabled": true, "background.color": "#ffffff", "background.paddingX": 40, "background.paddingY": 20 };
const measure = (element: TextElement) => measureTextElement({ element, canvasHeight: HEIGHT, localTime: 0, ctx: ctx() });
const rectOf = (element: TextElement) => {
	const { textAlign, block, resolvedBackground, fontSizeRatio } = measure(element);
	return getTextVisualRect({ textAlign, block, background: resolvedBackground, fontSizeRatio });
};

const LONG = "How a small team in Bandung built a video editor in one year";
const FULL = 6 * (HEIGHT / 90);

describe("text with a max width", () => {
	test("without one nothing changes", () => {
		const { block, lines, scaledFontSize } = measure(title(LONG));
		for (const params of [{ "fit.width": 0 }, { "fit.width": 0, "fit.lines": 2, "fit.grow": "up" }] as ParamValues[]) {
			const same = measure(title(LONG, params));
			expect([same.lines, same.scaledFontSize, same.block]).toEqual([lines, scaledFontSize, block]);
		}
		expect(lines).toEqual([LONG]);
	});

	test("text that fits stays as it was typed, its spaces and lines too", () => {
		const typed = "Two  spaces\n\nand an empty line";
		const { lines, scaledFontSize } = measure(title(typed, { "fit.width": 1900 }));
		expect(lines).toEqual(typed.split("\n"));
		expect(scaledFontSize).toBe(FULL);
	});

	test("wraps between words at full size first, and leaves no word alone on the last line", () => {
		const { lines, scaledFontSize, block } = measure(title(LONG, { "fit.width": 700 }));
		expect(scaledFontSize).toBe(FULL);
		expect(lines.length).toBeGreaterThan(2);
		expect(lines.join(" ")).toBe(LONG);
		expect(block.maxWidth).toBeLessThanOrEqual(700);
		expect(lines[lines.length - 1].split(" ").length).toBeGreaterThan(1);
	});

	test("shrinks when it would take more lines than it may, only as far as it has to, and its padding counts", () => {
		const params = { ...BOX, "fit.width": 900, "fit.lines": 2 };
		const { lines, scaledFontSize } = measure(title(LONG, params));
		expect(lines).toHaveLength(2);
		expect(scaledFontSize).toBeLessThan(FULL);
		expect(rectOf(title(LONG, params)).width).toBeLessThanOrEqual(900);
		// One step larger does not fit.
		const share = scaledFontSize / FULL + 0.02;
		expect(measure(title(LONG, { ...params, fontSize: 6 * share, "background.paddingX": 40, "fit.lines": 0 })).lines.length).toBeGreaterThan(2);
	});

	test("letter spacing shrinks along", () => {
		const { letterSpacing, scaledFontSize, block } = measure(title("SPACED OUT TITLE", { letterSpacing: 20, "fit.width": 700, "fit.lines": 1 }));
		expect(scaledFontSize).toBeLessThan(FULL);
		expect(letterSpacing / 20).toBeCloseTo(scaledFontSize / FULL, 6);
		expect(block.maxWidth).toBeLessThanOrEqual(700);
	});

	test("one long word only shrinks, and nothing is cut off below half the size", () => {
		const word = "Donaudampfschifffahrtsgesellschaft";
		const wide = measure(title(word)).block.maxWidth;
		const fits = measure(title(word, { "fit.width": wide * 0.8 }));
		expect(fits.lines).toEqual([word]);
		expect(fits.scaledFontSize / FULL).toBeCloseTo(0.8, 1);
		const tooLong = measure(title(word, { "fit.width": 100 }));
		expect(tooLong.lines).toEqual([word]);
		expect(tooLong.scaledFontSize).toBeCloseTo(FULL / 2, 6);
		// More words than fit at half size stay on the lines they may take.
		const many = measure(title(LONG, { "fit.width": 200, "fit.lines": 2 }));
		expect(many.lines).toHaveLength(2);
		expect(many.lines.join(" ")).toBe(LONG);
		expect(many.scaledFontSize).toBeCloseTo(FULL / 2, 6);
	});

	test("lines the person made count, but are not joined", () => {
		const { lines, scaledFontSize } = measure(title("One\nTwo\nThree", { "fit.width": 900, "fit.lines": 2 }));
		expect(lines).toEqual(["One", "Two", "Three"]);
		expect(scaledFontSize).toBe(FULL);
	});

	test("grows to the side it should: the other edge of its box stays", () => {
		const edges = (content: string, grow: string, lines = 0) => {
			const { top, height } = rectOf(title(content, { ...BOX, "fit.width": 700, "fit.lines": lines, "fit.grow": grow }));
			return [top, top + height];
		};
		for (const lines of [0, 2]) {
			const [top, bottom] = edges("Short", "both", lines);
			expect(edges(LONG, "down", lines)[0]).toBeCloseTo(top, 6);
			expect(edges(LONG, "down", lines)[1]).toBeGreaterThan(bottom);
			expect(edges(LONG, "up", lines)[1]).toBeCloseTo(bottom, 6);
			expect(edges(LONG, "up", lines)[0]).toBeLessThan(top);
			const [above, below] = edges(LONG, "both", lines);
			expect(above + below).toBeCloseTo(0, 6);
		}
	});

	test("the letters are drawn inside the box it says it takes", () => {
		const element = title(LONG, { ...BOX, color: "#000000", "fit.width": 700, "fit.lines": 3, "fit.grow": "up", textAlign: "left" });
		const canvas = createCanvas(1920, HEIGHT);
		const draw = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
		draw.translate(400, 800);
		drawStyledText({ ctx: draw, layout: measure(element), textColor: "#000000", backgroundColor: "#ffffff" });
		const { data } = canvas.getContext("2d").getImageData(0, 0, 1920, HEIGHT);
		let [left, top, right, bottom] = [1920, HEIGHT, 0, 0];
		for (let i = 3; i < data.length; i += 4) {
			if (data[i] < 128) continue;
			const [x, y] = [((i - 3) / 4) % 1920, Math.floor((i - 3) / 4 / 1920)];
			[left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
		}
		const rect = rectOf(element);
		for (const [seen, said] of [[left, 400 + rect.left], [top, 800 + rect.top], [right, 400 + rect.left + rect.width], [bottom, 800 + rect.top + rect.height]]) expect(Math.abs(seen - said)).toBeLessThanOrEqual(1);
	});

	test("the same text is not fitted again, and a font that has loaded since is", () => {
		const element = title(LONG, { "fit.width": 700, "fit.lines": 2 });
		const counting = ctx();
		let [measured, wider] = [0, 1];
		const own = counting.measureText.bind(counting);
		counting.measureText = ((text: string) => {
			measured++;
			const metrics = own(text);
			return new Proxy(metrics, { get: (target, key) => (key === "width" ? target.width * wider : Reflect.get(target, key)) });
		}) as typeof counting.measureText;
		const again = () => { measured = 0; return measureTextElement({ element, canvasHeight: HEIGHT, localTime: 0, ctx: counting }); };
		const first = again();
		const work = measured;
		expect(again().lines).toEqual(first.lines);
		expect(measured).toBeLessThan(work / 2);
		wider = 1.5;
		expect(again().scaledFontSize).toBeLessThan(first.scaledFontSize);
	});

	test("a caption keeps its own line width", () => {
		const element = { ...title("Hello big world", { "fit.width": 50, "fit.lines": 1 }), caption: distributeWordTimings("Hello big world", 2) } as TextElement;
		expect(measure(element).scaledFontSize).toBe(FULL);
	});
});
