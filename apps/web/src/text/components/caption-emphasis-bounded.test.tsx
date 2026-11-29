import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { text } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { CaptionProperties, EMPHASIS_WORDS_SHOWN } = await import("./caption-properties");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const realFetch = globalThis.fetch;
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	globalThis.fetch = (async () => Response.json([])) as unknown as typeof fetch;
});
afterAll(async () => {
	globalThis.fetch = realFetch;
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	EditorCore.reset();
});

test("a long transcript shows its first emphasis words, and all of them on request", async () => {
	const base = text("talk", 0, 300) as TextElement;
	const words = Array.from({ length: 600 }, (_, index) => ({ text: `w${index}`, start: index / 2, end: index / 2 + 0.5 }));
	const element: TextElement = { ...base, caption: { words } as never };
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><CaptionProperties element={element} trackId="overlay" /></LocaleProvider>); });
	const group = () => dom.document.querySelector("[role='group'][aria-label='Emphasis words']")!;
	const wordButtons = () => group().querySelectorAll("button[aria-pressed]").length;
	expect(wordButtons()).toBe(EMPHASIS_WORDS_SHOWN);
	const more = [...group().querySelectorAll("button")].find((button) => button.textContent === "Show all 600 words") as unknown as HTMLElement;
	expect(more).toBeDefined();
	await act(async () => { more.click(); });
	expect(wordButtons()).toBe(600);
});
