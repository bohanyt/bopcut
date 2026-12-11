import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { PreviewLayoutToggle } = await import("./toolbar");
const { usePanelStore } = await import("@/editor/panel-store");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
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
	usePanelStore.getState().setLayout("classic");
	EditorCore.reset();
});

describe("the layout toggle under the player", () => {
	test("is a named toggle button that switches the preview to the right and back", async () => {
		EditorCore.reset();
		EditorCore.getInstance();
		const { createRoot } = await import("react-dom/client");
		const host = dom.document.createElement("div");
		dom.document.body.appendChild(host);
		root = createRoot(host as never);
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><PreviewLayoutToggle /></LocaleProvider>); });
		const button = () => dom.document.querySelector("button") as unknown as HTMLButtonElement;
		expect(button().getAttribute("aria-label")).toBe("Preview on right");
		expect(button().getAttribute("title")).toBe("Preview on right");
		expect(button().getAttribute("aria-pressed")).toBe("false");
		await act(async () => { button().click(); });
		expect(usePanelStore.getState().layout).toBe("preview-right");
		expect(button().getAttribute("aria-pressed")).toBe("true");
		await act(async () => { button().click(); });
		expect(usePanelStore.getState().layout).toBe("classic");
	});

	test("in Premiere Pro's style, off puts the preview back on top", async () => {
		EditorCore.reset();
		EditorCore.getInstance();
		usePanelStore.getState().setLayout("monitors");
		const { createRoot } = await import("react-dom/client");
		const host = dom.document.createElement("div");
		dom.document.body.appendChild(host);
		root = createRoot(host as never);
		await act(async () => { root?.render(<LocaleProvider initialLocale="en" initialStyle="premiere"><PreviewLayoutToggle /></LocaleProvider>); });
		const button = () => dom.document.querySelector("button") as unknown as HTMLButtonElement;
		expect(button().getAttribute("aria-pressed")).toBe("false");
		await act(async () => { button().click(); });
		expect(usePanelStore.getState().layout).toBe("preview-right");
		await act(async () => { button().click(); });
		expect(usePanelStore.getState().layout).toBe("monitors");
	});

	test("sits with the view controls, right before full screen, and not in full screen", async () => {
		const toolbar = await Bun.file(new URL("./toolbar.tsx", import.meta.url)).text();
		expect(toolbar).toMatch(/\{!isFullscreen && <PreviewLayoutToggle \/>\}\s*<IconTooltip[^>]*>\s*<Button[^>]*onClick=\{onToggleFullscreen\}/);
	});
});
