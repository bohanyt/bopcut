import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { SceneTracks, TextElement, TimelineElement } from "@/timeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { upsertPathKeyframe } from "@/animation";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import { buildSubtitleTextElement } from "./build-subtitle-text-element";
import { canRechunkCaption, rechunkCaptions, rechunkTrack } from "./rechunk";
import { subtitleEdges } from "./replace-placement";
import type { SubtitleStyleOverrides } from "./types";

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
function caption(id: string, text: string, start: number, { lead = 0, tail = 0, extra = {}, style = {} }: { lead?: number; tail?: number; extra?: Partial<TextElement>; style?: SubtitleStyleOverrides } = {}): TextElement {
	const tokens = text.split(" ");
	const words = tokens.map((word, index) => ({ text: word, start: lead + index * 0.4, end: lead + (index + 1) * 0.4 }));
	const duration = lead + tokens.length * 0.4 + tail;
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	const built = buildSubtitleTextElement({ index: 0, caption: { text, startTime: start, duration, words, style: { fontFamily: FONT, ...style } }, canvasSize: CANVAS, ctx });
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
		// The first new caption a caption gives its look to keeps its id (and agent id); the others are new.
		expect(added.map(({ id }) => ["a", "b", "c"].includes(id) ? id : "new")).toEqual(["a", "new", "b", "c", "new"]);
		expect(added.map(({ agentId }) => agentId)).toEqual(["agent-a", undefined, "agent-b", undefined, undefined]);
		expect(new Set(added.map(({ id }) => id)).size).toBe(5);
		// Back to three words: the same captions as before.
		expect(summary(rechunk(added, 3).added)).toEqual([["one two three", 0, 1.2], ["four five six", 1.2, 1.2], ["seven eight nine", 2.4, 1.2]]);
	});

	test("another count and back gives the captions of before: the time a short last one got does not stay, a tail does", () => {
		const there = (captions: TextElement[], ...counts: number[]) => summary(counts.reduce((now, count) => rechunk(now, count).added, captions));
		// Also with a lead-in, and once more.
		const first = caption("a", "one two three", 1, { lead: 0.3 });
		for (const counts of [[3], [2, 3], [1, 3], [2, 3, 2, 3]]) expect(there([first], ...counts)).toEqual([["one two three", 1, 1.5]]);
		// One made longer than that keeps its end.
		for (const tail of [0.5, 1]) expect(there([caption("a", "one two three", 0, { tail })], 2, 3)).toEqual([["one two three", 0, Math.round((1.2 + tail) * 10) / 10]]);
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
		// A trim that cuts words keeps the parts it shows.
		const cut = { ...caption("u", "seven eight nine", 20), trimStart: 0.2 * TICKS_PER_SECOND, duration: 0.4 * TICKS_PER_SECOND, startTime: 20.2 * TICKS_PER_SECOND } as TextElement;
		const shown = rechunk([cut], 3).added;
		expect(shown[0].params.content).toBe("seven eight");
		expect(shown[0].caption!.words).toEqual([{ text: "seven", start: 0, end: 0.2 }, { text: "eight", start: 0.2, end: 0.4 }]);
		// Trimmed to show none of its words: it stays, counted.
		const hidden = { ...caption("h", "ten eleven", 30), trimStart: 0.85 * TICKS_PER_SECOND, duration: 0.1 * TICKS_PER_SECOND } as TextElement;
		expect(rechunk([hidden], 3)).toEqual({ removed: [], added: [], kept: 1, guessed: 0 });
	});

	test("old data with two words in one stored word is split into tokens (#1453)", () => {
		const old = caption("o", "hello again", 0);
		old.params = { ...old.params, content: "hello world again" };
		old.caption = { approximate: false, words: [{ text: "hello world", start: 0, end: 0.4 }, { text: "again", start: 0.4, end: 0.8 }] };
		const { added } = rechunk([old], 2);
		expect(summary(added)).toEqual([["hello world", 0, 0.4], ["again", 0.4, 0.8]]);
		expect(added[0].caption!.words).toEqual([{ text: "hello", start: 0, end: 0.2 }, { text: "world", start: 0.2, end: 0.4 }]);
	});

	test("a whole line with guessed word times is made into short captions that say so", () => {
		const line = caption("line", "one two three. four five", 2, { extra: { agentId: "line", captionOf: "voice" } });
		line.caption = { ...line.caption!, approximate: true };
		expect(canRechunkCaption(line)).toBe(true);
		const { added, guessed, kept } = rechunk([line, caption("real", "six seven", 4, { extra: { captionOf: "voice" } })], 2);
		expect(summary(added)).toEqual([["one two", 2, 0.8], ["three.", 2.8, 0.4], ["four five", 3.2, 0.8], ["six seven", 4, 0.8]]);
		expect([guessed, kept]).toEqual([3, 0]);
		expect(added.map(({ caption: own }) => own!.approximate)).toEqual([true, true, true, false]);
		expect(added[0].caption!.words[1]).toEqual({ text: "two", start: 0.4, end: 0.8, approximate: true });
	});

	test("keyframes, another clip between or another voice keep captions apart", () => {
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
		const captions = [a, animated, before, after, otherVoice];
		const result = rechunk(captions, 6, [...captions, sticker]);
		expect(result.kept).toBe(1);
		expect(result.removed).toEqual(["a", "b", "c", "v"]);
		// No caption takes words across the animated one, the sticker or a caption of another voice.
		expect(summary(result.added)).toEqual([["one two three", 0, 1.2], ["four five", 4.8, 0.8], ["six seven", 7, 0.8], ["eight nine", 7.8, 0.8]]);
	});

	test("a new caption ends before the next clip that stays, or the next caption of another voice", () => {
		const a = caption("a", "one", 0);
		const sticker = { id: "sticker", type: "sticker", startTime: 0.5 * TICKS_PER_SECOND, duration: TICKS_PER_SECOND } as unknown as TimelineElement;
		// Made with one word, it would last 0.8 s (the shortest caption): the sticker at 0.5 s cuts it.
		expect(summary(rechunk([a], 3, [a, sticker]).added)).toEqual([["one", 0, 0.5]]);
		// A voice clip split at 0.5 s: the captions on either side are made again apart, and do not overlap.
		const left = caption("l", "one", 0, { extra: { captionOf: "v1" } });
		const right = caption("r", "two three", 0.5, { extra: { captionOf: "v2" } });
		expect(summary(rechunk([left, right], 3).added)).toEqual([["one", 0, 0.5], ["two three", 0.5, 0.8]]);
	});

	test("words that no longer fit (clips already overlapping in an old project) take even times instead of failing", () => {
		const x = caption("x", "one two", 0);
		x.caption!.words[0].highlight = true;
		const title = { id: "title", type: "text", startTime: 0.3 * TICKS_PER_SECOND, duration: TICKS_PER_SECOND, params: {} } as unknown as TimelineElement;
		const { added } = rechunk([x], 3, [x, title]);
		expect(summary(added)).toEqual([["one two", 0, 0.3]]);
		expect(added[0].caption).toMatchObject({ approximate: true, words: [{ text: "one", start: 0, end: 0.15, highlight: true }, { text: "two", start: 0.15, end: 0.3 }] });
	});

	test("a kept agent caption marks its new timing and words as the human's; new clips drop agent id, marks and transition links", () => {
		const a = caption("a", "one two three", 0, { extra: { agentId: "agent-a", humanFields: ["params.color"], transitionFrom: "t-1" } as Partial<TextElement> });
		const { added } = rechunkCaptions({ captions: [a], track: [a], wordsPerCue: 2, canvasHeight: CANVAS.height, ctx: getTextMeasurementContext(), human: true });
		expect(added[0]).toMatchObject({ id: "a", agentId: "agent-a", transitionFrom: "t-1" });
		expect([...(added[0].humanFields ?? [])].sort()).toEqual(["caption", "duration", "params.color"]);
		expect(added[1].id).not.toBe("a");
		expect([added[1].agentId, added[1].humanFields, added[1].transitionFrom]).toEqual([undefined, undefined, undefined]);
		// Made by the agent: no marks added.
		expect(rechunk([a], 2).added[0].humanFields).toEqual(["params.color"]);
	});

	test("on a timeline, the new captions are in order on their track, and a transition part of a caption that is gone goes too", () => {
		const part = (id: string, transitionOf: string, at: number) => ({ id, type: "graphic", definitionId: "rectangle", name: id, transitionOf, startTime: at * TICKS_PER_SECOND, duration: 0.2 * TICKS_PER_SECOND, trimStart: 0, trimEnd: 0, params: {} }) as unknown as TimelineElement;
		const title = { ...caption("title", "ten", 9), caption: undefined } as TextElement;
		const tracks = {
			overlay: [{ id: "parts", name: "Parts", type: "graphic", hidden: false, elements: [part("in-a", "a", 0), part("in-b", "b", 0.8)] }, { id: "text", name: "Text", type: "text", hidden: false, elements: [title, caption("a", "one two", 0), caption("b", "three four", 0.8)] }],
			main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [],
		} as unknown as SceneTracks;
		const { tracks: after, removed } = rechunkTrack({ tracks, trackId: "text", captions: tracks.overlay[1].elements.slice(1) as TextElement[], wordsPerCue: 4, canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });
		expect(removed).toEqual(["a", "b"]);
		expect(after.overlay.map(({ elements }) => elements.map(({ id }) => id))).toEqual([["in-a"], ["a", "title"]]);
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
		// At the top of the frame: the top edge stays.
		const high = [0, 1, 2].map((index) => caption(`h${index}`, tokens.slice(index * 2, index * 2 + 2).join(" "), index * 0.8, { style: { placement: { verticalAlign: "top" } } }));
		const was = subtitleEdges({ element: high[0], canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });
		expect(was.bottom).toBeLessThan(0);
		const now = subtitleEdges({ element: rechunk(high, 6).added[0], canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });
		expect(now.bottom).toBeGreaterThan(was.bottom + was.halfLine);
		expect(Math.abs(now.top - was.top)).toBeLessThan(1);
	});
});
