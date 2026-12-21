import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TrackName } = await import("./index");
const { TAB_KEYS } = await import("@/components/editor/panels/assets/assets-panel-store");

function open() {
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
const trackName = (id: string) => [...EditorCore.getInstance().scenes.getActiveScene().tracks.overlay, EditorCore.getInstance().scenes.getActiveScene().tracks.main].find((track) => track.id === id)?.name;

describe("renaming a track", () => {
	test("is one Undo step; an empty or unchanged name changes nothing", () => {
		const editor = open();
		editor.timeline.renameTrack({ trackId: "t-text", name: "  Captions  " });
		expect(trackName("t-text")).toBe("Captions");
		editor.command.undo();
		expect(trackName("t-text")).toBe("Text");
		editor.timeline.renameTrack({ trackId: "t-text", name: "   " });
		editor.timeline.renameTrack({ trackId: "t-text", name: "Text" });
		expect(trackName("t-text")).toBe("Text");
		expect(editor.command.canUndo()).toBe(false);
		EditorCore.reset();
	});
});

describe("the left rail", () => {
	test("shows only tabs with content: no placeholder Adjustment", () => {
		expect([...TAB_KEYS]).toEqual(["brief", "media", "candidates", "sounds", "text", "templates", "stickers", "effects", "transitions", "captions"]);
	});
});

describe("the editor header", () => {
	test("has no feedback button (it needs a database local bopcut does not run) and no layout toggle (it is under the player)", async () => {
		const header = await Bun.file(new URL("../../components/editor/editor-header.tsx", import.meta.url)).text();
		expect(header).not.toContain("<FeedbackPopover");
		// Feedback goes to the hosted feedback form instead (in a dialog), which needs nothing local.
		expect(header).toContain("<FeedbackButton />");
		expect(header).not.toContain("setLayout");
		expect(header).not.toContain("PanelRight");
	});

	test("keeps the editor's own settings in one app menu, and Report a problem in the feedback dialog", async () => {
		const header = await Bun.file(new URL("../../components/editor/editor-header.tsx", import.meta.url)).text();
		expect(header).toContain("<AppMenu />");
		for (const moved of ["<LanguageSwitch", "<ThemeToggle", "<EditorStyleSwitch", "editor.reportProblem"]) expect(header).not.toContain(moved);
		const menu = await Bun.file(new URL("../../components/editor/app-menu.tsx", import.meta.url)).text();
		for (const part of ["data-editor-style-switch", "data-language-switch", "data-theme-switch", "<ScrubbingItems />", "disabled={isExportRunning}", "!isPhone &&"]) {
			expect(menu).toContain(part);
		}
		// Smooth scrubbing is the browser's, not the project's: it left the project Settings tab.
		const settings = await Bun.file(new URL("../../components/editor/panels/assets/views/settings/index.tsx", import.meta.url)).text();
		expect(settings).not.toContain("ProxySettings");
	});

	test("the track header column shows each track's name", async () => {
		const timeline = await Bun.file(new URL("./index.tsx", import.meta.url)).text();
		expect(timeline).toContain("<TrackName");
	});
});

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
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
});

describe("a track's name in the header", () => {
	test("shows the name; double-click opens it for typing; Enter renames, Escape keeps it", async () => {
		const renamed: string[] = [];
		const { createRoot } = await import("react-dom/client");
		root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><TrackName name="VO" onRename={(name) => renamed.push(name)} /></LocaleProvider>); });
		const button = () => dom.document.querySelector("button")!;
		expect(button().textContent).toBe("VO");
		const type = async (value: string, key: string) => {
			await act(async () => { button().dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as never); });
			const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
			await act(async () => {
				Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
				input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			});
			await act(async () => { input.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true }) as never); });
		};
		await type("Voice-over", "Escape");
		expect(renamed).toEqual([]);
		await type("Voice-over", "Enter");
		expect(renamed).toEqual(["Voice-over"]);
	});

	test("the main track's default name shows in the interface language; kept as shown, the saved name stays", async () => {
		const renamed: string[] = [];
		const { createRoot } = await import("react-dom/client");
		root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		await act(async () => { root?.render(<LocaleProvider initialLocale="id"><TrackName name="Main Track" onRename={(name) => renamed.push(name)} /></LocaleProvider>); });
		const button = () => dom.document.querySelector("button")!;
		expect(button().textContent).toBe("Utama");
		expect(button().getAttribute("aria-label")).toBe("Trek Utama: klik dua kali untuk mengganti nama");
		await act(async () => { button().dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as never); });
		const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
		expect(input.value).toBe("Utama");
		await act(async () => { input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never); });
		expect(renamed).toEqual([]);
		// A name the user gave is shown as written.
		await act(async () => { root?.render(<LocaleProvider initialLocale="id"><TrackName name="Main" onRename={() => {}} /></LocaleProvider>); });
		expect(button().textContent).toBe("Main");
	});

	test("a new track's default name shows in the interface language too (#1326)", async () => {
		const renamed: string[] = [];
		const { createRoot } = await import("react-dom/client");
		root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		const show = async (name: string) => {
			await act(async () => { root?.render(<LocaleProvider initialLocale="id"><TrackName name={name} onRename={(next) => renamed.push(next)} /></LocaleProvider>); });
		};
		const button = () => dom.document.querySelector("button")!;
		await show("Video track");
		expect(button().textContent).toBe("Video");
		await show("Text track");
		expect(button().textContent).toBe("Teks");
		await show("Effect track");
		expect(button().textContent).toBe("Efek");
		// The lanes a transition's parts are put on.
		await show("Transition flashes");
		expect(button().textContent).toBe("Transisi");
		// Kept as shown, the saved name stays.
		await show("Audio track");
		await act(async () => { button().dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as never); });
		const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
		expect(input.value).toBe("Audio");
		await act(async () => { input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never); });
		expect(renamed).toEqual([]);
	});
});
