import { afterEach, expect, mock, test } from "bun:test";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { lastPauseOptions, rememberPauseOptions } = await import("./pause-options");
const { DEFAULT_PAUSE_OPTIONS } = await import("./tighten-pauses");

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const store = (value: unknown) => Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
afterEach(() => {
	if (original) Object.defineProperty(globalThis, "localStorage", original);
	else delete (globalThis as Record<string, unknown>).localStorage;
});

test("the next take starts from the pause lengths last used, with a level of its own", () => {
	const kept = new Map<string, string>();
	store({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
	expect(lastPauseOptions()).toEqual(DEFAULT_PAUSE_OPTIONS);
	rememberPauseOptions({ minPause: 0.8, keep: 0.2, silence: -30, fillers: false });
	expect(lastPauseOptions()).toEqual({ minPause: 0.8, keep: 0.2, silence: null, fillers: false });
});

test("damaged or blocked storage gives the usual lengths", () => {
	for (const text of ["{", '{"minPause":0.1,"keep":0.5}', '{"minPause":"x"}', "null"]) {
		store({ getItem: () => text, setItem: () => {} });
		expect(lastPauseOptions()).toEqual(DEFAULT_PAUSE_OPTIONS);
	}
	store({ getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
	rememberPauseOptions(DEFAULT_PAUSE_OPTIONS);
	expect(lastPauseOptions()).toEqual(DEFAULT_PAUSE_OPTIONS);
});
