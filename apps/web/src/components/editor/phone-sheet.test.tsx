import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useRef } from "react";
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
const { keepsPhoneSheetOpen, layersAboveSheet, leaveSheetEntry, useBackClosesSheet } = await import("./phone-sheet");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	CustomEvent: dom.CustomEvent,
	KeyboardEvent: dom.KeyboardEvent,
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
	// A traversal settles what a test left of the sheet's entry (a Back on its way, the entry it added).
	dom.dispatchEvent(new dom.Event("popstate"));
	dom.history.replaceState({}, "", "about:blank");
});

test("a tap in the preview, or in a menu the preview opened, leaves the phone's sheet open; one in the header closes it", () => {
	dom.document.body.innerHTML = `
		<header><button id="export">Export</button></header>
		<div data-phone-preview=""><canvas id="canvas"></canvas><button id="play">Play</button></div>
		<div data-radix-popper-content-wrapper=""><div role="menu"><div role="menuitem" id="fit">Fit</div></div></div>
		<div role="dialog" data-keeps-phone-sheet=""><button id="asking">Join</button></div>`;
	const at = (id: string) => dom.document.getElementById(id) as unknown as Element;
	expect(keepsPhoneSheetOpen(at("canvas"))).toBe(true);
	expect(keepsPhoneSheetOpen(at("play"))).toBe(true);
	expect(keepsPhoneSheetOpen(at("fit"))).toBe(true);
	expect(keepsPhoneSheetOpen(at("export"))).toBe(false);
	expect(keepsPhoneSheetOpen(at("asking"))).toBe(true);
	// What was pressed went with the press: the layer a clip is picked on.
	const layer = at("canvas");
	layer.remove();
	expect(keepsPhoneSheetOpen(layer)).toBe(true);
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

function SheetHost({ open, onClose, closer }: { open: boolean; onClose: () => void; closer?: (close: () => void) => void }) {
	const sheet = useRef<HTMLDivElement>(null);
	const closeSheet = useBackClosesSheet({ open, close: onClose, sheetRef: sheet });
	closer?.(closeSheet);
	return open ? <div role="dialog" data-state="open" ref={sheet} /> : null;
}

/** The phone's sheet as the editor wires it: its Back handling, and how its controls close it. */
function phoneSheet() {
	let closes = 0;
	let closeSheet = () => {};
	const host = (open: boolean) => <SheetHost open={open} onClose={() => { closes++; }} closer={(close) => { closeSheet = close; }} />;
	return {
		// Rendered as mount renders it, so the same sheet stays mounted.
		show: (open: boolean) => act(async () => { root?.render(<LocaleProvider initialLocale="en"><TooltipProvider>{host(open)}</TooltipProvider></LocaleProvider>); }),
		mount: (open: boolean) => mount(host(open)),
		/** Back, as the browser does it: the popstate (the test's history does not move). */
		back: () => act(async () => { dom.dispatchEvent(new dom.Event("popstate")); }),
		closeByControls: () => act(async () => { closeSheet(); }),
		closes: () => closes,
	};
}

/** history.back() and pushState, counted; back() does not move (the test sends the popstate). */
function watchHistory() {
	const back = spyOn(dom.history, "back").mockImplementation(() => {});
	const push = spyOn(dom.history, "pushState");
	return { back, pushes: () => push.mock.calls.length, restore: () => { back.mockRestore(); push.mockRestore(); } };
}

/** An open layer in a portal, as Radix shows one: a menu, or a dialog. */
function layer(kind: "menu" | "dialog", attributes: Record<string, string> = {}) {
	const element = dom.document.createElement("div");
	dom.document.body.appendChild(element);
	if (kind === "menu") element.setAttribute("data-radix-popper-content-wrapper", "");
	else {
		element.setAttribute("role", "dialog");
		element.setAttribute("data-state", "open");
	}
	for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
	return element as unknown as Element;
}

test("Android's Back closes the open sheet instead of leaving the editor (#1411)", async () => {
	const history = watchHistory();
	try {
		const sheet = phoneSheet();
		await sheet.mount(false);
		const before = dom.history.length;
		await sheet.show(true);
		// Opening adds an entry at the same address.
		expect(dom.history.length).toBe(before + 1);
		expect(dom.history.state).toMatchObject({ bopcutSheet: true });
		expect(dom.location.href).toBe("about:blank");
		// Back takes it off: the sheet closes, and nothing goes back a second time.
		await sheet.back();
		expect(sheet.closes()).toBe(1);
		await sheet.show(false);
		expect(history.back).not.toHaveBeenCalled();
		// A closed sheet no longer listens: a later Back is the page's.
		await sheet.back();
		expect(sheet.closes()).toBe(1);
	} finally {
		history.restore();
	}
});

test("the sheet's own controls close it through its entry once, also when tapped twice or with a menu open (#1411)", async () => {
	const history = watchHistory();
	try {
		const sheet = phoneSheet();
		await sheet.mount(true);
		// A header menu is open while the header is pressed: the sheet still closes.
		const menu = layer("menu");
		await sheet.closeByControls();
		// A second tap (or Escape) before that Back arrived: no second Back, which would leave the editor.
		await sheet.closeByControls();
		const leaving = leaveSheetEntry();
		expect(history.back).toHaveBeenCalledTimes(1);
		expect(sheet.closes()).toBe(0);
		await sheet.back();
		await leaving;
		expect(sheet.closes()).toBe(1);
		menu.remove();
		// The router rewrote the entry's state (a refresh): the controls still take the entry off.
		await sheet.show(false);
		await sheet.show(true);
		dom.history.replaceState({}, "");
		await sheet.closeByControls();
		expect(history.back).toHaveBeenCalledTimes(2);
		await sheet.back();
		expect(sheet.closes()).toBe(2);
		// The router moved to another address while it was open: that entry is not the sheet's, so they close it at once.
		await sheet.show(false);
		await sheet.show(true);
		dom.history.replaceState({}, "", "about:blank#elsewhere");
		await sheet.closeByControls();
		expect(history.back).toHaveBeenCalledTimes(2);
		expect(sheet.closes()).toBe(3);
	} finally {
		history.restore();
	}
});

test("Back closes a menu or dialog open above the sheet first, and the sheet keeps its entry (#1411)", async () => {
	const history = watchHistory();
	const escapes: string[] = [];
	const onKey = (event: unknown) => { escapes.push(String((event as { key?: string }).key)); };
	dom.document.addEventListener("keydown", onKey);
	try {
		const sheet = phoneSheet();
		await sheet.mount(true);
		const dialog = layer("dialog");
		const pushes = history.pushes();
		await sheet.back();
		expect(escapes).toEqual(["Escape"]);
		expect(sheet.closes()).toBe(0);
		// Back took the entry off; it is put back for the sheet.
		expect(history.pushes()).toBe(pushes + 1);
		expect(dom.history.state).toMatchObject({ bopcutSheet: true });
		// That one closed: the next Back closes the sheet.
		dialog.remove();
		await sheet.back();
		expect(escapes).toEqual(["Escape"]);
		expect(sheet.closes()).toBe(1);
	} finally {
		dom.document.removeEventListener("keydown", onKey);
		history.restore();
	}
});

test("Back closes the sheet under a dialog that only its own buttons close (Editing elsewhere), instead of doing nothing (#1411)", async () => {
	const history = watchHistory();
	const escapes: string[] = [];
	const onKey = (event: unknown) => { escapes.push(String((event as { key?: string }).key)); };
	dom.document.addEventListener("keydown", onKey);
	try {
		const sheet = phoneSheet();
		await sheet.mount(true);
		layer("dialog", { "data-keeps-on-escape": "" });
		await sheet.back();
		expect(escapes).toEqual([]);
		expect(sheet.closes()).toBe(1);
	} finally {
		dom.document.removeEventListener("keydown", onKey);
		history.restore();
	}
	for (const file of ["./editing-elsewhere-dialog.tsx", "../../project/components/migration-dialog.tsx"]) {
		expect(readFileSync(new URL(file, import.meta.url), "utf8")).toContain('data-keeps-on-escape=""');
	}
});

test("only layers shown after the sheet that Escape closes count as above it (#1411)", () => {
	const before = layer("dialog");
	const sheet = layer("dialog");
	const inside = dom.document.createElement("div");
	sheet.appendChild(inside as never);
	inside.setAttribute("data-radix-popper-content-wrapper", "");
	const menu = layer("menu");
	layer("dialog", { "data-keeps-on-escape": "" });
	layer("dialog", { "data-state": "closed" });
	expect(layersAboveSheet(sheet)).toEqual([inside as unknown as Element, menu]);
	// Not knowing the sheet yet: every open layer that Escape closes.
	expect(layersAboveSheet(null)).toEqual([before, sheet, inside as unknown as Element, menu]);
});

test("a sheet that goes away without closing leaves its entry, which goes when its layout shows again (#1411)", async () => {
	const history = watchHistory();
	try {
		const sheet = phoneSheet();
		await sheet.mount(true);
		// The layout changed (a rotation, a wider window), or the project went missing: no traversal of its own.
		await act(async () => { root?.unmount(); });
		root = null;
		expect(history.back).not.toHaveBeenCalled();
		// The phone layout shows again on that entry, sheet closed: it goes.
		await sheet.mount(false);
		expect(history.back).toHaveBeenCalledTimes(1);
		await sheet.back();
		await sheet.show(true);
		await sheet.show(false);
		expect(history.back).toHaveBeenCalledTimes(1);
		// Gone again, but this time Back was pressed in between: that Back took the entry, nothing more goes.
		await sheet.show(true);
		await act(async () => { root?.unmount(); });
		root = null;
		await sheet.back();
		await sheet.mount(false);
		expect(history.back).toHaveBeenCalledTimes(1);
	} finally {
		history.restore();
	}
});

test("after a reload on the sheet's entry, the entry stays unmarked instead of loading the editor twice (#1411)", async () => {
	const history = watchHistory();
	try {
		// The reloaded page did not add the entry: only the mark on it says whose it is.
		dom.history.replaceState({ bopcutSheet: true, kept: 1 }, "");
		const sheet = phoneSheet();
		await sheet.mount(false);
		expect(history.back).not.toHaveBeenCalled();
		expect(dom.history.state).toEqual({ kept: 1 });
	} finally {
		history.restore();
	}
});

test("leaving the editor takes the open sheet's entry off first; with none it settles at once (#1411)", async () => {
	const history = watchHistory();
	try {
		await leaveSheetEntry();
		expect(history.back).not.toHaveBeenCalled();
		const sheet = phoneSheet();
		await sheet.mount(true);
		// Also after the router rewrote the entry's state (a refresh).
		dom.history.replaceState({}, "");
		let left = false;
		const leave = leaveSheetEntry().then(() => { left = true; });
		// Pressed twice ("Back to projects" tapped again): one Back, shared.
		const again = leaveSheetEntry();
		expect(history.back).toHaveBeenCalledTimes(1);
		await Promise.resolve();
		expect(left).toBe(false);
		// It goes on as soon as Back took the entry off, not after its fallback wait.
		await sheet.back();
		await Promise.resolve();
		expect(left).toBe(true);
		await Promise.all([leave, again]);
		expect(sheet.closes()).toBe(1);
	} finally {
		history.restore();
	}
});

test("the editor wires Back to the phone's sheet and takes its entry off before leaving (#1411)", () => {
	const page = readFileSync(new URL("../../app/editor/[project_id]/page.tsx", import.meta.url), "utf8");
	expect(page).toContain("useBackClosesSheet({ open: sheet !== null");
	expect(page).toContain("onOpenChange={(open) => { if (!open) closeSheet(); }}");
	expect(page).toContain("ref={sheetContent}");
	// Before the address changes: each leaving path takes the entry off, then navigates.
	const header = readFileSync(new URL("./editor-header.tsx", import.meta.url), "utf8");
	const exit = header.slice(header.indexOf("const handleExit"), header.indexOf("const handleSaveProjectName"));
	const remove = header.slice(header.indexOf("const handleDeleteProject"));
	const elsewhere = readFileSync(new URL("./editing-elsewhere-dialog.tsx", import.meta.url), "utf8");
	for (const [code, navigation] of [[exit, "router.push(\"/\")"], [remove, "router.push(\"/\")"], [elsewhere, "closeProject()"]] as const) {
		expect(code).toContain("await leaveSheetEntry();");
		expect(code.indexOf("await leaveSheetEntry();")).toBeLessThan(code.indexOf(navigation));
	}
});
