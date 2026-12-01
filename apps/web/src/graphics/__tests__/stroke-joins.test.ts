import { afterAll, beforeAll, expect, test } from "bun:test";
import { createCanvas, Path2D as CanvasPath2D } from "@napi-rs/canvas";
import { arrowGraphicDefinition, lineGraphicDefinition, pathGraphicDefinition } from "@/graphics/definitions/strokes";

const previous = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
beforeAll(() => Object.defineProperty(globalThis, "Path2D", { configurable: true, writable: true, value: CanvasPath2D }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "Path2D", previous);
	else Reflect.deleteProperty(globalThis, "Path2D");
});

/** A canvas that records the join of every stroke. */
function recorder() {
	const ctx = createCanvas(100, 100).getContext("2d") as unknown as CanvasRenderingContext2D;
	const joins: string[] = [];
	const stroke = ctx.stroke.bind(ctx);
	ctx.stroke = ((...args: Parameters<CanvasRenderingContext2D["stroke"]>) => {
		joins.push(ctx.lineJoin);
		return (stroke as (...rest: unknown[]) => void)(...args);
	}) as CanvasRenderingContext2D["stroke"];
	return { ctx, joins };
}

// Paths measure themselves through the browser's SVG DOM, so they are checked in the editor; they set the join the same way.
test("lines and arrows stroke with the chosen corner join (round by default), and paths offer it", () => {
	expect(pathGraphicDefinition.params.find((param) => param.key === "lineJoin")).toMatchObject({ default: "round" });
	for (const [lineJoin, expected] of [[undefined, "round"], ["miter", "miter"], ["bevel", "bevel"]] as const) {
		for (const definition of [lineGraphicDefinition, arrowGraphicDefinition]) {
			const drawn = recorder();
			definition.render({ ctx: drawn.ctx, params: lineJoin ? { lineJoin } : {}, width: 100, height: 100 } as never);
			expect(drawn.joins.length).toBeGreaterThan(0);
			expect(drawn.joins.every((join) => join === expected)).toBe(true);
		}
	}
});
