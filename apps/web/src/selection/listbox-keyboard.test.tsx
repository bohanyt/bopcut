import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { Profiler, act, memo, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { SelectableSurface } = await import("./selectable-surface");
const { SelectableItem } = await import("./selectable-item");
const { useSelection } = await import("@/selection");
const { EditableProjectName } = await import("@/components/editor/editor-header");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/p" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	KeyboardEvent: dom.KeyboardEvent,
	CustomEvent: dom.CustomEvent,
	requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
	cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	getComputedStyle: dom.getComputedStyle.bind(dom),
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
	EditorCore.reset();
});

async function mount(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}
const press = (target: unknown, key: string, init: { shiftKey?: boolean; ctrlKey?: boolean } = {}) =>
	act(async () => {
		(target as HTMLElement).dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }) as unknown as Event);
	});

test("a media list is one tab stop, and the arrow keys move and select within it", async () => {
	const ids = ["a", "b", "c"];
	await mount(
		<SelectableSurface orderedIds={ids} ariaLabel="Assets">
			{ids.map((id) => <SelectableItem key={id} id={id}>{id}</SelectableItem>)}
		</SelectableSurface>,
	);
	const list = dom.document.querySelector("[role='listbox']")!;
	const options = () => [...dom.document.querySelectorAll("[role='option']")];
	expect(list.getAttribute("tabindex")).toBe("-1");
	expect(options().map((option) => option.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);

	(options()[0] as unknown as HTMLElement).focus();
	await press(options()[0], "ArrowDown");
	expect(dom.document.activeElement as unknown).toBe(options()[1]);
	expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
	expect(options().map((option) => option.getAttribute("tabindex"))).toEqual(["-1", "0", "-1"]);

	await press(options()[1], "ArrowDown", { shiftKey: true });
	expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual(["false", "true", "true"]);
	await press(options()[2], "Home");
	expect(dom.document.activeElement as unknown).toBe(options()[0]);
	await press(options()[0], "Escape");
	expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual(["false", "false", "false"]);
});

test("a new item in a large list draws only itself, and the keys use the new order", async () => {
	const renders = new Map<string, number>();
	// Like a media bin item: it reads the selection (for its context menu) around the selectable item.
	const Item = memo(function Item({ id }: { id: string }) {
		const { isSelected } = useSelection();
		renders.set(id, (renders.get(id) ?? 0) + 1);
		return <SelectableItem id={id} data-selected={isSelected(id)}>{id}</SelectableItem>;
	});
	const List = ({ ids }: { ids: string[] }) => (
		<SelectableSurface orderedIds={ids} ariaLabel="Assets">
			{ids.map((id) => <Item key={id} id={id} />)}
		</SelectableSurface>
	);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const show = (ids: string[]) => act(async () => { root?.render(<LocaleProvider initialLocale="en"><List ids={ids} /></LocaleProvider>); });
	const many = Array.from({ length: 40 }, (_, i) => `m${i}`);
	await show(many);
	expect([...renders.values()].every((count) => count === 1)).toBe(true);

	// An import adds a file at the end: the others are not drawn again.
	await show([...many, "new"]);
	expect(renders.get("new")).toBe(1);
	expect([...renders.entries()].filter(([id, count]) => id !== "new" && count > 1)).toEqual([]);

	// The arrow keys and Shift ranges follow the list as it is now, not as it was when the surface was made.
	const options = () => [...dom.document.querySelectorAll("[role='option']")];
	(options()[39] as unknown as HTMLElement).focus();
	await press(options()[39], "ArrowDown");
	expect(dom.document.activeElement as unknown).toBe(options()[40]);
	await press(options()[40], "ArrowUp", { shiftKey: true });
	expect(options().filter((option) => option.getAttribute("aria-selected") === "true").map((option) => option.textContent)).toEqual(["m39", "new"]);
});

test("a click draws again only the items whose state changed, and a new order draws none", async () => {
	const renders = new Map<string, number>();
	const counted = (id: string) => () => renders.set(id, (renders.get(id) ?? 0) + 1);
	const Item = memo(function Item({ id }: { id: string }) {
		return (
			<Profiler id={id} onRender={counted(id)}>
				<SelectableItem id={id}>{id}</SelectableItem>
			</Profiler>
		);
	});
	const List = ({ ids }: { ids: string[] }) => (
		<SelectableSurface orderedIds={ids} ariaLabel="Assets">
			{ids.map((id) => <Item key={id} id={id} />)}
		</SelectableSurface>
	);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const show = (ids: string[]) => act(async () => { root?.render(<LocaleProvider initialLocale="en"><List ids={ids} /></LocaleProvider>); });
	const many = Array.from({ length: 40 }, (_, i) => `m${i}`);
	await show(many);
	renders.clear();

	// Selecting m5 moves the Tab stop from the first item to it: those two are drawn again, no other.
	const options = () => [...dom.document.querySelectorAll("[role='option']")];
	await act(async () => { (options()[5] as unknown as HTMLElement).click(); });
	expect([...renders.keys()].sort()).toEqual(["m0", "m5"]);
	expect(options()[5].getAttribute("aria-selected")).toBe("true");
	expect(options()[5].getAttribute("tabindex")).toBe("0");

	// A new order changes no item's state (the Tab stop stays on the selection's anchor).
	renders.clear();
	await show([...many].reverse());
	expect([...renders.keys()]).toEqual([]);
	expect(options()[34].textContent).toBe("m5");
	expect(options()[34].getAttribute("tabindex")).toBe("0");
});

test("Enter, Space or F2 on the project name starts renaming", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "Podcast 12", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	for (const key of ["Enter", " ", "F2"]) {
		await mount(<EditableProjectName />);
		const input = dom.document.querySelector("input[aria-label='Name']") as unknown as HTMLInputElement;
		input.focus();
		expect(input.readOnly).toBe(true);
		await press(input, key);
		expect(input.readOnly).toBe(false);
		await act(async () => { root?.unmount(); });
		root = null;
		dom.document.body.innerHTML = "";
	}
});

// Radix dialogs do not open in this test document; the wiring is checked in the source.
test("closing the shortcuts dialog puts focus back on the menu button that opened it", async () => {
	const dialog = await Bun.file(new URL("../actions/components/shortcuts-dialog.tsx", import.meta.url)).text();
	expect(dialog).toMatch(/onCloseAutoFocus=\{\(event\) => \{\s*event\.preventDefault\(\);\s*returnFocusTo\?\.current\?\.focus\(\);/);
	const header = await Bun.file(new URL("../components/editor/editor-header.tsx", import.meta.url)).text();
	expect(header).toContain("<Button ref={menuTriggerRef}");
	expect(header).toMatch(/<ShortcutsDialog[^>]*returnFocusTo=\{menuTriggerRef\}/);
});
