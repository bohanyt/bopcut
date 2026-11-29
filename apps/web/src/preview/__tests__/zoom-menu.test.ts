import { expect, mock, test } from "bun:test";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { zoomMenuPercents } = await import("@/preview/components/toolbar");

test("after a Ctrl+wheel zoom between presets, the zoom menu lists that percent so it shows as chosen", () => {
	expect(zoomMenuPercents({ zoomPercent: 137, isAtFit: false })).toEqual([25, 50, 75, 100, 137, 150, 200]);
	expect(zoomMenuPercents({ zoomPercent: 10, isAtFit: false })).toEqual([10, 25, 50, 75, 100, 150, 200]);
});

test("on a preset or at Fit, the menu is the presets", () => {
	expect(zoomMenuPercents({ zoomPercent: 100, isAtFit: false })).toEqual([25, 50, 75, 100, 150, 200]);
	expect(zoomMenuPercents({ zoomPercent: 63, isAtFit: true })).toEqual([25, 50, 75, 100, 150, 200]);
});
