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
const { HeldFromVideo } = await import("./held-from-video");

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
let brought: string[];
const show = (like: string | undefined, id = "clip") => act(async () => {
	const element = { id, type: "video", params: like ? { "held.like": like } : {} } as unknown as TimelineElement;
	root.render(<LocaleProvider initialLocale="en"><HeldFromVideo element={element} trackId="t-main" /></LocaleProvider>);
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
	setup();
	brought = [];
	dom.HTMLElement.prototype.scrollIntoView = function (this: { textContent: string }) { brought.push(this.textContent); } as never;
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
});
afterEach(async () => {
	await act(async () => root.unmount());
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

test("the list of videos comes into view when a person chooses it, and not when they pick a clip that has it", async () => {
	await show(undefined);
	expect(dom.document.body.textContent).toBe("");
	await show("walk");
	expect(brought).toEqual([]);
	await show("video");
	expect(brought).toHaveLength(1);
	expect(brought[0]).toContain("Movement of a video");
	// Shown again, or for another clip that has it: the panel stays where the person scrolled it.
	await show("video");
	await show("video", "other");
	await show("walk", "third");
	await show("video", "clip");
	expect(brought).toHaveLength(1);
});
