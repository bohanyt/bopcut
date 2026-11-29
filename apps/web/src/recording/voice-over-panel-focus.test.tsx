import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { VoiceOverControl } = await import("./voice-over-control");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	KeyboardEvent: dom.KeyboardEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	mock.restore();
	EditorCore.reset();
});

type Snapshot = ReturnType<ReturnType<typeof EditorCore.getInstance>["voiceOver"]["getSnapshot"]>;

/** The panel driven through the manager's store, in the given phase. */
async function show(phase: Snapshot["phase"]) {
	EditorCore.reset();
	const { voiceOver } = EditorCore.getInstance();
	let state: Snapshot = { ...voiceOver.getSnapshot(), phase, takes: [{ mediaId: "m1" }] as never, activeTake: "m1" };
	const listeners = new Set<() => void>();
	spyOn(voiceOver, "subscribe").mockImplementation((listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); });
	spyOn(voiceOver, "getSnapshot").mockImplementation(() => state);
	const close = () => { state = { ...state, phase: "idle" }; listeners.forEach((listener) => listener()); };
	const done = spyOn(voiceOver, "done").mockImplementation(close);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><VoiceOverControl /></LocaleProvider>); });
	return { done, close };
}
const focused = () => (dom.document.activeElement as unknown as HTMLElement | null);

test("review moves focus to Done, Escape keeps the take, and focus goes back to the mic button", async () => {
	const { done } = await show("review");
	expect(focused()?.textContent).toBe("Done");
	await act(async () => {
		focused()!.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event);
	});
	expect(done).toHaveBeenCalledTimes(1);
	expect(focused()?.getAttribute("aria-label")).toBe("Record voice-over");
});

test("recovery moves focus to Save WAV and offers Discard next to it", async () => {
	await show("recovery");
	expect(focused()?.textContent).toBe("Save WAV");
	const buttons = [...dom.document.querySelectorAll("[role='region'] button")].map((button) => button.textContent);
	expect(buttons).toContain("Discard");
});
