import { describe, expect, mock, test } from "bun:test";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { scrubbingActions, themeLabelKey } = await import("./app-menu");

describe("the app menu", () => {
	test("names the theme in use, and the device's before one is chosen", () => {
		expect(themeLabelKey("light")).toBe("theme.light");
		expect(themeLabelKey("dark")).toBe("theme.dark");
		expect(themeLabelKey("system")).toBe("theme.system");
		expect(themeLabelKey(undefined)).toBe("theme.system");
	});

	test("a stop in smooth scrubbing always comes with something to press", () => {
		for (const state of ["missing", "failed", "software"] as const) expect(scrubbingActions(state).retry).toBe(true);
		for (const state of [undefined, "off", "ready", "preparing", "empty", "disk", "readonly"] as const) {
			expect(scrubbingActions(state)).toEqual({ retry: false, softwareOnTop: false });
		}
		// No hardware encoder: allowing the software one sits beside Retry, not in the submenu.
		expect(scrubbingActions("software")).toEqual({ retry: true, softwareOnTop: true });
		expect(scrubbingActions("failed").softwareOnTop).toBe(false);
	});
});
