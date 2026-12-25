import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { PANEL_CONFIG } from "@/panels/layout";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { canGetWords, longWithoutWords, LONG_RECORDING_SECONDS, WordsHint, WordsProgress } = await import("./media-words");
const { requestTakeWords, resetTakeWords, useTakeWordsRuns, useTakeWordsStatus } = await import("@/recording/take-words");
const { createPanelStore, editingTimelineSize } = await import("@/editor/panel-store");
const { storageService } = await import("@/services/storage/service");

const asset = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `${id}.mp4`, type: "video", duration: 20 * 60, ...extra });

describe("which media can get words", () => {
	test("audio and video with sound, without words and not getting them now", () => {
		expect(canGetWords(asset("a", { type: "audio" }) as never, undefined)).toBe(true);
		expect(canGetWords(asset("v") as never, undefined)).toBe(true);
		expect(canGetWords(asset("v", { hasAudio: false }) as never, undefined)).toBe(false);
		expect(canGetWords(asset("i", { type: "image" }) as never, undefined)).toBe(false);
		expect(canGetWords(asset("w", { words: [{ text: "hi", start: 0, end: 1 }] }) as never, undefined)).toBe(false);
		expect(canGetWords(asset("t") as never, "transcribing")).toBe(false);
		expect(canGetWords(asset("f") as never, "failed")).toBe(true);
	});

	test("the hint is about recordings of five minutes or more", () => {
		const assets = [asset("long"), asset("short", { duration: LONG_RECORDING_SECONDS - 1 }), asset("edge", { duration: LONG_RECORDING_SECONDS }), asset("coming")];
		expect(longWithoutWords(assets as never[], { coming: "transcribing" }).map((entry) => (entry as { id: string }).id)).toEqual(["long", "edge"]);
	});
});

describe("the Editing timeline height", () => {
	test("Editing projects keep their own height per layout; the shared sizes stay as they were", () => {
		const entries = new Map<string, string>();
		const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
		const store = createPanelStore(() => storage);
		expect(store.getState().editingTimeline).toEqual({});
		// Room for footage on a large screen; on a small laptop half, so the picture and the media stay usable.
		expect(editingTimelineSize(1000)).toBeGreaterThan(PANEL_CONFIG.panels.timeline);
		expect(editingTimelineSize(720)).toBe(PANEL_CONFIG.panels.timeline);
		store.getState().setEditingTimeline({ layout: "classic", size: 66 });
		const restored = createPanelStore(() => storage).getState();
		expect(restored.editingTimeline).toEqual({ classic: 66 });
		expect(restored.panels).toEqual(PANEL_CONFIG.panels);
	});

	test("the editor layout reads and writes the Editing height only for Editing projects", async () => {
		const page = await Bun.file(new URL("../app/editor/[project_id]/page.tsx", import.meta.url)).text();
		expect(page).toContain('e.project.getActiveOrNull()?.metadata.mode === "editing"');
		expect(page).toContain("editingTimeline[layoutKey] ?? editingTimelineSize()");
		expect(page).toContain("setEditingTimeline({ layout: layoutKey, size: timeline })");
	});
});

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	localStorage: dom.localStorage,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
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
	resetTakeWords();
	EditorCore.reset();
});

function openProject(assets: Record<string, unknown>[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-words", name: "Interview", mode: "editing", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [], currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.media.setAssets({ assets: assets as never });
	return editor;
}

async function render(view = <WordsHint />) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{view}</LocaleProvider>); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const button = (text: string) => [...dom.document.querySelectorAll("button")].find((entry) => entry.textContent === text) as unknown as HTMLButtonElement | undefined;

describe("the words hint in the Media tab", () => {
	test("offers to get the words of a long recording; nothing is transcribed until asked; Not now hides it for the project", async () => {
		const posts: string[] = [];
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
			if (init?.method === "POST") {
				posts.push(String(init.body));
				return Response.json({ words: [{ text: "halo", start: 0.1, end: 0.5 }] });
			}
			return Response.json({ available: true });
		}) as never);
		const stored = spyOn(storageService, "setMediaWords").mockImplementation(async () => {});
		try {
			const editor = openProject([asset("interview"), asset("clip", { duration: 30 })]);
			await render();
			expect(dom.document.querySelector("[data-words-hint]")?.textContent).toContain("“interview.mp4” is long and has no words yet.");
			expect(posts).toEqual([]);
			await act(async () => { button("Get words")!.click(); });
			await act(async () => { for (let i = 0; i < 5 && !posts.length; i++) await new Promise((resolve) => setTimeout(resolve, 5)); });
			expect(posts.map((body) => JSON.parse(body))).toEqual([{ projectId: "p-words", mediaId: "interview", name: "interview.mp4" }]);
			await act(async () => { for (let i = 0; i < 20 && !editor.media.getAssets()[0].words; i++) await new Promise((resolve) => setTimeout(resolve, 5)); });
			// With its words, the hint has nothing left to say.
			expect(dom.document.querySelector("[data-words-hint]")).toBeNull();

			await act(async () => { root?.unmount(); });
			openProject([asset("second")]);
			await render();
			await act(async () => { button("Not now")!.click(); });
			expect(dom.document.querySelector("[data-words-hint]")).toBeNull();
			await act(async () => { root?.unmount(); });
			await render();
			expect(dom.document.querySelector("[data-words-hint]")).toBeNull();
		} finally {
			fetchSpy.mockRestore();
			stored.mockRestore();
			useTakeWordsStatus.setState({}, true);
		}
	});

	test("without speech-to-text it points to Setup", async () => {
		dom.localStorage.clear();
		let available = false;
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ available })) as never);
		try {
			openProject([asset("interview", { type: "audio", name: "interview.wav" })]);
			await render();
			expect(dom.document.querySelector("[data-words-hint]")?.textContent).toContain("Set up speech-to-text in Setup");
			expect(dom.document.querySelector('a[href="/?tab=accounts"]')?.textContent).toBe("Open Setup");
			expect(button("Get words")).toBeUndefined();
			// Back from Setup with a key.
			available = true;
			await act(async () => {
				window.dispatchEvent(new dom.Event("focus") as never);
				await new Promise((resolve) => setTimeout(resolve, 5));
			});
			expect(button("Get words")).toBeDefined();
		} finally {
			fetchSpy.mockRestore();
		}
	});
});

describe("words on their way, in the Media tab", () => {
	test("each file of the project shows how far it is, with Cancel; another project's are not shown", async () => {
		const editor = openProject([asset("interview"), asset("clip")]);
		const write = new Map<string, (line: unknown) => void>();
		const fetchImpl = (async (_url: string, init?: RequestInit) => {
			if (!init?.method) return Response.json({ available: true });
			const { mediaId } = JSON.parse(String(init.body));
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					write.set(mediaId, (line) => controller.enqueue(new TextEncoder().encode(JSON.stringify(line) + "\n")));
					init.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted.", "AbortError")));
				},
			});
			return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
		}) as unknown as typeof fetch;
		const deps = { fetchImpl, store: async () => {}, warn: () => {} };
		const asked = [
			requestTakeWords(editor, { projectId: "p-words", mediaId: "interview", name: "interview.mp4" }, deps),
			requestTakeWords(editor, { projectId: "p-words", mediaId: "clip", name: "clip.mp4" }, deps),
			requestTakeWords(editor, { projectId: "p-other", mediaId: "elsewhere", name: "elsewhere.mp4" }, deps),
		];
		for (let i = 0; i < 200 && !write.has("interview"); i++) await new Promise((resolve) => setTimeout(resolve, 1));
		write.get("interview")!({ part: 2, parts: 3 });
		for (let i = 0; i < 200 && useTakeWordsRuns.getState().interview?.part !== 2; i++) await new Promise((resolve) => setTimeout(resolve, 1));

		await render(<WordsProgress />);
		const rows = () => [...dom.document.querySelectorAll("[data-words-progress] li")].map((row) => row.textContent);
		expect(rows()).toEqual(["interview.mp4 · Getting words: part 2 of 3Cancel", "clip.mp4 · Waiting to get wordsCancel"]);
		const cancel = (name: string) => dom.document.querySelector(`button[aria-label="Stop getting the words of ${name}"]`) as unknown as HTMLButtonElement;
		await act(async () => { cancel("clip.mp4").click(); });
		expect(rows()).toEqual(["interview.mp4 · Getting words: part 2 of 3Cancel"]);
		await act(async () => { cancel("interview.mp4").click(); });
		expect(dom.document.querySelector("[data-words-progress]")).toBeNull();
		// Cancelled, not failed: the clip has no mark (the other project's file has started by now).
		expect(useTakeWordsStatus.getState().interview).toBeUndefined();

		// The other project's file comes next; it stopped here only to end the test.
		for (let i = 0; i < 200 && !write.has("elsewhere"); i++) await new Promise((resolve) => setTimeout(resolve, 1));
		await act(async () => { resetTakeWords(); });
		await Promise.all(asked);
	});
});

describe("the media bin offers Get words", () => {
	test("on audio and video, only on request", async () => {
		const source = await Bun.file(new URL("../components/editor/panels/assets/views/assets.tsx", import.meta.url)).text();
		expect(source).toContain("<GetWordsItem ids={idsToDelete} />");
		expect(source).toContain("onClick={() => getMediaWords(editor, targets)}");
		expect(source).toContain("<WordsHint />");
		// The hint never pushes the recording it is about out of sight.
		expect(source.indexOf("<WordsHint />")).toBeGreaterThan(source.indexOf("<MediaItemList"));
		expect(source).toContain("<WordsProgress />");
	});
});
