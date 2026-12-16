import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildNewProject } = await import("@/project/create");
const { scene } = await import("@/timeline/__tests__/compound-fixtures");
const { ProjectSettings } = await import("./index");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	getComputedStyle: dom.getComputedStyle.bind(dom),
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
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

/** The frame menu of a new project, open on the main scene or on a Mix "cut" without a frame of its own. */
async function openFrameMenu(sceneId: "main" | "cut" = "main") {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const markDirty = spyOn(editor.save, "markDirty").mockImplementation(() => {});
	restore.push(() => markDirty.mockRestore());
	const project = buildNewProject({ name: "Frame" });
	const tracks = { overlay: [], audio: [], main: { id: "track-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] } };
	const scenes = [{ ...scene("main", tracks as never), isMain: true }, { ...scene("cut", tracks as never), name: "cut", isMain: false }];
	editor.project.setActiveProject({ project: { ...project, scenes, currentSceneId: sceneId } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: sceneId });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><ProjectSettings /></LocaleProvider>); });
	return editor;
}
const choose = (label: string) => act(async () => {
	const button = [...dom.document.querySelectorAll("[data-canvas-choice]")].find((item) => item.textContent?.includes(label));
	(button as unknown as HTMLButtonElement).click();
});

test("picking a frame in the menu marks it as chosen, so the first clip keeps it; Undo takes the mark back", async () => {
	const editor = await openFrameMenu();
	expect(editor.project.getActive().settings.canvasSizeChosen).toBeUndefined();
	await choose("9:16");
	expect(editor.project.getActive().settings).toMatchObject({ canvasSize: { width: 1080, height: 1920 }, canvasSizeChosen: true });
	editor.command.undo();
	expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1920, height: 1080 });
	expect(editor.project.getActive().settings.canvasSizeChosen).toBeFalsy();
});

test("picking the frame a new project already has still counts as a choice", async () => {
	const editor = await openFrameMenu();
	await choose("16:9");
	expect(editor.project.getActive().settings).toMatchObject({ canvasSize: { width: 1920, height: 1080 }, canvasSizeChosen: true });
});

test("a frame picked for a Mix is that Mix's own and leaves the project's frame unchosen", async () => {
	const editor = await openFrameMenu("cut");
	await choose("9:16");
	expect(editor.scenes.getScenes().find((item) => item.id === "cut")?.canvasSize).toEqual({ width: 1080, height: 1920 });
	expect(editor.project.getActive().settings.canvasSizeChosen).toBeUndefined();
});
