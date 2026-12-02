import { describe, expect, test } from "bun:test";
import { captionVisualOrder, isRtlWord } from "./caption-bidi";
import { captionTokens } from "./caption";
import { measureTextLayout } from "./primitives";

/** The words of one-line text, in the order they are placed left to right. */
const placed = (text: string) => {
	const tokens = captionTokens(text);
	return captionVisualOrder(text, tokens, [tokens.map((_, index) => index)])[0].map((index) => tokens[index]);
};

describe("caption words in reading order", () => {
	test("a left-to-right caption keeps its order (and its lines, untouched)", () => {
		const lines = [[0, 1], [2]];
		expect(captionVisualOrder("hello big world", ["hello", "big", "world"], lines)).toBe(lines);
		expect(placed("Ternyata 19 November, gas!")).toEqual(["Ternyata", "19", "November,", "gas!"]);
	});

	test("Hebrew and Arabic read from the right: the first word is placed rightmost", () => {
		expect(placed("שלום עולם")).toEqual(["עולם", "שלום"]);
		expect(placed("مرحبا بالعالم الجميل")).toEqual(["الجميل", "بالعالم", "مرحبا"]);
	});

	test("Latin words inside a right-to-left line stay in their own order", () => {
		expect(placed("שלום world hello")).toEqual(["world", "hello", "שלום"]);
		// A number after Latin text belongs to it.
		expect(placed("קניתי iPhone 15 אתמול")).toEqual(["אתמול", "iPhone", "15", "קניתי"]);
	});

	test("numbers between right-to-left words: each number reads left to right, the words around them right to left", () => {
		expect(placed("שלום 12 34 עולם")).toEqual(["עולם", "34", "12", "שלום"]);
		expect(placed("الساعة 19:00 اليوم")).toEqual(["اليوم", "19:00", "الساعة"]);
	});

	test("right-to-left words inside a left-to-right line are reversed among themselves", () => {
		expect(placed("hello שלום עולם world")).toEqual(["hello", "עולם", "שלום", "world"]);
	});

	test("punctuation on its own takes the direction around it", () => {
		expect(placed("שלום - עולם")).toEqual(["עולם", "-", "שלום"]);
		expect(placed("hello - world")).toEqual(["hello", "-", "world"]);
	});

	test("the first letter decides a paragraph's direction; each wrapped line is reordered on its own", () => {
		const text = "אחת שתיים שלוש\nfour five שש";
		const tokens = captionTokens(text);
		// Wrapped as [אחת שתיים] [שלוש] [four five שש].
		const lines = captionVisualOrder(text, tokens, [[0, 1], [2], [3, 4, 5]]);
		expect(lines.map((line) => line.map((index) => tokens[index]))).toEqual([["שתיים", "אחת"], ["שלוש"], ["four", "five", "שש"]]);
	});

	test("a word is drawn right to left when it starts with a right-to-left letter", () => {
		expect(["שלום,", "مرحبا!", "world", "15", "-"].map(isRtlWord)).toEqual([true, true, false, false, false]);
	});
});

describe("caption layout", () => {
	/** 10 px per character. */
	const ctx = {
		font: "", textBaseline: "alphabetic", textAlign: "left", letterSpacing: "0px",
		save() {}, restore() {},
		measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10 }),
	} as unknown as CanvasRenderingContext2D;
	const layout = (content: string) => measureTextLayout({
		text: { content, fontSize: 48, fontFamily: "Inter", fontWeight: "normal", fontStyle: "normal", textAlign: "center", caption: { maxWidth: 0, noOrphan: false, wordSpacing: 0 } },
		canvasHeight: 1080, ctx,
	});

	test("places a Hebrew caption's first spoken word on the right, keeping runs in spoken order", () => {
		// "שלום" (4) + space (1) + "עולם" (4) = 90 px, centered.
		expect(layout("שלום עולם").wordRuns?.map((run) => [run.text, run.index, run.x, run.rtl])).toEqual([
			["שלום", 0, 5, true], ["עולם", 1, -45, true],
		]);
	});

	test("leaves a left-to-right caption's positions as they were", () => {
		expect(layout("go now").wordRuns?.map((run) => [run.text, run.x, run.rtl])).toEqual([["go", -30, undefined], ["now", 0, undefined]]);
	});
});
