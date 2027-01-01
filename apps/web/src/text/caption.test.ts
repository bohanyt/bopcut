import { describe, expect, test } from "bun:test";
import {
	activeWordIndex,
	distributeWordTimings,
	editCaptionText,
	makeCaption,
	wrapCaptionWords,
} from "./caption";
import {
	resolveTextStyle,
	strokeWidthInPixels,
	textStyleParams,
} from "./style";
import {
	applyTextPreset,
	createTextPreset,
	replaceTextPreset,
	validateTextPreset,
} from "./presets";
import { STARTER_PRESETS } from "./starter-presets";
import { buildTextElement } from "@/timeline/element-utils";
import { parseSubtitleFile } from "@/subtitles/parse";
import { upsertPathKeyframe } from "@/animation";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { TextElement } from "@/timeline";

const t = (seconds: number) =>
	Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const element = (): TextElement => ({
	...buildTextElement({
		raw: { params: { content: "One two three", fontSize: 10 } },
		startTime: t(0),
	}),
	id: "caption",
	duration: t(3),
});

describe("subtitle import", () => {
	test("reads adjacent SubRip cues and keeps short fields in milliseconds", () => {
		const result = parseSubtitleFile({
			fileName: "captions.srt",
			input: "7\r\n00:00:00,09 --> 00:00:01,000\r\nLaunch\r\n8\r\n00:00:02.7 --> 00:00:03.125\r\nLand\r\n9",
		});
		expect(result.skippedCueCount).toBe(0);
		expect(result.captions.map(({ text, startTime }) => ({ text, startTime }))).toEqual([
			{ text: "Launch", startTime: 0.009 },
			{ text: "Land\n9", startTime: 2.007 },
		]);
	});

	test("reads standard ASS dialogue without a format line and uses centiseconds", () => {
		const result = parseSubtitleFile({
			fileName: "captions.ass",
			input: "[Events]\nDialogue: 0,0:00:02.7,0:00:04.20,Default,,0,0,0,,Hello, world\nDialogue: incomplete",
		});
		expect(result.skippedCueCount).toBe(1);
		expect(result.captions[0]?.text).toBe("Hello, world");
		expect(result.captions[0]?.startTime).toBe(2.07);
		expect(result.captions[0]?.duration).toBeCloseTo(2.13);
	});
});

describe("caption word timing", () => {
	test("omitted timings divide duration evenly and use half-open active intervals", () => {
		const caption = distributeWordTimings("One two three", 3);
		expect(caption.approximate).toBe(true);
		expect(caption.words.map(({ start, end }) => [start, end])).toEqual([
			[0, 1],
			[1, 2],
			[2, 3],
		]);
		expect(
			[-1, 0, 0.999, 1, 2.5, 3].map((time) =>
				activeWordIndex(caption.words, time),
			),
		).toEqual([-1, 0, 0, 1, 2, -1]);
		expect(distributeWordTimings("  \n", 3).words).toEqual([]);
	});
	test("validates matching words, gaps, and invalid timing input", () => {
		const words = [
			{ text: "One", start: 0.2, end: 0.8 },
			{ text: "two", start: 1, end: 2 },
		];
		expect(makeCaption("One two", 3, words).approximate).toBe(false);
		expect(activeWordIndex(words, 0.9)).toBe(-1);
		for (const invalid of [
			[{ text: "Other", start: 0, end: 1 }],
			[{ text: "One", start: 0, end: 4 }],
			[{ text: "One", start: NaN, end: 1 }],
		])
			expect(() => makeCaption("One", 3, invalid)).toThrow();
	});
	test("small misfits of real speech times are put right, and what is refused is named (L027)", () => {
		// The last word ends 0.3 ms after its caption: both were rounded.
		expect(makeCaption("jalan yuk", 0.8667, [{ text: "jalan", start: 0, end: 0.17 }, { text: "yuk", start: 0.17, end: 0.867 }]).words)
			.toEqual([{ text: "jalan", start: 0, end: 0.17 }, { text: "yuk", start: 0.17, end: 0.8667 }]);
		// A word that runs into the next one.
		expect(makeCaption("so I left", 0.6, [
			{ text: "so", start: 0, end: 0.233 }, { text: "I", start: 0.233, end: 0.596 }, { text: "left", start: 0.57, end: 0.596, highlight: true },
		]).words).toEqual([
			{ text: "so", start: 0, end: 0.233 }, { text: "I", start: 0.233, end: 0.57 }, { text: "left", start: 0.57, end: 0.596, highlight: true },
		]);
		const refused = (words: { text: string; start: number; end: number }[]) => () => makeCaption("One two", 3, words);
		const one = { text: "One", start: 0, end: 1 };
		expect(refused([one])).toThrow("the text has 2 words and words has 1 entries");
		expect(refused([one, { text: "tow", start: 1, end: 2 }])).toThrow('word 2 ("tow") does not match the text, which has "two" there');
		// Seconds of the timeline instead of the caption's own.
		expect(refused([one, { text: "two", start: 12.5, end: 13 }])).toThrow('word 2 ("two") plays from 12.5 s to 13 s, past the end of the caption at 3 s');
		expect(refused([one, { text: "two", start: 1, end: 1 }])).toThrow('word 2 ("two") ends at 1 s, not after its start at 1 s');
		expect(refused([{ ...one, start: 0.5 }, { text: "two", start: 0.2, end: 2 }])).toThrow('word 1 ("One") starts at 0.5 s, and the word after it no later (0.2 s)');
	});
	test("edits preserve matching timings and emphasis, estimate only changed spans", () => {
		const source = makeCaption("One two three", 3, [
			{ text: "One", start: 0, end: 1 },
			{ text: "two", start: 1, end: 2, highlight: true },
			{ text: "three", start: 2, end: 3 },
		]);
		const punctuation = editCaptionText(source, "One, two three!", 3);
		expect(punctuation.approximate).toBe(false);
		expect(punctuation.words[1]).toEqual(source.words[1]);
		const changed = editCaptionText(source, "One new three", 3);
		expect(changed.words[0]).toEqual(source.words[0]);
		expect(changed.words[1]).toEqual({
			text: "new",
			start: 1,
			end: 2,
			approximate: true,
		});
		expect(changed.words[2]).toEqual(source.words[2]);
		expect(
			editCaptionText(source, "One extra two three", 3).words.map(
				({ end }) => end,
			),
		).toEqual([0.75, 1.5, 2.25, 3]);
		expect(
			editCaptionText(source, "Different phrase", 3).words.map(
				({ start, end }) => [start, end],
			),
		).toEqual([
			[0, 1.5],
			[1.5, 3],
		]);
	});
	test("reordering caption words keeps the emphasis on a retained word", () => {
		const source = makeCaption("one two three", 3, [
			{ text: "one", start: 0.1, end: 0.4 },
			{ text: "two", start: 0.65, end: 1.15, highlight: true },
			{ text: "three", start: 1.9, end: 3 },
		]);
		const edited = editCaptionText(source, "three two one", 3);
		expect(edited.approximate).toBe(true);
		expect(edited.words.map(({ start, end }) => [start, end])).toEqual([[0, 1], [1, 2], [2, 3]]);
		expect(edited.words.filter(word => word.highlight).map(word => word.text)).toEqual(["two"]);
	});
	test("reordering pairs repeated words in their original occurrence order", () => {
		const source = makeCaption("go go now then", 4, [
			{ text: "go", start: 0, end: 1, highlight: true },
			{ text: "go", start: 1, end: 2, highlight: false },
			{ text: "now", start: 2, end: 3 },
			{ text: "then", start: 3, end: 4 },
		]);
		const edited = editCaptionText(source, "now then go go", 4);
		expect(edited.words.map(word => word.highlight)).toEqual([undefined, undefined, true, false]);
	});
	test("repeated words match in order", () => {
		const source = makeCaption("go go now", 3, [
			{ text: "go", start: 0, end: 1 },
			{ text: "go", start: 1, end: 2 },
			{ text: "now", start: 2, end: 3 },
		]);
		expect(
			editCaptionText(source, "go now", 3).words.map(({ start }) => start),
		).toEqual([0, 2]);
	});
});

test("wrapping respects max width, explicit lines, and the last-line orphan option", () => {
	const measure = (text: string) => text.length;
	expect(wrapCaptionWords("one two six end", 11, false, measure)).toEqual([
		[0, 1, 2],
		[3],
	]);
	expect(wrapCaptionWords("one two six end", 11, true, measure)).toEqual([
		[0, 1],
		[2, 3],
	]);
	expect(wrapCaptionWords("one two six elephant", 11, true, measure)).toEqual([
		[0, 1, 2],
		[3],
	]);
	expect(wrapCaptionWords("one two\nsix end", 100, true, measure)).toEqual([
		[0, 1],
		[2, 3],
	]);
	expect(wrapCaptionWords("one two", 0, true, measure)).toEqual([[0, 1]]);
});

test("stroke radii resolve em and px aliases; numeric style parameters are keyframable", () => {
	expect(strokeWidthInPixels(0.1, 0, 80)).toBe(8);
	expect(strokeWidthInPixels(0.1, 4, 80)).toBe(4);
	expect(strokeWidthInPixels(0.1, 0, 80, true)).toBe(0);
	let el = element();
	for (const param of textStyleParams.filter(
		(param) => param.type === "number",
	))
		expect(
			resolveAnimationTarget({ element: el, path: param.key }),
		).not.toBeNull();
	el.params = {
		...el.params,
		"stroke.inner.width": 0.1,
		"stroke.outer.width": 0.2,
		"shadow.opacity": 0.8,
		"shadow.offsetX": 10,
		"shadow.blur": 4,
	};
	const target = resolveAnimationTarget({
		element: el,
		path: "stroke.inner.width",
	})!;
	el.animations = upsertPathKeyframe({
		animations: undefined,
		propertyPath: "stroke.inner.width",
		time: t(0),
		value: 0.1,
		interpolation: "linear",
		channelLayout: target.channelLayout,
		coerceValue: target.coerceValue,
	});
	el.animations = upsertPathKeyframe({
		animations: el.animations,
		propertyPath: "stroke.inner.width",
		time: t(2),
		value: 0.3,
		interpolation: "linear",
		channelLayout: target.channelLayout,
		coerceValue: target.coerceValue,
	});
	const resolved = resolveTextStyle(el, 100, t(1));
	expect(resolved.strokes.map(({ width }) => width)).toEqual([20, 20]);
	expect(resolved.shadow).toMatchObject({ opacity: 0.8, offsetX: 10, blur: 4 });
});

test("a chosen style takes the place of the one before, and leaves size, place and lines alone", () => {
	const style = (name: string) => STARTER_PRESETS.find((preset) => preset.name === name)!;
	const el = element();
	Object.assign(el.params, { fontSize: 7, textAlign: "left", "caption.maxWidth": 640, "transform.positionX": 200 });
	const boxed = replaceTextPreset(el, style("Box"));
	expect(boxed.params["background.enabled"]).toBe(true);
	const keyword = replaceTextPreset(boxed, style("Keyword"));
	expect(keyword.params["background.enabled"]).toBe(false);
	expect(keyword.params).toMatchObject({ fontSize: 7, textAlign: "left", "caption.maxWidth": 640, "transform.positionX": 200, ...style("Keyword").style });
	// The same look as on a text that never had the box.
	expect(createTextPreset("a", keyword).style).toEqual(createTextPreset("a", replaceTextPreset(el, style("Keyword"))).style);
});

test("presets save only style and apply without changing content, timings, or placement", () => {
	const el = element();
	el.caption = distributeWordTimings("One two three", 3);
	el.params["transform.positionX"] = 200;
	el.params["stroke.inner.width"] = 0.12;
	const preset = createTextPreset("Readable", el);
	expect(preset.style.content).toBeUndefined();
	expect(preset.style["transform.positionX"]).toBeUndefined();
	const target: TextElement = {
		...el,
		params: { ...el.params, color: "#ff0000", content: "Keep me" },
	};
	const applied = applyTextPreset(target, JSON.parse(JSON.stringify(preset)));
	expect(applied.params.content).toBe("Keep me");
	expect(applied.params["transform.positionX"]).toBe(200);
	expect(applied.caption).toBe(target.caption);
	expect(applied.params["stroke.inner.width"]).toBe(0.12);
	expect(() => validateTextPreset({ name: "../escape", style: {} })).toThrow();
	expect(() =>
		validateTextPreset({ name: "Invalid", style: { content: "bad" } }),
	).toThrow();
});
