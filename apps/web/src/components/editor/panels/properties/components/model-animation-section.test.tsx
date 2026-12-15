import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { ModelAnimationFields, animationItem, animationNameOf } = await import("./model-animation-section");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;
// The model's animations, as the three.js code reads them from the file.
let animationNames: string[] = [];

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-main", elementId: "model" }] });
	if (!selected) return null;
	return animationNames.length ? <ModelAnimationFields element={selected.element as never} trackId="t-main" names={animationNames} /> : null;
}

async function render(names: string[], params: Record<string, string | number> = {}) {
	animationNames = names;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const model = { ...video("model", 0, 4), type: "image", params } as never;
	getHost(scenes).tracks.main.elements = [model];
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
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	return editor;
}

const text = () => dom.document.body.textContent ?? "";

beforeAll(() => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else delete (globalThis as Record<string, unknown>)[name];
	}
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

test("a played animation shows which one, what happens after its end, its speed and its start", async () => {
	await render(["Idle", "Run"]);
	expect(dom.document.querySelector("[aria-label='Animation']")).not.toBeNull();
	for (const label of ["File animation", "After its end", "Animation speed", "Start at (s)"]) expect(text()).toContain(label);
});

test("the list names animations by place, so any name works, and stores their names", () => {
	const names = ["Run", "all", ""];
	expect(animationItem(names, "Run")).toBe("animation:0");
	expect(animationItem(names, "all")).toBe("animation:1");
	// No name, or one the file does not have: all of them together.
	expect(animationItem(names, undefined)).toBe("all");
	expect(animationItem(names, "Jump")).toBe("all");
	expect(animationNameOf(names, "animation:1")).toBe("all");
	expect(animationNameOf(names, "all")).toBe("");
});

test("held on one frame, only its start is asked", async () => {
	await render(["Idle", "Run"], { modelAnimationName: "Run", modelAnimation: "still" });
	expect(dom.document.querySelector("[aria-label='Animation']")).not.toBeNull();
	expect(text()).toContain("Start at (s)");
	expect(text()).not.toContain("After its end");
	expect(text()).not.toContain("Animation speed");
});
