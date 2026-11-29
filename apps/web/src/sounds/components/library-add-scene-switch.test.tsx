import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildDefaultScene } = await import("@/timeline/scenes");
const { SfxLibraryView } = await import("./library-search-view");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	AudioBuffer: class { constructor(public options: unknown) {} },
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const realFetch = globalThis.fetch;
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
	globalThis.fetch = realFetch;
	EditorCore.reset();
});

const seconds = (value: number) => Math.round(value * TICKS_PER_SECOND) as MediaTime;
const sounds = (scene: TScene | undefined) => (scene?.tracks.audio ?? []).flatMap(({ elements }) => elements);

async function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const a = { ...buildDefaultScene({ name: "A", isMain: true }), id: "scene-a" };
	const b = { ...buildDefaultScene({ name: "B", isMain: false }), id: "scene-b" };
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [a, b], currentSceneId: "scene-a",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: "scene-a" });
	const asset = { id: "bruh", type: "audio", name: "Bruh", duration: 1, file: new File([], "bruh.mp3") };
	spyOn(editor.media, "importFile").mockResolvedValue(asset as never);
	spyOn(editor.media, "getAssets").mockReturnValue([asset] as never);

	let release = () => {};
	const gate = new Promise<void>((resolve) => { release = resolve; });
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		if (String(url).startsWith("/api/agent/file")) return new Response(new Blob([new Uint8Array(4)], { type: "audio/mpeg" }));
		const body = JSON.parse(String(init?.body ?? "{}"));
		if (body.kind === "search") return Response.json({ results: [{ source: "myinstants", ref: "bruh", name: "Bruh", tags: [] }], errors: [] });
		await gate;
		return Response.json({ path: "sfx/bruh.mp3", name: "Bruh" });
	}) as typeof fetch;

	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><SfxLibraryView /></LocaleProvider>); });
	const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "bruh");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
	});
	await act(async () => {
		(dom.document.querySelector("form") as unknown as HTMLFormElement).dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as unknown as Event);
	});
	const add = dom.document.querySelector("button[aria-label^='Add Bruh']") as unknown as HTMLElement;
	return { editor, add, release };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

test("a library sound still downloading when another scene opens lands on neither scene", async () => {
	const { editor, add, release } = await setup();
	await act(async () => { add.click(); });
	editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "scene-b" });
	release();
	await settle();
	const scenes = editor.scenes.getScenes();
	expect(sounds(scenes.find(({ id }) => id === "scene-a"))).toHaveLength(0);
	expect(sounds(scenes.find(({ id }) => id === "scene-b"))).toHaveLength(0);
	expect(editor.command.canUndo()).toBe(false);
});

test("without a switch it lands where the playhead was when + was pressed", async () => {
	const { editor, add, release } = await setup();
	// The project is empty, so a seek would stop at 0: the playhead is read from here.
	let now = seconds(2);
	spyOn(editor.playback, "getCurrentTime").mockImplementation(() => now);
	await act(async () => { add.click(); });
	now = seconds(5);
	release();
	await settle();
	const added = sounds(editor.scenes.getActiveScene());
	expect(added).toHaveLength(1);
	expect(added[0].startTime).toBe(seconds(2));
});
