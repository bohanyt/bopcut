import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { TimelineElement } from "@/timeline";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { SourceView } = await import("./source-view");
const { useSourceView } = await import("@/media/source-view");

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLButtonElement: dom.HTMLButtonElement,
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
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
		else Reflect.deleteProperty(globalThis, key);
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	useSourceView.getState().close();
	EditorCore.reset();
});

/** A project with a ten-minute talk in Media (`url` left out: a file the browser cannot play). */
function openEditor({ url = "/media/talk.mp4" }: { url?: string | null } = {}) {
	EditorCore.reset();
	// Another test file of the same run may have left it open.
	useSourceView.getState().close();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p1", name: "Talks", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "talk", name: "Talk", type: "video", duration: 600, ...(url ? { url } : {}) } as never] });
	return editor;
}

async function render() {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><SourceView /></LocaleProvider>); });
}
const view = () => dom.document.querySelector("[data-source-view]");
const button = (name: string) =>
	[...dom.document.querySelectorAll("button")].find((candidate) => candidate.textContent === name) as unknown as HTMLButtonElement | undefined;
const at = (seconds: number) => {
	const video = dom.document.querySelector("video") as unknown as HTMLVideoElement;
	Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: seconds });
};

test("a recording opens over the preview; In, Out and Add put only that part on the timeline (#1726)", async () => {
	const editor = openEditor();
	await render();
	expect(view()).toBeNull();
	await act(async () => { useSourceView.getState().open("talk"); });
	expect(view()?.getAttribute("aria-label")).toBe("Source: Talk");
	expect(dom.document.activeElement).toBe(view() as never);
	expect(view()?.textContent).toContain("Mark In and Out (I and O)");
	expect(button("Add all")?.disabled).toBe(false);

	at(120);
	await act(async () => { button("In")!.click(); });
	at(150);
	await act(async () => { button("Out")!.click(); });
	expect(useSourceView.getState().marks).toEqual({ in: 120, out: 150 });
	expect([button("In 2:00"), button("Out 2:30")].every(Boolean)).toBe(true);
	expect(view()?.querySelector("[data-source-part]")).not.toBeNull();

	const clipsOf = () => {
		const { tracks } = editor.scenes.getActiveScene();
		return [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track): TimelineElement[] => track.elements);
	};
	const before = clipsOf().length;
	await act(async () => { button("Add part")!.click(); });
	const clips = clipsOf();
	expect(clips).toHaveLength(before + 1);
	expect(clips.find((clip) => "mediaId" in clip && clip.mediaId === "talk")).toMatchObject({
		trimStart: 120 * TICKS_PER_SECOND, duration: 30 * TICKS_PER_SECOND, trimEnd: 450 * TICKS_PER_SECOND,
	});
	expect(view()?.querySelector("[role='status']")?.textContent).toBe("Added 2:00–2:30 to the timeline.");
	// Ready for the next part.
	expect(useSourceView.getState().marks).toEqual({ in: null, out: null });

	await act(async () => { (view()!.querySelector("button[aria-label='Back to the timeline']") as unknown as HTMLButtonElement).click(); });
	expect(view()).toBeNull();
	expect(useSourceView.getState().mediaId).toBeNull();
});

test("a file the browser cannot play says so and can still be added whole; a removed one closes the view", async () => {
	const editor = openEditor({ url: null });
	await render();
	await act(async () => { useSourceView.getState().open("talk"); });
	expect(view()?.textContent).toContain("This file cannot play here.");
	expect(button("In")?.disabled).toBe(true);
	expect(button("Add all")?.disabled).toBe(false);
	await act(async () => { editor.media.setAssets({ assets: [] }); });
	expect(view()).toBeNull();
	expect(useSourceView.getState().mediaId).toBeNull();
});
