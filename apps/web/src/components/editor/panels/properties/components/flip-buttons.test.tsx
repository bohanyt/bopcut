import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import type { TimelineElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { FlipButtons } = await import("./flip-buttons");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
const scale = (id: string) => {
	const { tracks } = EditorCore.getInstance().scenes.getActiveScene();
	const clip = [tracks.main, ...tracks.overlay].flatMap((track): TimelineElement[] => track.elements).find((element) => element.id === id)!;
	return [clip.params["transform.scaleX"] ?? 1, clip.params["transform.scaleY"] ?? 1];
};
const click = (label: string) => act(async () => {
	(dom.document.querySelector(`button[aria-label="${label}"]`) as unknown as HTMLElement).click();
});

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
beforeEach(async () => {
	const editor = setup();
	editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }, { trackId: "t-gfx", elementId: "box" }] });
	const { tracks } = editor.scenes.getActiveScene();
	const bg = tracks.main.elements[0];
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><FlipButtons element={bg} trackId="t-main" /></LocaleProvider>); });
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	EditorCore.reset();
});

test("one click mirrors every selected clip, and one Undo brings them all back", async () => {
	await click("Flip left to right");
	expect([scale("bg"), scale("box")]).toEqual([[-1, 1], [-1, 1]]);
	await click("Flip top to bottom");
	expect([scale("bg"), scale("box")]).toEqual([[-1, -1], [-1, -1]]);
	EditorCore.getInstance().command.undo();
	expect([scale("bg"), scale("box")]).toEqual([[-1, 1], [-1, 1]]);
	EditorCore.getInstance().command.undo();
	expect([scale("bg"), scale("box")]).toEqual([[1, 1], [1, 1]]);
});

test("a clip not among the selected ones is mirrored alone", async () => {
	EditorCore.getInstance().selection.setSelectedElements({ elements: [{ trackId: "t-gfx", elementId: "box" }] });
	await click("Flip left to right");
	expect([scale("bg"), scale("box")]).toEqual([[-1, 1], [1, 1]]);
});
