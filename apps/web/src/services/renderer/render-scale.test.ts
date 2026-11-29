import { describe, expect, test } from "bun:test";
import { CanvasRenderer } from "./canvas-renderer";

const fps = { numerator: 30, denominator: 1 };

describe("changing the preview's render scale", () => {
	test("keeps the renderer and its decoded video, and changes only the output size", () => {
		const had = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", { value: { createElement: () => ({ width: 0, height: 0 }) }, configurable: true });
		let renderer: CanvasRenderer;
		try {
			renderer = new CanvasRenderer({ width: 1920, height: 1080, fps, renderScale: 0.5 });
		} finally {
			if (had) Object.defineProperty(globalThis, "document", had);
			else Reflect.deleteProperty(globalThis, "document");
		}
		const cache = renderer.videoCache;
		expect([renderer.outputWidth, renderer.outputHeight, renderer.renderScale]).toEqual([960, 540, 0.5]);
		expect(renderer.setRenderScale(0.25)).toBe(true);
		expect([renderer.outputWidth, renderer.outputHeight, renderer.renderScale]).toEqual([480, 270, 0.25]);
		expect(renderer.videoCache).toBe(cache);
		// The same scale, or a scale that is not one, changes nothing.
		expect(renderer.setRenderScale(0.25)).toBe(false);
		expect(renderer.setRenderScale(0)).toBe(false);
		expect(renderer.setRenderScale(Number.NaN)).toBe(false);
		expect(renderer.renderScale).toBe(0.25);
	});

	test("the preview makes its renderer once per canvas and frame rate, not once per quality or panel size", async () => {
		const source = await Bun.file(new URL("../../preview/components/index.tsx", import.meta.url)).text();
		expect(source).toContain("}, [nativeWidth, nativeHeight, activeProject.settings.fps]);");
		expect(source).toContain("if (!renderer.setRenderScale(outputScale)) return;");
	});
});
