import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { LocaleProvider, useI18n } from "@/i18n/provider";
import { usePanelStore, useStyleLayout } from "./panel-store";

const dom = new Window({ url: "https://bopcut.test/editor/p" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	usePanelStore.setState({ style: "bopcut", layout: "classic", styleLayouts: {} });
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

function Editor() {
	const { style, setStyle } = useI18n();
	useStyleLayout(style);
	return <button type="button" onClick={() => setStyle("capcut")}>{style}</button>;
}

test("the panels follow the chosen style, and the choice is kept for the next page", async () => {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	dom.document.body.appendChild(host);
	const root: Root = createRoot(host as never);
	// A style chosen in another tab: the editor opens with its arrangement.
	await act(async () => { root.render(<LocaleProvider initialLocale="en" initialStyle="premiere"><Editor /></LocaleProvider>); });
	expect(usePanelStore.getState().style).toBe("premiere");
	expect(usePanelStore.getState().layout).toBe("monitors");

	await act(async () => { (dom.document.querySelector("button") as unknown as HTMLButtonElement).click(); });
	expect(usePanelStore.getState().style).toBe("capcut");
	expect(usePanelStore.getState().layout).toBe("classic");
	expect(usePanelStore.getState().styleLayouts.premiere?.layout).toBe("monitors");
	expect(dom.document.cookie).toContain("bopcut_editor_style=capcut");
	await act(async () => { root.unmount(); });
});
