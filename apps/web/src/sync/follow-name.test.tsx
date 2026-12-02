import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { EditableProjectName } = await import("@/components/editor/editor-header");

function open() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true };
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

describe("a project another tab renamed", () => {
	test("shows its stored name in this tab's header, not over a rename made here meanwhile", async () => {
		const editor = open();
		const { createRoot } = await import("react-dom/client");
		const host = dom.document.createElement("div");
		dom.document.body.appendChild(host);
		root = createRoot(host as never);
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><EditableProjectName /></LocaleProvider>); });
		const input = () => dom.document.querySelector("input[aria-label]") as unknown as HTMLInputElement;
		expect(input().value).toBe("p");
		await act(async () => editor.project.showStoredName({ id: "p", name: "AAA", was: "p" }));
		expect(editor.project.getActive().metadata.name).toBe("AAA");
		expect(input().value).toBe("AAA");
		// An answer to a save that carried "p", when this tab's name is no longer "p": this tab's name stays.
		await act(async () => editor.project.showStoredName({ id: "p", name: "BBB", was: "p" }));
		expect(input().value).toBe("AAA");
		// Another project's name changes nothing here.
		await act(async () => editor.project.showStoredName({ id: "other", name: "X", was: "AAA" }));
		expect(editor.project.getActive().metadata.name).toBe("AAA");
	});

	test("settings another tab changed show here, with no Undo step; not over a change made here meanwhile", () => {
		const editor = open();
		const sent = editor.project.getActive().settings;
		const portrait = { ...sent, canvasSize: { width: 1080, height: 1920 } };
		editor.project.showStoredSettings({ id: "p", settings: JSON.parse(JSON.stringify(portrait)), was: JSON.parse(JSON.stringify(sent)) });
		expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
		expect(editor.command.canUndo()).toBe(false);
		// An answer to a save that carried the old settings, when this tab's settings changed since: they stay.
		editor.project.showStoredSettings({ id: "p", settings: { ...sent, fps: { numerator: 25, denominator: 1 } }, was: sent });
		expect(editor.project.getActive().settings.fps.numerator).toBe(30);
		// A stored background that is missing comes as a new project's.
		editor.project.showStoredSettings({ id: "p", settings: { fps: { numerator: 24, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, was: editor.project.getActive().settings });
		expect(editor.project.getActive().settings).toMatchObject({ fps: { numerator: 24 }, background: { type: "color" } });
	});
});
