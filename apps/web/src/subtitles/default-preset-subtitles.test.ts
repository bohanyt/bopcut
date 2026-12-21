import { afterAll, beforeAll, expect, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { checkBeforeExport } from "@/export/check-before-export";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { getTextVisualRect } from "@/text/layout";
import type { TextElement } from "@/timeline";
import { scene } from "@/timeline/__tests__/compound-fixtures";
import { DEFAULTS } from "@/timeline/defaults";
import { buildTextElement } from "@/timeline/element-utils";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { buildSubtitleTextElement, styleSubtitleTextElement } from "./build-subtitle-text-element";
import { replacedSubtitlePlacements } from "./replace-placement";

// A font that exists on this machine: CI runners have no Arial.
const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const CANVAS = { width: 1080, height: 1920 };
const TEXTS = ["We go again", "This one is long enough that it wraps onto a second line, and maybe a third one too", "Short"];
const preset = (style: Record<string, string | number | boolean>) => ({
	name: "Mine",
	style: { fontFamily: FONT, fontSize: 4, color: "#ffcc00", "background.enabled": true, "background.paddingY": 30, ...style },
});

function importStyled(style: Record<string, string | number | boolean> = {}): TextElement[] {
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	return TEXTS.map((text, index) => ({
		...styleSubtitleTextElement({
			element: buildSubtitleTextElement({ index, caption: { text, startTime: index * 2, duration: 2 }, canvasSize: CANVAS, ctx }),
			preset: preset(style),
			canvasSize: CANVAS,
			ctx,
		}),
		id: `cue-${index}`,
	}));
}

test("a subtitle in the default preset keeps its words and timing and sits 20% above the bottom of a tall frame, centred", () => {
	const track = importStyled();
	for (const [index, element] of track.entries()) {
		expect([element.params.content, element.startTime, element.params.fontSize, element.params.color]).toEqual([TEXTS[index], index * 2 * 120_000, 4, "#ffcc00"]);
		const measured = measureTextElement({ element, canvasHeight: CANVAS.height, localTime: 0, ctx: getTextMeasurementContext() });
		const rect = getTextVisualRect({ textAlign: measured.textAlign, block: measured.block, background: measured.resolvedBackground, fontSizeRatio: measured.fontSizeRatio });
		const y = Number(element.params["transform.positionY"]);
		const x = Number(element.params["transform.positionX"]);
		expect(y + rect.top + rect.height).toBeCloseTo(CANVAS.height / 2 - CANVAS.height * 0.2, 3);
		expect(x + rect.left + rect.width / 2).toBeCloseTo(0, 3);
	}
	// The long one wraps in the preset's font, inside the frame's 75%.
	expect(Number(track[1].params["caption.maxWidth"])).toBe(CANVAS.width * 0.75);
	// The track re-placement (#1134) finds every subtitle already in place.
	expect(replacedSubtitlePlacements({ elements: track, canvasHeight: CANVAS.height, ctx: getTextMeasurementContext() })).toEqual({ moves: [], kept: 0 });
});

test("the preset's line width is kept when narrower than the frame's 75%, and capped when wider", () => {
	expect(importStyled({ "caption.maxWidth": 500 })[0].params["caption.maxWidth"]).toBe(500);
	expect(importStyled({ "caption.maxWidth": 5000 })[0].params["caption.maxWidth"]).toBe(CANVAS.width * 0.75);
});

test("a cue too big for the frame in the preset (a long word, many lines) is set smaller and stays inside it", () => {
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	const long = [
		"Supercalifragilisticexpialidocious",
		"Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas dua belas tiga belas empat belas lima belas enam belas",
	];
	for (const [index, text] of long.entries()) {
		const element = {
			...styleSubtitleTextElement({
				element: buildSubtitleTextElement({ index, caption: { text, startTime: 0, duration: 2 }, canvasSize: CANVAS, ctx }),
				preset: preset({ fontSize: 30 }),
				canvasSize: CANVAS,
				ctx,
			}),
			id: `big-${index}`,
		} as TextElement;
		expect(Number(element.params.fontSize)).toBeLessThan(30);
		const { visualRect } = measureTextElement({ element, canvasHeight: CANVAS.height, localTime: 0, ctx: getTextMeasurementContext() });
		const x = Number(element.params["transform.positionX"]);
		const y = Number(element.params["transform.positionY"]);
		expect(visualRect.width).toBeLessThanOrEqual(CANVAS.width * 0.75 + 1);
		expect(x + visualRect.left).toBeGreaterThanOrEqual(-CANVAS.width / 2);
		expect(x + visualRect.left + visualRect.width).toBeLessThanOrEqual(CANVAS.width / 2);
		expect(y + visualRect.top).toBeGreaterThanOrEqual(-CANVAS.height / 2);
		expect(y + visualRect.top + visualRect.height).toBeLessThanOrEqual(CANVAS.height / 2);
	}
});

test("a default preset with an in and out animation gives every imported subtitle that animation (#1455)", () => {
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	const animated = { ...preset({}), animation: { in: { type: "pop", duration: 0.35 }, out: { type: "fade", duration: 0.3 } } };
	const cues = TEXTS.map((text, index) => styleSubtitleTextElement({
		element: buildSubtitleTextElement({ index, caption: { text, startTime: index * 2, duration: 2 }, canvasSize: CANVAS, ctx }),
		preset: animated,
		canvasSize: CANVAS,
		ctx,
	}));
	for (const cue of cues) {
		expect(cue.params).toMatchObject({ "animation.in": "pop", "animation.inDuration": 0.35, "animation.out": "fade", "animation.outDuration": 0.3 });
	}
	// Without one, the subtitles have none.
	expect(importStyled().some(({ params }) => "animation.in" in params)).toBe(false);
});

test("in a tall frame, subtitles and a new text stay clear of a phone app's buttons as they are made", () => {
	const ctx = getTextMeasurementContext() as CanvasRenderingContext2D;
	const plain = TEXTS.map((text, index) => ({
		...buildSubtitleTextElement({ index, caption: { text, startTime: index * 2, duration: 2, style: { fontFamily: FONT } }, canvasSize: CANVAS, ctx }),
		id: `plain-${index}`,
	}));
	const title = fitNewTextToCanvas({
		element: buildTextElement({ raw: { ...DEFAULTS.text.element, params: { ...DEFAULTS.text.element.params, content: "Your default text", fontFamily: FONT } }, startTime: ZERO_MEDIA_TIME }),
		canvas: CANVAS,
	});
	for (const elements of [plain, importStyled(), [{ ...title, id: "title" }]]) {
		const root = scene("main", {
			overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: elements as TextElement[] }],
			main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
			audio: [],
		});
		expect(checkBeforeExport({ root, scenes: [root], assets: [], missing: new Set(), canvas: CANVAS, measure: ctx }).filter(({ kind }) => kind !== "gap")).toEqual([]);
	}
});
