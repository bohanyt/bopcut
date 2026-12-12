import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { TextElement, TimelineElement } from "@/timeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { upsertPathKeyframe } from "@/animation";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import { buildSubtitleTextElement } from "./build-subtitle-text-element";
import { canRechunkCaption, rechunkCaptions } from "./rechunk";
import { subtitleEdges } from "./replace-placement";

// A font that exists on this machine: CI runners have no Arial.
const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const CANVAS = { width: 1920, height: 1080 };
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

/** A caption at `start` seconds whose words take 0.4 s each, back to back after `lead` seconds. */
function caption(id: string, text: string, start: number, { lead = 0, tail = 0, extra = {} }: { lead?: number; tail?: number; extra?: Partial<TextElement> } = {}): TextElement {
	const tokens = text.split(" ");
	const words = tokens.map((word, index) => ({ text: word, start: lead + index * 0.4, end: lead + (index + 1) * 0.4 }));
	const duration = lead + tokens.length * 0.4 + tail;
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	const built = buildSubtitleTextElement({ index: 0, caption: { text, startTime: start, duration, words, style: { fontFamily: FONT } }, canvasSize: CANVAS, ctx });
	return { ...built, id, trimStart: 0, trimEnd: 0, ...extra } as TextElement;
}
const rechunk = (captions: TextElement[], wordsPerCue: number, track: TimelineElement[] = captions) =>
	rechunkCaptions({ captions, track, wordsPerCue, canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });
const summary = (elements: TextElement[]) => elements.map((element) => [element.params.content, s(element.startTime), s(element.duration)]);

describe("words per caption on captions already made (#1453)", () => {
	test("captions are made again with the new count from their word times; each takes the look of its first word's caption", () => {
		const red = caption("b", "four five six", 1.2, { extra: { agentId: "agent-b" } });
		red.params = { ...red.params, color: "#ff0000" };
		red.caption!.words[1].highlight = true;
		const { removed, added, kept } = rechunk([caption("a", "one two three", 0, { extra: { agentId: "agent-a" } }), red, caption("c", "seven eight nine", 2.4)], 2);
		expect(removed).toEqual(["a", "b", "c"]);
		expect(kept).toBe(0);
		expect(summary(added)).toEqual([
			["one two", 0, 0.8], ["three four", 0.8, 0.8], ["five six", 1.6, 0.8], ["seven eight", 2.4, 0.8],
			// One word still shows at least 0.8 s, as a made caption does.
			["nine", 3.2, 0.8],
		]);
		// Word times count from each new caption's start, and a highlighted word stays highlighted.
		expect(added[2].caption!.words).toEqual([{ text: "five", start: 0, end: 0.4, highlight: true }, { text: "six", start: 0.4, end: 0.8 }]);
		expect(added[2].caption!.approximate).toBe(false);
		// "three four" starts in caption a: its look; "five six" in caption b: red.
		expect(added[2].params.color).toBe("#ff0000");
		expect(added[1].params.color).not.toBe("#ff0000");
		// The first new caption from a caption keeps its id (and agent id); the others are new.
		expect(added[0].id).toBe("a");
		expect(added[0].agentId).toBe("agent-a");
		expect(added[3].id).toBe("c");
		expect(new Set(added.map(({ id }) => id)).size).toBe(5);
		expect(added.filter(({ id }) => id === "b")).toEqual([]);
		expect(added.filter(({ agentId }) => agentId === "agent-b")).toEqual([]);
		// Back to three words: the same captions as before (the last keeps the tail it got).
		expect(summary(rechunk(added, 3).added)).toEqual([["one two three", 0, 1.2], ["four five six", 1.2, 1.2], ["seven eight nine", 2.4, 1.6]]);
	});

	test("the run keeps its lead-in and tail, and a trim hides words", () => {
		const first = caption("a", "one two three", 1, { lead: 0.3 });
		const last = caption("b", "four five six", 2.5, { tail: 0.5 });
		expect(summary(rechunk([first, last], 6).added)).toEqual([["one two three four five six", 1, 3.2]]);
		// Trimmed to its middle word: only that word is shown, so only it is kept.
		const trimmed = { ...caption("t", "seven eight nine", 10), trimStart: 0.4 * TICKS_PER_SECOND, duration: 0.4 * TICKS_PER_SECOND, startTime: 10.4 * TICKS_PER_SECOND } as TextElement;
		const { added } = rechunk([trimmed], 3);
		expect(summary(added)).toEqual([["eight", 10.4, 0.8]]);
		expect(added[0].caption!.words).toEqual([{ text: "eight", start: 0, end: 0.4 }]);
	});

	test("guessed word times, keyframes, another clip between or another voice keep captions apart", () => {
		const guessed = caption("g", "alpha beta gamma", 1.2);
		guessed.caption = { ...guessed.caption!, approximate: true };
		expect(canRechunkCaption(guessed)).toBe(false);
		const animated = {
			...caption("k", "delta epsilon", 2.4),
			animations: upsertPathKeyframe({ animations: undefined, propertyPath: "opacity", time: mediaTime({ ticks: 0 }), value: 1, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value }),
		} as TextElement;
		expect(canRechunkCaption(animated)).toBe(false);
		const sticker = { id: "sticker", type: "sticker", startTime: 6 * TICKS_PER_SECOND, duration: TICKS_PER_SECOND } as unknown as TimelineElement;
		const a = caption("a", "one two three", 0);
		const before = caption("b", "four five", 4.8);
		const after = caption("c", "six seven", 7);
		const otherVoice = caption("v", "eight nine", 7.8, { extra: { captionOf: "voice-2" } });
		const captions = [a, guessed, animated, before, after, otherVoice];
		const result = rechunk(captions, 6, [...captions, sticker]);
		expect(result.kept).toBe(2);
		expect(result.removed).toEqual(["a", "b", "c", "v"]);
		// No caption takes words across the guessed one, the sticker or a caption of another voice.
		expect(summary(result.added)).toEqual([["one two three", 0, 1.2], ["four five", 4.8, 0.8], ["six seven", 7, 0.8], ["eight nine", 7.8, 0.8]]);
	});

	test("a new caption ends before the next clip that stays", () => {
		const a = caption("a", "one", 0);
		const sticker = { id: "sticker", type: "sticker", startTime: 0.5 * TICKS_PER_SECOND, duration: TICKS_PER_SECOND } as unknown as TimelineElement;
		// Made with one word, it would last 0.8 s (the shortest caption): the sticker at 0.5 s cuts it.
		expect(summary(rechunk([a], 3, [a, sticker]).added)).toEqual([["one", 0, 0.5]]);
	});

	test("a caption that shows more or fewer lines keeps its caption's bottom edge", () => {
		const long = "supercalifragilistic expialidocious antidisestablishmentarianism floccinaucinihilipilification pneumonoultramicroscopic hippopotomonstrosesquippedaliophobia";
		const tokens = long.split(" ");
		const captions = [0, 1, 2].map((index) => caption(`c${index}`, tokens.slice(index * 2, index * 2 + 2).join(" "), index * 0.8));
		const one = subtitleEdges({ element: captions[0], canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });
		expect(one.bottom).toBeGreaterThan(0);
		const { added } = rechunk(captions, 6);
		expect(added).toHaveLength(1);
		const many = subtitleEdges({ element: added[0], canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });
		// More lines than before, at the same bottom edge.
		expect(many.top).toBeLessThan(one.top - one.halfLine);
		expect(Math.abs(many.bottom - one.bottom)).toBeLessThan(1);
	});
});
