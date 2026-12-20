import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { applyAnimationPresets } from "@/animation/presets";
import { updateAgentCaption } from "@/agent/captions";
import type { TextElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { makeCaption } from "../caption";
import { drawStyledText } from "../draw-styled";
import { measureTextElement } from "../measure-element";

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";
const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const time = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const [WIDTH, HEIGHT] = [960, 540];
type Ink = { left: number; right: number; top: number; bottom: number };

/** A caption in white whose words marked with * are emphasized, in blue; each word lasts a second. */
const caption = (marked: string, params: TextElement["params"] = {}): TextElement => {
	const words = marked.split(/\s+/).map((word, i) => ({ text: word.replace("*", ""), start: i, end: i + 1, ...(word.startsWith("*") && { highlight: true }) }));
	const content = marked.replaceAll("*", "");
	return {
		id: "c", name: "C", type: "text", startTime: time(0), duration: time(words.length), trimStart: time(0), trimEnd: time(0),
		caption: makeCaption(content, words.length, words),
		params: { content, fontFamily: FONT, fontSize: 10, color: "#ffffff", textAlign: "center", lineHeight: 1.2, "caption.highlightColor": "#0000ff", ...params },
	};
};

function draw(element: TextElement, seconds = 0.5) {
	const ctx = createCanvas(WIDTH, HEIGHT).getContext("2d") as unknown as CanvasRenderingContext2D;
	const layout = measureTextElement({ element, canvasHeight: HEIGHT, localTime: time(seconds), ctx });
	ctx.translate(WIDTH / 2, HEIGHT / 2);
	drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: "#ff0000" });
	const data = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
	/** Where the pixels of a color are, in the text's own space. */
	const ink = (is: (r: number, g: number, b: number) => boolean, within: Partial<Ink> = {}): Ink => {
		const found = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
		for (let i = 0; i < data.length; i += 4) {
			if (data[i + 3] < 128 || !is(data[i], data[i + 1], data[i + 2])) continue;
			const [x, y] = [((i / 4) % WIDTH) - WIDTH / 2, Math.floor(i / 4 / WIDTH) - HEIGHT / 2];
			if (x < (within.left ?? -Infinity) || x > (within.right ?? Infinity) || y < (within.top ?? -Infinity) || y > (within.bottom ?? Infinity)) continue;
			Object.assign(found, { left: Math.min(found.left, x), right: Math.max(found.right, x + 1), top: Math.min(found.top, y), bottom: Math.max(found.bottom, y + 1) });
		}
		return found;
	};
	return {
		layout,
		white: (within?: Partial<Ink>) => ink((r, g, b) => r > 200 && g > 200 && b > 200, within),
		blue: () => ink((r, g, b) => b > 200 && r < 60 && g < 60),
		red: (within?: Partial<Ink>) => ink((r, g, b) => r > 200 && g < 60 && b < 60, within),
	};
}
const wide = ({ left, right }: Ink) => right - left;
const tall = ({ top, bottom }: Ink) => bottom - top;
/** Nothing is nearer than `by` pixels from being the same rectangle. */
const same = (a: Ink, b: Ink, by = 1.5) => {
	for (const side of ["left", "right", "top", "bottom"] as const) expect(Math.abs(a[side] - b[side])).toBeLessThanOrEqual(by);
};

test("an emphasized word is drawn bigger, and the words beside it make room", () => {
	const plain = draw(caption("SO *BIG NOW"));
	const big = draw(caption("SO *BIG NOW", { "caption.highlightScale": 2 }));
	expect(wide(big.blue()) / wide(plain.blue())).toBeCloseTo(2, 1);
	expect(Math.abs(tall(big.blue()) - tall(plain.blue()) * 2)).toBeLessThanOrEqual(4);
	// The others keep their size and their distance: the line is wider by what the word grew.
	const before = big.white({ right: big.blue().left });
	const after = big.white({ left: big.blue().right });
	expect(Math.abs(wide(before) - wide(plain.white({ right: plain.blue().left })))).toBeLessThanOrEqual(1);
	for (const gap of [big.blue().left - before.right, after.left - big.blue().right]) expect(gap).toBeGreaterThan(big.layout.scaledFontSize * 0.2);
	const word = plain.layout.wordRuns![1].width;
	expect(big.layout.block.maxWidth).toBeCloseTo(plain.layout.block.maxWidth + word, 5);
	// Everything stays inside the text's bounds, in the middle of its place.
	const { left, top, width, height } = big.layout.visualRect;
	const all = { left: before.left, right: after.right, top: big.blue().top, bottom: big.blue().bottom };
	expect(all.left).toBeGreaterThanOrEqual(left);
	expect(all.right).toBeLessThanOrEqual(left + width);
	expect(all.top).toBeGreaterThanOrEqual(top);
	expect(all.bottom).toBeLessThanOrEqual(top + height);
	expect(Math.abs(all.left + all.right)).toBeLessThanOrEqual(8);
});

test("a bigger word wraps by the width it takes, and its line is as much taller", () => {
	const text = "ONE TWO *THREE FOUR";
	const maxWidth = draw(caption(text)).layout.block.maxWidth + 2;
	const plain = draw(caption(text, { "caption.maxWidth": maxWidth, "caption.noOrphan": false }));
	expect(plain.layout.lines).toEqual(["ONE TWO THREE FOUR"]);
	expect(plain.layout.lineBoxes).toBeUndefined();
	const { layout } = draw(caption(text, { "caption.maxWidth": maxWidth, "caption.noOrphan": false, "caption.highlightScale": 1.5 }));
	expect(layout.lines).toEqual(["ONE TWO THREE", "FOUR"]);
	const line = layout.lineHeightPx;
	expect(layout.block.height).toBeCloseTo(line * 2.5, 5);
	expect(layout.lineBoxes).toEqual([{ y: expect.closeTo(-line / 2, 5), height: line * 1.5 }, { y: expect.closeTo(line * 0.75, 5), height: line }]);
	expect(layout.wordRuns!.map(({ row, y }) => [row, y])).toEqual([[0, layout.lineBoxes![0].y], [0, layout.lineBoxes![0].y], [0, layout.lineBoxes![0].y], [1, layout.lineBoxes![1].y]]);
	// No words emphasized: a size for them changes nothing.
	const without = draw(caption("ONE TWO", { "caption.highlightScale": 2 })).layout;
	expect([without.lineBoxes, without.block]).toEqual([undefined, draw(caption("ONE TWO")).layout.block]);
});

test("the active word's growth comes on top of the emphasized word's size", () => {
	const grows = { "caption.highlightScale": 1.5, "caption.activeEnabled": true, "caption.activeScale": 1.2, "caption.activeColor": "#0000ff" };
	const spoken = draw(caption("SO *BIG NOW", grows), 1.5);
	const waiting = draw(caption("SO *BIG NOW", { ...grows, "caption.activeColor": "#00ff00" }), 0.5);
	expect(wide(spoken.blue()) / wide(waiting.blue())).toBeCloseTo(1.2, 1);
	const { top, height } = waiting.layout.visualRect;
	expect(spoken.blue().top).toBeGreaterThanOrEqual(top);
	expect(spoken.blue().bottom).toBeLessThanOrEqual(top + height);
	expect(spoken.layout.visualRect).toEqual(waiting.layout.visualRect);
});

test("boxes fit the bigger word: around the text, its line or the word itself", () => {
	const boxed = (shape: string, extra: TextElement["params"] = {}) => draw(caption("SO *BIG\nNOW", {
		"caption.highlightScale": 2, "background.enabled": true, "background.shape": shape, "background.color": "#ff0000",
		"background.cornerRadius": 0, "background.paddingX": 2, "background.paddingY": 0, ...extra,
	}));
	const line = boxed("block").layout.lineHeightPx;
	expect(Math.abs(tall(boxed("block").red()) - line * 3)).toBeLessThanOrEqual(2);
	const lines = boxed("line");
	const [first, second] = lines.layout.lineBoxes!;
	const firstBox = lines.red({ bottom: first.y + first.height / 2 - 2 });
	// The first line's box: twice as tall as the second's, and past the word's own right edge.
	expect(Math.abs(firstBox.top - (first.y - first.height / 2))).toBeLessThanOrEqual(1.5);
	expect(firstBox.right).toBeGreaterThan(lines.blue().right);
	const secondBox = lines.red({ top: second.y - second.height / 2 + 2 });
	expect(Math.abs(secondBox.bottom - (second.y + second.height / 2))).toBeLessThanOrEqual(1.5);
	expect(wide(secondBox)).toBeLessThan(wide(firstBox) / 2);
	const word = boxed("word");
	const bigBox = word.red({ left: word.blue().left - 4, bottom: first.y });
	expect(bigBox.right).toBeGreaterThan(word.blue().right);
	expect(Math.abs(bigBox.top - (first.y - line))).toBeLessThanOrEqual(1.5);
});

test("letter by letter, word by word and typed, the bigger word ends where it stands", () => {
	const size = { "caption.highlightScale": 1.8 };
	const still = draw(caption("*BIG NOW", size));
	// The typewriter with the first word typed and not the second.
	const typed = draw(caption("*BIG NOW", { ...size, typewriter: 0.5 }));
	same(typed.blue(), still.blue());
	expect(typed.white().left).toBe(Infinity);
	// Before the first letter the cursor stands where the bigger word starts.
	const start = draw(caption("*BIG NOW", { ...size, typewriter: 0, typewriterCaret: true }));
	expect(Math.abs(start.white().left - still.blue().left)).toBeLessThanOrEqual(start.layout.scaledFontSize * 0.2);
	for (const type of ["letters", "words"] as const) {
		const entering = applyAnimationPresets(caption("*BIG NOW", size), { in: { type, duration: 1 } });
		// At 0.95 of the way the first word is in place, the last still comes.
		const near = draw(entering, 0.95);
		expect(near.layout.letters).toBeDefined();
		same(near.blue(), still.blue());
	}
});

test("a line through and under the words follows the taller line", () => {
	const under = draw(caption("*BIG GO\nNOW", { "caption.highlightScale": 2, textDecoration: "underline" }));
	const [first, second] = under.layout.lineBoxes!;
	const gap = { left: under.blue().right + 1, right: under.blue().right + 3 };
	const firstLine = under.white({ ...gap, bottom: first.y + first.height / 2 });
	// Below the bigger word, inside its line; the second line has its own.
	expect(firstLine.top).toBeGreaterThanOrEqual(under.blue().bottom);
	expect(firstLine.bottom).toBeLessThanOrEqual(first.y + first.height / 2);
	const secondLine = under.white({ top: second.y - second.height / 2 });
	expect(secondLine.bottom).toBeGreaterThan(second.y + under.layout.scaledFontSize * 0.2);
	expect(secondLine.bottom).toBeLessThanOrEqual(second.y + second.height / 2 + under.layout.scaledFontSize * 0.1);
});

test("an agent's highlight shorthand sets the size, kept to 1 to 3 times", () => {
	const set = (emphasisScale?: number) => updateAgentCaption(caption("SO BIG"), { text: "SO BIG", highlight: { color: "#ffff00", ...(emphasisScale && { emphasisScale }) } }).params["caption.highlightScale"] ?? "none";
	expect([set(), set(1.4), set(9)]).toEqual(["none", 1.4, 3]);
});
