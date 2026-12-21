import { expect, test } from "bun:test";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";
import { buildSubtitleTextElement, subtitleWrapWidth } from "./build-subtitle-text-element";
import type { SubtitleStyleOverrides } from "./types";

const SUBTITLE_FONT_SIZE = 5;

function resolvedFontSize(style: SubtitleStyleOverrides | undefined): number {
	return buildSubtitleTextElement({
		index: 0,
		caption: { text: "Caption", startTime: 0, duration: 1, style },
		canvasSize: { width: 640, height: 360 },
		ctx: null,
	}).params.fontSize as number;
}

test("invalid subtitle font sizes fall back to SUBTITLE_FONT_SIZE", () => {
	for (const style of [
		{ fontSizeRatioOfPlayHeight: 0 },
		{ fontSizeRatioOfPlayHeight: -0.1 },
		{ fontSizeRatioOfPlayHeight: Number.NaN },
		{ fontSize: 0 },
	] satisfies SubtitleStyleOverrides[]) {
		expect(resolvedFontSize(style)).toBe(SUBTITLE_FONT_SIZE);
	}
});

test("valid subtitle font sizes are unchanged", () => {
	expect(
		resolvedFontSize({ fontSizeRatioOfPlayHeight: 0.05 }),
	).toBe(0.05 * FONT_SIZE_SCALE_REFERENCE);
	expect(resolvedFontSize({ fontSize: 40 })).toBe(40);
});
const caption = (duration: number) =>
	buildSubtitleTextElement({
		index: 0,
		caption: {
			text: "oke kita mulai",
			startTime: 0.5,
			duration,
			words: [
				{ text: "oke", start: 0, end: 0.28 },
				{ text: "kita", start: 0.28, end: 0.64 },
				{ text: "mulai", start: 0.64, end: 1.5 },
			],
		},
		canvasSize: { width: 640, height: 360 },
		ctx: null,
	}).caption;

test("a cue's word times from the file are used (#1133)", () => {
	expect(caption(1.5)).toEqual({
		approximate: false,
		words: [
			{ text: "oke", start: 0, end: 0.28 },
			{ text: "kita", start: 0.28, end: 0.64 },
			{ text: "mulai", start: 0.64, end: 1.5 },
		],
	});
});

test("a cue shortened past its last word falls back to even word times", () => {
	const words = caption(1)?.words ?? [];
	expect(caption(1)?.approximate).toBe(true);
	expect(words.map(({ start, end }) => [+start.toFixed(6), +end.toFixed(6)])).toEqual([[0, 0.333333], [0.333333, 0.666667], [0.666667, 1]]);
});

test("a preset's wrap width stays within the frame; without one the cue keeps its own, or the frame's", () => {
	const WIDE = { width: 1920, height: 1080 };
	// The frame for subtitles is 80% of the canvas: 1536 on a 1920-wide one; 75% of a tall one.
	expect(subtitleWrapWidth({ presetWidth: 900, canvas: WIDE, ownWidth: 1200 })).toBe(900);
	expect(subtitleWrapWidth({ presetWidth: 3000, canvas: WIDE })).toBe(1536);
	expect(subtitleWrapWidth({ presetWidth: 0, canvas: WIDE, ownWidth: 1000 })).toBe(1000);
	expect(subtitleWrapWidth({ presetWidth: 0, canvas: WIDE, ownWidth: 5000 })).toBe(1536);
	expect(subtitleWrapWidth({ presetWidth: 0, canvas: WIDE })).toBe(1536);
	expect(subtitleWrapWidth({ presetWidth: Number.NaN, canvas: WIDE, ownWidth: 0 })).toBe(1536);
	expect(subtitleWrapWidth({ presetWidth: 3000, canvas: { width: 1080, height: 1920 } })).toBe(810);
});
