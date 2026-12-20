import { afterAll, beforeAll, expect, test } from "bun:test";
import { createCanvas, Path2D } from "@napi-rs/canvas";
import type { ParamValues } from "@/params";
import { betweenOutlines, cornersOutline, ellipseOutline, type Outline, rectangleOutline, roundedOutline } from "../definitions/morph";
import { ellipseGraphicDefinition } from "../definitions/ellipse";
import { polygonGraphicDefinition } from "../definitions/polygon";
import { rectangleGraphicDefinition } from "../definitions/rectangle";
import { starGraphicDefinition } from "../definitions/star";
import type { GraphicDefinition } from "../types";

const previous = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
beforeAll(() => { Object.defineProperty(globalThis, "Path2D", { value: Path2D, configurable: true }); });
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "Path2D", previous);
	else Reflect.deleteProperty(globalThis, "Path2D");
});

const SHAPES = [rectangleGraphicDefinition, ellipseGraphicDefinition, polygonGraphicDefinition, starGraphicDefinition];
/** The alpha of a white shape in a box, 200 wide unless told otherwise. */
function draw(definition: GraphicDefinition, params: ParamValues = {}, width = 200, height = 200) {
	const canvas = createCanvas(width, height);
	const ctx = canvas.getContext("2d");
	const defaults = Object.fromEntries(definition.params.map((param) => [param.key, param.default]));
	definition.render({ ctx: ctx as never, params: { ...defaults, ...params }, width, height });
	return ctx.getImageData(0, 0, width, height).data.filter((_, index) => index % 4 === 3);
}
/** How many pixels of one picture are not about the same in the other. */
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((count, value, index) => count + (Math.abs(value - b[index]) > 64 ? 1 : 0), 0);
const area = (picture: Uint8ClampedArray) => picture.reduce((sum, value) => sum + value / 255, 0);

test("without another shape chosen, or none of the way there, each shape is drawn as ever", () => {
	for (const definition of SHAPES) {
		const usual = draw(definition);
		expect(apart(usual, draw(definition, { morphTo: "none", morph: 0.5 }))).toBe(0);
		expect(apart(usual, draw(definition, { morphTo: "triangle", morph: 0 }))).toBe(0);
		expect(apart(usual, draw(definition, { morphTo: "cloud", morph: 1 }))).toBe(0);
	}
});

test("all of the way there it is the other shape", () => {
	const cases: [GraphicDefinition, string, GraphicDefinition, ParamValues][] = [
		[ellipseGraphicDefinition, "rectangle", rectangleGraphicDefinition, {}],
		[rectangleGraphicDefinition, "ellipse", ellipseGraphicDefinition, {}],
		[starGraphicDefinition, "triangle", polygonGraphicDefinition, { sides: 3 }],
		[rectangleGraphicDefinition, "hexagon", polygonGraphicDefinition, { sides: 6 }],
		[ellipseGraphicDefinition, "star", starGraphicDefinition, {}],
	];
	for (const [from, morphTo, to, params] of cases) {
		expect(apart(draw(from, { morphTo }), draw(to, params))).toBeLessThan(8);
		// With a stroke it stays off the edges of its box as the other shape does, in a wide box too.
		const stroke = { strokeWidth: 20, strokeAlign: "center", stroke: "#ffffff" };
		expect(apart(draw(from, { morphTo, ...stroke }, 300, 120), draw(to, { ...params, ...stroke }, 300, 120))).toBeLessThan(40);
	}
});

test("it starts from the shape itself, its rounded corners too, and changes evenly on the way", () => {
	const starts: [GraphicDefinition, ParamValues][] = [
		[rectangleGraphicDefinition, { cornerRadius: 20 }], [ellipseGraphicDefinition, {}], [polygonGraphicDefinition, { sides: 5, cornerRadius: 30 }],
		[polygonGraphicDefinition, { sides: 3, cornerRadius: 50 }], [starGraphicDefinition, { points: 7, depth: 30 }],
	];
	for (const [definition, params] of starts) {
		expect(apart(draw(definition, params), draw(definition, { ...params, morphTo: "star", morph: 0.001 }))).toBeLessThan(60);
	}
	const areas = [0, 0.25, 0.5, 0.75, 1].map((morph) => area(draw(rectangleGraphicDefinition, { morphTo: "star", morph })));
	for (let index = 1; index < areas.length; index++) expect(areas[index]).toBeLessThan(areas[index - 1]);
});

test("half of the way each direction is half way between the two outlines", () => {
	const reach = (outline: Outline, angle: number) => {
		const [x, y] = outline.reduce((best, point) => Math.abs(Math.atan2(point[1], point[0]) - angle) < Math.abs(Math.atan2(best[1], best[0]) - angle) ? point : best);
		return Math.hypot(x, y);
	};
	const half = betweenOutlines(rectangleOutline(100, 100), ellipseOutline(100, 100), 0.5);
	expect(reach(half, 0)).toBeCloseTo(100, 3);
	// The corner of the square is 141.4 away, the circle 100.
	expect(reach(half, Math.PI / 4)).toBeCloseTo((Math.SQRT2 * 100 + 100) / 2, 1);
	// The tips of both stars stay where they are, so no corner is lost on the way.
	const star = betweenOutlines(cornersOutline(100, 5, 0.45), cornersOutline(100, 3), 0.3);
	expect(reach(star, -Math.PI / 2)).toBeCloseTo(100, 3);
});

test("corners rounded as far as they go make the circle inside, for a triangle too", () => {
	for (const sides of [3, 4, 6]) {
		const inside = 100 * Math.cos(Math.PI / sides);
		for (const [x, y] of roundedOutline(cornersOutline(100, sides), inside)) expect(Math.hypot(x, y)).toBeCloseTo(inside, 3);
	}
	// A triangle whose corners were rounded past its sides spilled over them.
	const picture = draw(polygonGraphicDefinition, { sides: 3, cornerRadius: 50 });
	expect(Math.abs(area(picture) - Math.PI * 50 * 50)).toBeLessThan(60);
});

test("a shape does not offer itself, and the amount shows only once another is chosen", () => {
	const options = (definition: GraphicDefinition) => {
		const param = definition.params.find(({ key }) => key === "morphTo");
		return param?.type === "select" ? param.options.map(({ value }) => value) : [];
	};
	expect(options(rectangleGraphicDefinition)).toEqual(["none", "ellipse", "triangle", "diamond", "pentagon", "hexagon", "star"]);
	expect(options(ellipseGraphicDefinition)).not.toContain("ellipse");
	// A star or polygon has its own number of points: it can change into the usual one.
	expect([options(starGraphicDefinition).length, options(polygonGraphicDefinition).length]).toEqual([8, 8]);
	for (const definition of SHAPES) expect(definition.params.find(({ key }) => key === "morph")).toMatchObject({ min: 0, max: 1, dependencies: [{ param: "morphTo", notEquals: "none" }] });
});
