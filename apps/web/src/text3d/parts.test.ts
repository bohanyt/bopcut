import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { movedParts } from "@/model3d/parts";
import { setLetters, textModel } from "@/model3d/text-model";
import { measureTextElement } from "@/text/measure-element";
import type { TextElement } from "@/timeline";
import { TEXT_3D } from "./params";
import { putBack, textParts } from "./parts";
import { text3dState } from "./state";

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";
const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});
const ctx = () => createCanvas(16, 16).getContext("2d") as unknown as CanvasRenderingContext2D;
const clip = (content: string, params = {}) =>
	({ id: "title", name: "Title", type: "text", startTime: 0, duration: 600_000, trimStart: 0, trimEnd: 0, params: { content, fontFamily: FONT, fontSize: 10, [TEXT_3D]: true, ...params } }) as unknown as TextElement;
const listed = (element: TextElement) => textParts(element, 900, ctx());

test("the words and letters have the names the drawn ones have, with emoji and Arabic, over lines and in the case shown", () => {
	for (const element of [clip("Game over"), clip("Hai  kamu\nya"), clip("👨‍👩‍👧 éa 🇮🇩!"), clip("مرحبا بالعالم\nok"), clip(" "), clip("ab cd", { textCase: "upper", textAlign: "left" })]) {
		const layout = measureTextElement({ element, canvasHeight: 900, localTime: 0, ctx: ctx() });
		const model = textModel(`parts-${String(element.params.content)}`);
		setLetters(model, text3dState({ params: element.params, localTime: 0, layout, color: "#ffffff", canvasHeight: 900, ctx: ctx() }).letters);
		const words = listed(element);
		expect(words.flatMap(({ name, letters }) => [name, ...letters.map((letter) => letter.name)]).sort()).toEqual([...model.parts.keys()].sort());
		// Each letter in the word it is drawn in.
		for (const { name, letters } of words) for (const letter of letters) expect(model.parts.get(letter.name)?.node.parent?.name).toBe(name);
	}
});

test("each shows its own characters: an emoji of several code points is one letter, a line of Arabic one part", () => {
	const shown = (element: TextElement) => listed(element).map(({ text, letters }) => [text, letters.map((letter) => `${letter.number}${letter.text}`)]);
	expect(shown(clip("Game over"))).toEqual([["Game", ["1G", "2a", "3m", "4e"]], ["over", ["5o", "6v", "7e", "8r"]]]);
	expect(shown(clip("👨‍👩‍👧 🇮🇩!"))).toEqual([["👨‍👩‍👧", ["1👨‍👩‍👧"]], ["🇮🇩!", ["2🇮🇩", "3!"]]]);
	expect(shown(clip("مرحبا بالعالم"))).toEqual([["مرحبا بالعالم", ["1مرحبا بالعالم"]]]);
	expect(shown(clip("ab", { textCase: "upper" }))).toEqual([["AB", ["1A", "2B"]]]);
});

test("a part put back is at rest without keyframes, the others and the text keep theirs", () => {
	const keys = { keys: [] } as never;
	const moved = { params: { color: "#fff", "part.letter_1.positionY": 40, "part.letter_10.scale": 2, "part.word_1.scale": 2 }, animations: { rotationY: keys, "part.letter_1.rotationX": keys, "part.letter_99.scale": keys } };
	expect(putBack(moved, "letter_1")).toEqual({ params: { ...moved.params, "part.letter_1.positionY": 0 }, animations: { rotationY: keys, "part.letter_99.scale": keys } });
	const all = putBack(moved);
	expect(all).toEqual({ params: { color: "#fff", "part.letter_1.positionY": 0, "part.letter_10.scale": 1, "part.word_1.scale": 1 }, animations: { rotationY: keys } });
	expect([movedParts(moved).size, movedParts(all).size]).toEqual([4, 0]);
	expect(putBack({ params: { color: "#fff" } })).toEqual({ params: { color: "#fff" } });
});
