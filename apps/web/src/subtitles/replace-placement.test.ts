import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";
import type { TextElement } from "@/timeline";
import { buildSubtitleTextElement } from "./build-subtitle-text-element";
import { replacedSubtitlePlacements } from "./replace-placement";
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
const TEXTS = [
	"We go again",
	"This one is long enough that it wraps onto a second line of the subtitle, and maybe a third one too",
	"Short",
	"Another plain cue",
	"One more",
	"And the last one here",
	"Extra cue",
];

function importTrack(style: SubtitleStyleOverrides = {}): TextElement[] {
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	return TEXTS.map((text, index) => ({
		...buildSubtitleTextElement({ index, caption: { text, startTime: index * 2, duration: 2, style: { fontFamily: FONT, ...style } }, canvasSize: CANVAS, ctx }),
		id: `cue-${index}`,
	}));
}
const halfLine = (element: TextElement) =>
	(Number(element.params.lineHeight) * Number(element.params.fontSize) * CANVAS.height) / FONT_SIZE_SCALE_REFERENCE / 2;
const moved = (element: TextElement, dx: number, dy: number): TextElement => ({
	...element,
	params: {
		...element.params,
		"transform.positionX": Number(element.params["transform.positionX"]) + dx,
		"transform.positionY": Number(element.params["transform.positionY"]) + dy,
	},
});
const replace = (elements: TextElement[]) =>
	replacedSubtitlePlacements({ elements, canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() });

test("subtitles placed for a line more or fewer go back to the shared bottom edge; ones moved by hand stay", () => {
	const track = importTrack();
	// The long cue wraps: placed right, it is not moved although its top differs.
	const lines = (element: TextElement) => measureTextElement({ element, canvasHeight: CANVAS.height, localTime: 0, ctx: getTextMeasurementContext() }).lines.length;
	expect(lines(track[1])).toBeGreaterThan(1);
	expect(lines(track[0])).toBe(1);
	const placed = [
		track[0],
		track[1],
		track[2],
		// Placed for one line fewer than it shows: runs half a line past the margin.
		moved(track[3], 0, halfLine(track[3])),
		// Placed for one line more: half a line too high.
		moved(track[4], 0, -halfLine(track[4])),
		// Moved by hand: up, and to the side.
		moved(track[5], 0, -300),
		moved(track[6], 120, halfLine(track[6])),
	];
	expect(replace(placed)).toEqual({
		moves: [
			{ elementId: "cue-3", positionY: Number(track[3].params["transform.positionY"]) },
			{ elementId: "cue-4", positionY: Number(track[4].params["transform.positionY"]) },
		],
		kept: 2,
	});
});

test("top-aligned subtitles go back to the shared top edge", () => {
	const track = importTrack({ placement: { verticalAlign: "top" } });
	const placed = track.map((element, index) => (index === 2 ? moved(element, 0, -2 * halfLine(element)) : element));
	const { moves, kept } = replace(placed);
	expect(moves).toHaveLength(1);
	expect(moves[0].elementId).toBe("cue-2");
	expect(moves[0].positionY).toBeCloseTo(Number(track[2].params["transform.positionY"]), 6);
	expect(kept).toBe(0);
});

test("subtitles already in place, or with keyframed placement, are left as they are", () => {
	const track = importTrack();
	expect(replace(track)).toEqual({ moves: [], kept: 0 });
	const keyframed: TextElement = {
		...moved(track[0], 0, halfLine(track[0])),
		animations: { "transform.positionY": { keys: [{ id: "k", time: 0, value: 0, interpolation: "linear" }] } } as never,
	};
	expect(replace([keyframed, ...track.slice(1)])).toEqual({ moves: [], kept: 1 });
});
