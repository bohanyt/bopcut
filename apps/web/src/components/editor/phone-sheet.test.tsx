import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { readFileSync } from "node:fs";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { DraggableItem, ADDED_MARK_MS } = await import("./panels/assets/draggable-item");
const { keepsPhoneSheetOpen } = await import("./phone-sheet");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	CustomEvent: dom.CustomEvent,
	ResizeObserver: class { observe() {} disconnect() {} },
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

async function mount(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>); });
}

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
	EditorCore.reset();
});

test("a tap in the preview, or in a menu the preview opened, leaves the phone's sheet open; one in the header closes it", () => {
	dom.document.body.innerHTML = `
		<header><button id="export">Export</button></header>
		<div data-phone-preview=""><canvas id="canvas"></canvas><button id="play">Play</button></div>
		<div data-radix-popper-content-wrapper=""><div role="menu"><div role="menuitem" id="fit">Fit</div></div></div>`;
	const at = (id: string) => dom.document.getElementById(id) as unknown as Element;
	expect(keepsPhoneSheetOpen(at("canvas"))).toBe(true);
	expect(keepsPhoneSheetOpen(at("play"))).toBe(true);
	expect(keepsPhoneSheetOpen(at("fit"))).toBe(true);
	expect(keepsPhoneSheetOpen(at("export"))).toBe(false);
	expect(keepsPhoneSheetOpen(null)).toBe(false);
});

test("the phone's sheet does not dim or block the preview: it is not modal, and the preview is marked", () => {
	const page = readFileSync(new URL("../../app/editor/[project_id]/page.tsx", import.meta.url), "utf8");
	const phone = page.slice(page.indexOf("function PhoneLayout"), page.indexOf("function MonitorsLayout"));
	expect(phone).toContain("<Sheet modal={false}");
	expect(phone).toContain("data-phone-preview");
	expect(phone).toContain("keepsPhoneSheetOpen(event.target)");
});

test("an asset's + turns into a check for a moment after it adds the item", async () => {
	const added: unknown[] = [];
	await mount(<DraggableItem name="Blur" preview={<span />} dragData={{ id: "blur", name: "Blur", type: "effect" } as never} onAddToTimeline={(at) => added.push(at)} aspectRatio={1} variant="card" />);
	const plus = () => dom.document.querySelector("button[aria-label]") as unknown as HTMLElement;
	expect(plus().hasAttribute("data-added")).toBe(false);
	expect(plus().className).toContain("opacity-0");
	await act(async () => { plus().click(); });
	expect(added).toHaveLength(1);
	expect(plus().getAttribute("data-added")).toBe("true");
	// Shown even without hover, so a tap on a phone sees it.
	expect(plus().className).toContain("opacity-100");
	expect(plus().className).not.toMatch(/(^|\s)opacity-0(\s|$)/);
	expect(plus().innerHTML).toContain("lucide-check");
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, ADDED_MARK_MS + 100)); });
	expect(plus().hasAttribute("data-added")).toBe(false);
	expect(plus().innerHTML).toContain("lucide-plus");
});
