import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { VideoElement } from "@/timeline";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
mock.module("@/services/renderer/effect-preview", () => ({
	effectPreviewService: { renderPreview: () => {}, onPreviewImageReady: () => () => {} },
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { effectsRegistry } = await import("@/effects");
const { EffectsView } = await import("./assets-view");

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
let editor: ReturnType<typeof EditorCore.getInstance>;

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
	await act(async () => { root.unmount(); });
	EditorCore.reset();
});

async function show() {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [video("a", 0, 4), video("b", 4, 4)];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><EffectsView /></LocaleProvider>); });
}
const blurIndex = () => effectsRegistry.getAll().findIndex((effect) => effect.type === "blur");
const blurPlus = (label: string) => {
	const buttons = [...dom.document.querySelectorAll(`button[aria-label='${label}']`)] as unknown as HTMLButtonElement[];
	expect(buttons.length).toBe(effectsRegistry.getAll().length);
	return buttons[blurIndex()];
};
const click = (button: HTMLButtonElement) =>
	act(async () => { button.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as never); });
const clipEffects = () => editor.scenes.getActiveScene().tracks.main.elements
	.map((element) => ((element as VideoElement).effects ?? []).map((effect) => effect.type));
const effectTracks = () => editor.scenes.getActiveScene().tracks.overlay.filter((track) => track.type === "effect");

test("the plus on an effect adds it to the selected clip, not as an effect track", async () => {
	await show();
	await act(async () => { editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "a" }] }); });
	await click(blurPlus("Add to the selected clip"));
	expect(clipEffects()).toEqual([["blur"], []]);
	expect(effectTracks()).toEqual([]);
	editor.command.undo();
	expect(clipEffects()).toEqual([[], []]);
});

test("with several clips selected each gets the effect in one Undo step", async () => {
	await show();
	await act(async () => {
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "a" }, { trackId: "t-main", elementId: "b" }] });
	});
	await click(blurPlus("Add to the 2 selected clips"));
	expect(clipEffects()).toEqual([["blur"], ["blur"]]);
	editor.command.undo();
	expect(clipEffects()).toEqual([[], []]);
	editor.command.redo();
	expect(clipEffects()).toEqual([["blur"], ["blur"]]);
});

test("with nothing selected the plus still adds an effect clip on an effect track", async () => {
	await show();
	await click(blurPlus("Add to timeline"));
	expect(clipEffects()).toEqual([[], []]);
	expect(effectTracks().map((track) => track.elements.length)).toEqual([1]);
});

test("a green screen goes on a video or image clip; without one it says so and adds no layer", async () => {
	const { toast } = await import("sonner");
	const info = spyOn(toast, "info").mockImplementation(() => "");
	try {
		await show();
		const plus = () => [...dom.document.querySelectorAll("button[aria-label^='Add to']")][effectsRegistry.getAll().findIndex((effect) => effect.type === "green-screen")] as unknown as HTMLButtonElement;
		await click(plus());
		expect(effectTracks()).toEqual([]);
		expect(clipEffects()).toEqual([[], []]);
		expect(info.mock.calls).toEqual([["Green screen goes on a video or image clip. Select one first, or drop the effect on it."]]);
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		info.mockRestore();
	}
});
