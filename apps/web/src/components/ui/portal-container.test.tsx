import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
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

test("the place to open is the full-screen element while there is one, and the page body otherwise", async () => {
	// The shared wrappers' Radix portals do not mount in happy-dom: a real browser check covers them.
	const { usePortalContainer } = await import("./portal-container");
	const { createRoot } = await import("react-dom/client");
	const seen: (HTMLElement | undefined)[] = [];
	const Probe = () => {
		seen.push(usePortalContainer());
		return null;
	};
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<Probe />); });
	expect(seen.at(-1)).toBeUndefined();

	let shown: Element | null = null;
	Object.defineProperty(dom.document, "fullscreenElement", { configurable: true, get: () => shown });
	const goFullscreen = (element: Element | null) => act(async () => {
		shown = element;
		dom.document.dispatchEvent(new dom.Event("fullscreenchange"));
	});
	const preview = dom.document.body.appendChild(dom.document.createElement("div"));
	await goFullscreen(preview as never);
	expect(seen.at(-1) as unknown).toBe(preview);
	// A video the browser plays full screen by itself cannot hold a menu.
	await goFullscreen(dom.document.body.appendChild(dom.document.createElement("video")) as never);
	expect(seen.at(-1)).toBeUndefined();
	await goFullscreen(null);
	expect(seen.at(-1)).toBeUndefined();
});

test("every shared menu, picker, popover, sheet and dialog opens where the hook says", () => {
	// Opened in the page body while the preview is full screen, it would be open but unseen.
	const here = import.meta.dir;
	const portals: string[] = [];
	const missing: string[] = [];
	for (const file of readdirSync(here).filter((name) => name.endsWith(".tsx") && !name.endsWith(".test.tsx"))) {
		// The opening tag, up to its first ">" (an arrow function's "=>" stays inside).
		for (const match of readFileSync(path.join(here, file), "utf8").matchAll(/<([\w.]*Portal)\b((?:=>|[^>])*)>/g)) {
			portals.push(`${file}: ${match[1]}`);
			if (!/container=\{[^}]*(?:usePortalContainer\(\)|\bfullscreen\b)/.test(match[2])) missing.push(`${file}: <${match[1]}${match[2]}>`);
		}
	}
	// Dropdown menu, context menu, menubar, popover, select, dialog, sheet and alert dialog.
	expect(portals.length).toBeGreaterThanOrEqual(8);
	expect(missing).toEqual([]);
	// The voice-over take's panel (Shift+R works in full screen too) opens there as well.
	expect(readFileSync(path.join(here, "../../recording/voice-over-control.tsx"), "utf8")).toContain("fullscreen ?? document.body");
});
