import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	if (root) await act(async () => { root?.unmount(); });
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

test("a closed menu or dialog does not render again when another overlay opens or closes", async () => {
	const { useOverlayOpenChange } = await import("./use-overlay-open-change");
	const { useKeybindingsStore } = await import("@/actions/keybindings-store");
	const { createRoot } = await import("react-dom/client");
	let renders = 0;
	// Every clip, track row and cut button has a menu or popover root that uses this hook.
	const ClosedMenu = () => {
		renders += 1;
		useOverlayOpenChange({ open: false, onOpenChange: () => {} });
		return null;
	};
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<><ClosedMenu /><ClosedMenu /><ClosedMenu /></>); });
	const before = renders;
	await act(async () => { useKeybindingsStore.getState().openOverlay("elsewhere"); });
	expect(useKeybindingsStore.getState().overlayDepth).toBeGreaterThan(0);
	await act(async () => { useKeybindingsStore.getState().closeOverlay("elsewhere"); });
	expect(renders).toBe(before);
});
