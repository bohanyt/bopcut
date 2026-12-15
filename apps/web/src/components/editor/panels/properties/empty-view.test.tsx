import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildNewProject } = await import("@/project/create");
const { scene, video } = await import("@/timeline/__tests__/compound-fixtures");
const { EmptyView, ProjectFrameSummary } = await import("./empty-view");
const { returnMixMenuFocus, useMixMenu } = await import("@/components/editor/mix-switcher");
const { EmptyTimelineHint } = await import("@/timeline/components");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	useMixMenu.setState({ open: false, returnTo: null });
	EditorCore.reset();
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

const render = (node: ReactNode, locale: "en" | "id" = "en") => renderToStaticMarkup(<LocaleProvider initialLocale={locale}>{node}</LocaleProvider>);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const tracks = (elements = [video("clip", 0, 12.4)]) => ({
	overlay: [],
	main: { id: "main-track", name: "Main Track", type: "video" as const, muted: false, hidden: false, elements },
	audio: [],
});

function editorWith(canvasSize: { width: number; height: number }, elements = [video("clip", 0, 12.4)]) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const project = buildNewProject({ name: "Short" });
	editor.project.setActiveProject({ project: { ...project, settings: { ...project.settings, canvasSize } } });
	editor.scenes.setScenes({ scenes: [{ ...scene("main", tracks(elements)), isMain: true }], activeSceneId: "main" });
	return editor;
}

test("with nothing selected, Properties shows the project's frame and length (#1737)", () => {
	editorWith({ width: 1080, height: 1920 });
	const markup = render(<EmptyView><ProjectFrameSummary /></EmptyView>);
	expect(text(markup)).toContain("Frame 9:16 · 1080 × 1920 · 30 fps");
	expect(text(markup)).toContain("Length 0:12");
	expect(text(markup)).toContain("Change frame");
	expect(text(render(<ProjectFrameSummary />, "id"))).toContain("Durasi 0:12");
	EditorCore.reset();
	// A frame with no short ratio is said once.
	editorWith({ width: 1279, height: 720 }, []);
	// An empty timeline is 0:00 long, not the 0:00.1 a very short media take shows.
	expect(text(render(<ProjectFrameSummary />))).toContain("Frame 1279 × 720 · 30 fps Length 0:00 Change frame");
});

test("Change frame opens the frame menu beside the project name", async () => {
	editorWith({ width: 1080, height: 1920 });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><ProjectFrameSummary /></LocaleProvider>); });
	const button = [...dom.document.querySelectorAll("button")].find((node) => node.textContent === "Change frame") as unknown as HTMLButtonElement;
	await act(async () => { button.click(); });
	expect(useMixMenu.getState().open).toBe(true);
	// When the menu closes, focus comes back to Change frame (on a phone, the header would close the sheet).
	useMixMenu.setState({ open: false });
	const close = new dom.Event("focusout", { cancelable: true }) as unknown as Event;
	returnMixMenuFocus(close);
	expect(close.defaultPrevented).toBe(true);
	expect(dom.document.activeElement).toBe(button as never);
	expect(useMixMenu.getState().returnTo).toBeNull();
	// Opened from its own button, the menu leaves focus to Radix.
	const own = new dom.Event("focusout", { cancelable: true }) as unknown as Event;
	returnMixMenuFocus(own);
	expect(own.defaultPrevented).toBe(false);
});

test("an empty timeline says what to do next, not while something is dragged over it or once it has a clip", () => {
	const empty = [tracks([]).main];
	expect(text(render(<EmptyTimelineHint tracks={empty} hidden={false} top={40} />))).toBe("Drop a video here, or find a moment in a recording.");
	expect(text(render(<EmptyTimelineHint tracks={empty} hidden={false} top={40} />, "id"))).toBe("Taruh video di sini, atau cari momen di rekaman.");
	expect(render(<EmptyTimelineHint tracks={empty} hidden top={40} />)).toBe("");
	expect(render(<EmptyTimelineHint tracks={[tracks().main]} hidden={false} top={40} />)).toBe("");
});
