import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import type { TScene } from "@/timeline/types";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildNewProject } = await import("@/project/create");
const { CopyMixCommand } = await import("@/commands/scene");
const { scene, video } = await import("@/timeline/__tests__/compound-fixtures");
const { PopoverContent } = await import("@/components/ui/popover");
const { DialogContent } = await import("@/components/ui/dialog");
const { MixSwitcher, renameOutcome } = await import("./mix-switcher");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	getComputedStyle: dom.getComputedStyle.bind(dom),
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
const restore: Array<() => void> = [];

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
	for (const undo of restore.splice(0)) undo();
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

/** Radix portals do not mount in happy-dom: the menu and the dialog render in place. */
function inline(component: unknown) {
	const spy = spyOn(component as { render: (props: { children?: ReactNode }) => ReactNode }, "render")
		.mockImplementation(({ children }) => <div>{children}</div>);
	restore.push(() => spy.mockRestore());
}

const mainTracks = () => ({ overlay: [], audio: [], main: { id: "track-main", name: "Main Track", type: "video" as const, muted: false, hidden: false, elements: [video("wide", 0, 4)] } });

async function open(scenes?: { scenes: TScene[]; activeSceneId: string }) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const markDirty = spyOn(editor.save, "markDirty").mockImplementation(() => {});
	restore.push(() => markDirty.mockRestore());
	const project = buildNewProject({ name: "Mixes" });
	editor.project.setActiveProject({ project: { ...project, settings: { ...project.settings, canvasSize: { width: 1920, height: 1080 } } } });
	editor.scenes.setScenes(scenes ?? { scenes: [{ ...scene("main", mainTracks()), name: "Main cut", isMain: true }], activeSceneId: "main" });
	inline(PopoverContent);
	inline(DialogContent);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><MixSwitcher /></LocaleProvider>); });
	await act(async () => { (dom.document.querySelector("[data-mix-switcher]") as unknown as HTMLButtonElement).click(); });
	return editor;
}
const button = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLButtonElement;
const names = () => EditorCore.getInstance().scenes.getScenes().map(({ name }) => name);

test("the frame menu holds the scenes, then the project's frame rate, frame, background and mode", async () => {
	await open();
	// The menu's content renders in place (its own element is the test's stand-in).
	const menu = dom.document.body;
	expect(menu.querySelector("[data-mix='main']")?.textContent).toContain("Main cut");
	expect(menu.querySelector("[data-mix='main']")?.getAttribute("aria-current")).toBe("true");
	const settings = menu.querySelector("[data-project-settings]")!;
	expect(settings.textContent).toContain("Frame rate");
	expect(settings.textContent).toContain("Aspect ratio");
	expect(settings.textContent).toContain("Background");
	expect(settings.textContent).toContain("Project mode");
});

test("a typed name renames only when it is new: empty or the same keeps it, another scene's is refused", () => {
	const scenes = [scene("main", mainTracks(), { name: "Main cut" }), scene("short", mainTracks(), { name: "Short", isMain: false })];
	expect(renameOutcome({ sceneId: "short", typed: "  ", scenes })).toEqual({ kind: "keep" });
	expect(renameOutcome({ sceneId: "short", typed: " Short ", scenes })).toEqual({ kind: "keep" });
	expect(renameOutcome({ sceneId: "gone", typed: "Hook", scenes })).toEqual({ kind: "keep" });
	expect(renameOutcome({ sceneId: "short", typed: "Main cut", scenes })).toEqual({ kind: "taken", name: "Main cut" });
	expect(renameOutcome({ sceneId: "short", typed: " Hook ", scenes })).toEqual({ kind: "rename", name: "Hook" });
});

test("Rename names the open scene in place, one Undo step, focus back on Rename; an empty name keeps it", async () => {
	const editor = await open();
	await act(async () => { button("[data-mix-rename]").click(); });
	const field = () => dom.document.querySelector("[data-mix-name]") as unknown as HTMLInputElement;
	expect(field().value).toBe("Main cut");
	let pressed: KeyboardEvent | null = null;
	const type = async (value: string, key: string) => {
		await act(async () => {
			const input = field();
			const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!;
			setter.call(input, value);
			input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			pressed = new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as never;
			input.dispatchEvent(pressed as never);
		});
	};
	await type("   ", "Enter");
	expect(names()).toEqual(["Main cut"]);
	expect(field()).toBeNull();
	await act(async () => { button("[data-mix-rename]").click(); });
	await type("Long cut", "Enter");
	expect(names()).toEqual(["Long cut"]);
	expect(field()).toBeNull();
	// Back on the button the rename started from (the field's blur on the way commits nothing more).
	expect(dom.document.activeElement).toBe(button("[data-mix-rename]") as never);
	// The key press ends there: it does not go on to click Rename and open the field again.
	expect(pressed!.defaultPrevented).toBe(true);
	await act(async () => { editor.command.undo(); });
	expect(names()).toEqual(["Main cut"]);
	expect(editor.command.canUndo()).toBe(false);
});

test("a name another scene has is refused with a message", async () => {
	const editor = await open();
	const error = spyOn(toast, "error");
	restore.push(() => error.mockRestore());
	const command = new CopyMixCommand("main", "Short");
	await act(async () => { editor.command.execute({ command }); });
	await act(async () => { await editor.scenes.switchToScene({ sceneId: command.getMixId()! }); });
	await act(async () => { button("[data-mix-rename]").click(); });
	await act(async () => {
		const input = dom.document.querySelector("[data-mix-name]") as unknown as HTMLInputElement;
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "Main cut");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
	});
	expect(names()).toEqual(["Main cut", "Short"]);
	expect(error.mock.calls.at(-1)?.[0]).toBe("Another scene is already named “Main cut”.");
});

test("inside a compound clip the scene holding it cannot be deleted, and the menu says why", async () => {
	const inner = scene("inner", mainTracks(), { name: "Inner", isMain: false, kind: "compound" } as Partial<TScene>);
	const holder = mainTracks();
	holder.overlay = [{ id: "t-c", name: "Compound", type: "video", muted: false, hidden: false, elements: [{ ...video("c", 0, 4), type: "compound", sceneId: "inner" }] }] as never;
	await open({
		scenes: [{ ...scene("main", mainTracks()), name: "Main cut", isMain: true }, scene("short", holder, { name: "Short", isMain: false }), inner],
		activeSceneId: "inner",
	});
	expect(dom.document.querySelector("[data-mix='short']")?.getAttribute("aria-current")).toBe("true");
	expect(button("[data-mix-delete]").disabled).toBe(true);
	expect(dom.document.querySelector("[data-mix-delete-reason]")?.textContent).toBe("Leave the compound clip first to delete this scene.");
});

test("the main scene has no Delete; another one goes after a confirm, and Undo brings it back", async () => {
	const editor = await open();
	expect(button("[data-mix-delete]")).toBeNull();
	const command = new CopyMixCommand("main", "Short");
	await act(async () => { editor.command.execute({ command }); });
	await act(async () => { await editor.scenes.switchToScene({ sceneId: command.getMixId()! }); });
	expect(button("[data-mix-delete]").disabled).toBe(false);
	await act(async () => { button("[data-mix-delete]").click(); });
	expect(dom.document.body.textContent).toContain("Delete the scene “Short”?");
	// The question names and deletes the scene it was asked for, even if another opens meanwhile.
	await act(async () => { await editor.scenes.switchToScene({ sceneId: "main" }); });
	await act(async () => { button("[data-mix-delete-confirm]").click(); });
	expect(names()).toEqual(["Main cut"]);
	expect(editor.scenes.getActiveScene().id).toBe("main");
	await act(async () => { editor.command.undo(); });
	expect(names()).toEqual(["Main cut", "Short"]);
});
