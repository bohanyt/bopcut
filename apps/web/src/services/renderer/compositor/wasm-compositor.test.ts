import { afterEach, expect, spyOn, test } from "bun:test";
import * as wasm from "opencut-wasm";
import type { TextureCanvasDrawFn } from "./types";
import { wasmCompositor } from "./wasm-compositor";

afterEach(() => wasmCompositor.reset());

test("a drawn texture's kept canvas starts each drawing without the last drawing's scale", () => {
	const upload = spyOn(wasm, "uploadTexture").mockImplementation(() => {});
	const cleared: number[] = [];
	const seen: number[] = [];
	class TestContext {
		scaleNow = 1;
		stack: number[] = [];
		save() { this.stack.push(this.scaleNow); }
		restore() { this.scaleNow = this.stack.pop() ?? 1; }
		scale(x: number) { this.scaleNow *= x; }
		clearRect() { cleared.push(this.scaleNow); }
	}
	class TestCanvas {
		context = new TestContext();
		constructor(public width: number, public height: number) {}
		getContext() { return this.context; }
	}
	const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
	Object.defineProperty(globalThis, "OffscreenCanvas", { value: TestCanvas, configurable: true });
	try {
		const outline = (contentHash: string) => ({
			kind: "rendered" as const, id: "clip:mask-stroke", contentHash, width: 200, height: 100,
			draw: ((ctx) => {
				seen.push((ctx as unknown as TestContext).scaleNow);
				ctx.scale(0.5, 0.5);
			}) satisfies TextureCanvasDrawFn,
		});
		wasmCompositor.syncTextures([outline("red")]);
		// Same size, new colour: the canvas is kept and drawn again.
		wasmCompositor.syncTextures([outline("blue")]);
		expect(upload).toHaveBeenCalledTimes(2);
		expect(seen).toEqual([1, 1]);
		expect(cleared).toEqual([1, 1]);
	} finally {
		if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
		else delete (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
		upload.mockRestore();
	}
});
