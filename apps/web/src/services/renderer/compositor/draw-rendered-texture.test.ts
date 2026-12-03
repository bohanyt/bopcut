import { expect, test } from "bun:test";
import { drawRenderedTexture } from "./draw-rendered-texture";
import type { TextureCanvasDrawFn } from "./types";

test("a kept texture canvas starts each drawing without the last drawing's scale", () => {
	const cleared: number[] = [];
	const seen: number[] = [];
	const ctx = {
		scaleNow: 1,
		stack: [] as number[],
		save() { this.stack.push(this.scaleNow); },
		restore() { this.scaleNow = this.stack.pop() ?? 1; },
		scale(x: number) { this.scaleNow *= x; },
		clearRect() { cleared.push(this.scaleNow); },
	};
	const draw: TextureCanvasDrawFn = (drawing) => {
		seen.push((drawing as unknown as typeof ctx).scaleNow);
		drawing.scale(0.5, 0.5);
	};
	const canvasContext = ctx as unknown as Parameters<TextureCanvasDrawFn>[0];
	drawRenderedTexture(canvasContext, { width: 200, height: 100, draw });
	// Same canvas, drawn again (a new colour at the same size).
	drawRenderedTexture(canvasContext, { width: 200, height: 100, draw });
	expect(seen).toEqual([1, 1]);
	expect(cleared).toEqual([1, 1]);
});
