import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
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
const { DraggableItem } = await import("./panels/assets/draggable-item");
const { keepsPhoneSheetOpen, useBackClosesSheet } = await import("./phone-sheet");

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
	await mount(<DraggableItem name="Blur" preview={<span />} dragData={{ id: "blur", name: "Blur", type: "effect" } as never} onAddToTimeline={(at) => { added.push(at); }} aspectRatio={1} variant="card" />);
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
	expect(plus().getAttribute("aria-label")).toBe("Added");
	// It goes after a moment (600 ms).
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
	expect(plus().hasAttribute("data-added")).toBe(false);
	expect(plus().innerHTML).toContain("lucide-plus");
	expect(plus().getAttribute("aria-label")).toBe("Add to timeline");
});

test("an add that failed or was dropped shows no check, also when it answers later", async () => {
	for (const answer of [() => false, async () => false]) {
		await mount(<DraggableItem name="Star" preview={<span />} dragData={{ id: "star", name: "Star", type: "sticker" } as never} onAddToTimeline={answer} aspectRatio={1} variant="card" />);
		const plus = dom.document.querySelector("button[aria-label]") as unknown as HTMLElement;
		await act(async () => { plus.click(); await Promise.resolve(); });
		expect(plus.hasAttribute("data-added")).toBe(false);
		expect(plus.innerHTML).toContain("lucide-plus");
		await act(async () => { root?.unmount(); });
		root = null;
		dom.document.body.innerHTML = "";
	}
	// One that succeeds only after a wait shows the check once it is in.
	let finish: (value: boolean) => void = () => {};
	await mount(<DraggableItem name="Star" preview={<span />} dragData={{ id: "star", name: "Star", type: "sticker" } as never} onAddToTimeline={() => new Promise<boolean>((resolve) => { finish = resolve; })} aspectRatio={1} variant="card" />);
	const plus = dom.document.querySelector("button[aria-label]") as unknown as HTMLElement;
	await act(async () => { plus.click(); });
	expect(plus.hasAttribute("data-added")).toBe(false);
	await act(async () => { finish(true); await Promise.resolve(); });
	expect(plus.getAttribute("data-added")).toBe("true");
});

function SheetHost({ open, onClose }: { open: boolean; onClose: () => void }) {
	useBackClosesSheet(open, onClose);
	return null;
}

test("Android's Back closes the open sheet instead of leaving the editor; a sheet closed by its own controls takes its entry off (#1411)", async () => {
	const back = spyOn(dom.history, "back").mockImplementation(() => {});
	try {
		let closes = 0;
		const show = (open: boolean) => act(async () => { root?.render(<SheetHost open={open} onClose={() => { closes++; }} />); });
		await mount(<SheetHost open={false} onClose={() => {}} />);
		const before = dom.history.length;
		await show(true);
		// Opening adds an entry at the same address.
		expect(dom.history.length).toBe(before + 1);
		expect(dom.history.state).toMatchObject({ bopcutSheet: true });
		expect(dom.location.href).toBe("about:blank");
		// Back takes it off: the sheet closes, and nothing goes back a second time.
		await act(async () => { dom.dispatchEvent(new dom.Event("popstate")); });
		expect(closes).toBe(1);
		await show(false);
		expect(back).not.toHaveBeenCalled();

		// Closed by its own controls: its entry goes.
		await show(true);
		await show(false);
		expect(back).toHaveBeenCalledTimes(1);
		// A closed sheet no longer listens: a later Back is the page's.
		await act(async () => { dom.dispatchEvent(new dom.Event("popstate")); });
		expect(closes).toBe(1);

		// The editor was left for another page meanwhile: that entry is not the sheet's.
		await show(true);
		dom.history.pushState({}, "");
		await show(false);
		expect(back).toHaveBeenCalledTimes(1);
		expect(closes).toBe(1);
	} finally {
		back.mockRestore();
	}
});
