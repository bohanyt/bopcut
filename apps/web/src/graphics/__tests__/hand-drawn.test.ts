import { describe, expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { buildDefaultParamValues } from "@/params/registry";
import type { ParamValues } from "@/params";
import { getGraphicDefinition } from "..";
import {
	handArrowGraphicDefinition,
	handBoxGraphicDefinition,
	handBracketsGraphicDefinition,
	handCircleGraphicDefinition,
	handDrawnGraphicDefinitions,
	handUnderlineGraphicDefinition,
} from "../definitions/hand-drawn";
import type { GraphicDefinition } from "../types";

const SIZE = 128;

/** The alpha channel of `definition` drawn at `seconds` of a clip `duration` long (no time: a still). */
function draw(
	definition: GraphicDefinition,
	seconds: number | null,
	params: ParamValues = {},
	{ duration = 2, width = SIZE, height = SIZE } = {},
): Uint8ClampedArray {
	const canvas = createCanvas(width, height);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	definition.render({
		ctx,
		params: { ...buildDefaultParamValues(definition.params), ...params },
		width,
		height,
		...(seconds === null ? {} : { time: { seconds, duration } }),
	});
	const pixels = ctx.getImageData(0, 0, width, height).data;
	return pixels.filter((_, index) => index % 4 === 3);
}
const inked = (alpha: Uint8ClampedArray) => alpha.reduce((count, value) => count + (value > 20 ? 1 : 0), 0);
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.every((value, index) => value === b[index]);
/** Inked pixels with x from `from` to before `to`. */
const inkedColumns = (alpha: Uint8ClampedArray, from: number, to: number, width = SIZE) =>
	alpha.reduce((count, value, index) => count + (value > 20 && index % width >= from && index % width < to ? 1 : 0), 0);
/** Inked pixels with y from `from` to before `to`. */
const inkedRows = (alpha: Uint8ClampedArray, from: number, to: number, width = SIZE) =>
	alpha.reduce((count, value, index) => count + (value > 20 && Math.floor(index / width) >= from && Math.floor(index / width) < to ? 1 : 0), 0);

describe("hand-drawn annotations (#1704)", () => {
	test("each draws itself on from its clip's start and then stays, the same for the same moment", () => {
		for (const definition of handDrawnGraphicDefinitions) {
			expect(getGraphicDefinition({ definitionId: definition.id })).toBe(definition);
			expect(definition.animated).toBeDefined();
			const whole = draw(definition, null);
			expect(inked(whole)).toBeGreaterThan(0);
			// Nothing at the clip's start, more and more while it draws (0.8 s by default), then the whole drawing.
			expect(inked(draw(definition, 0))).toBe(0);
			const early = inked(draw(definition, 0.2));
			const later = inked(draw(definition, 0.5));
			expect(early).toBeGreaterThan(0);
			expect(later).toBeGreaterThan(early);
			expect(inked(whole)).toBeGreaterThan(later);
			expect(same(draw(definition, 0.8), whole)).toBe(true);
			expect(same(draw(definition, 1.9), whole)).toBe(true);
			// Its picture in the shapes list (the end of a one-second clip) is the whole drawing.
			expect(same(draw(definition, definition.animated?.previewAt ?? 0, {}, { duration: 1 }), whole)).toBe(true);
			// The same moment is drawn the same; another variation draws something else.
			expect(same(draw(definition, 0.5), draw(definition, 0.5))).toBe(true);
			expect(same(draw(definition, null, { seed: 7 }), whole)).toBe(false);
		}
	});

	test("a short clip is drawn by its end; draw time 0 shows it at once; draw progress holds it part way", () => {
		const circle = handCircleGraphicDefinition;
		const whole = draw(circle, null);
		expect(same(draw(circle, 0.5, {}, { duration: 0.5 }), whole)).toBe(true);
		expect(inked(draw(circle, 0.25, {}, { duration: 0.5 }))).toBeLessThan(inked(whole));
		expect(same(draw(circle, 0, { drawTime: 0 }), whole)).toBe(true);
		const half = draw(circle, null, { drawProgress: 0.5 });
		expect(inked(half)).toBeGreaterThan(0);
		expect(inked(half)).toBeLessThan(inked(whole));
		expect(same(draw(circle, 1.5, { drawProgress: 0.5 }), half)).toBe(true);
	});

	test("lines are drawn in order: left to right, the arrow's head last, the box from its top", () => {
		// The underline is drawn from its left end.
		const line = { width: SIZE, height: 24 };
		const underline = draw(handUnderlineGraphicDefinition, 0.25, {}, line);
		expect(inkedColumns(underline, 0, 32)).toBeGreaterThan(0);
		expect(inkedColumns(underline, 80, SIZE)).toBe(0);
		expect(inkedColumns(draw(handUnderlineGraphicDefinition, null, {}, line), 80, SIZE)).toBeGreaterThan(0);
		// While the shaft is drawn the head is not there yet; at the end it is.
		const arrow = handArrowGraphicDefinition;
		const tipColumns = (alpha: Uint8ClampedArray) => inkedColumns(alpha, SIZE - 16, SIZE);
		expect(tipColumns(draw(arrow, 0.3))).toBe(0);
		const straight = { bend: 0, roughness: 0 };
		const whole = draw(arrow, null, straight);
		const shaftOnly = draw(arrow, 0.6, straight);
		expect(tipColumns(shaftOnly)).toBeGreaterThan(0);
		// The head reaches above and below the straight shaft.
		const around = (alpha: Uint8ClampedArray) => inkedRows(alpha, 0, SIZE / 2 - 8) + inkedRows(alpha, SIZE / 2 + 8, SIZE);
		expect(around(shaftOnly)).toBe(0);
		expect(around(whole)).toBeGreaterThan(0);
		// The box starts with its top side.
		const box = draw(handBoxGraphicDefinition, 0.1);
		expect(inkedRows(box, 0, 24)).toBeGreaterThan(0);
		expect(inkedRows(box, 40, SIZE)).toBe(0);
	});

	test("brackets go on the sides asked for, each keeping its own wobble", () => {
		const brackets = handBracketsGraphicDefinition;
		const both = draw(brackets, null);
		expect(inkedColumns(both, 0, SIZE / 2)).toBeGreaterThan(0);
		expect(inkedColumns(both, SIZE / 2, SIZE)).toBeGreaterThan(0);
		const rightOnly = draw(brackets, null, { sides: "right" });
		expect(inkedColumns(draw(brackets, null, { sides: "left" }), SIZE / 2, SIZE)).toBe(0);
		expect(inkedColumns(rightOnly, 0, SIZE / 2)).toBe(0);
		// Turning the left one off leaves the right one as it was.
		const rightHalf = (alpha: Uint8ClampedArray) => alpha.filter((_, index) => index % SIZE >= SIZE / 2);
		expect(same(rightHalf(rightOnly), rightHalf(both))).toBe(true);
	});

	test("the stroke takes the colour; a stroke thicker than its box is centred on it", () => {
		const canvas = createCanvas(SIZE, SIZE);
		const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
		const definition = handBoxGraphicDefinition;
		definition.render({ ctx, params: { ...buildDefaultParamValues(definition.params), color: "#00ff00", roughness: 0 }, width: SIZE, height: SIZE });
		const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;
		const solid = Array.from({ length: SIZE * SIZE }, (_, index) => index).filter((index) => pixels[index * 4 + 3] === 255);
		expect(solid.length).toBeGreaterThan(0);
		for (const index of solid) expect([pixels[index * 4], pixels[index * 4 + 1], pixels[index * 4 + 2]]).toEqual([0, 255, 0]);
		// 40 px thick in a box 24 px high: it spills over both edges alike instead of lying low.
		const line = draw(handUnderlineGraphicDefinition, null, { strokeWidth: 40, roughness: 0 }, { width: SIZE, height: 24 });
		expect(inkedRows(line, 0, 1)).toBeGreaterThan(0);
		expect(inkedRows(line, 23, 24)).toBeGreaterThan(0);
	});

	test("even rough, thick and traced three times, a drawing stays inside its box", () => {
		const sizes = [
			{ width: SIZE, height: SIZE },
			{ width: SIZE, height: 24 },
			{ width: 40, height: SIZE },
		];
		for (const definition of handDrawnGraphicDefinitions) {
			for (const { width, height } of sizes) {
				for (const seed of [1, 2, 3, 4, 5]) {
					const alpha = draw(definition, null, { roughness: 3, strokeWidth: 12, passes: 3, seed, bend: 1 }, { width, height });
					expect(inked(alpha)).toBeGreaterThan(0);
					const edges = alpha.filter((_, index) => {
						const x = index % width;
						const y = Math.floor(index / width);
						return x === 0 || y === 0 || x === width - 1 || y === height - 1;
					});
					expect(Math.max(...edges)).toBeLessThan(40);
				}
			}
		}
	});
});
