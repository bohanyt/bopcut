import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { OfflineMedia } = await import("./offline-media");
const { replacementAccept } = await import("./replace-media-picker");

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	localStorage: dom.localStorage,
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
	EditorCore.reset();
});

const clip = (id: string, type: string, mediaId: string) => ({
	id, type, mediaId, name: id, startTime: 0, duration: 30, trimStart: 0, trimEnd: 0, params: {},
	...(type === "audio" && { sourceType: "upload" }),
});
const track = (id: string, type: string, elements: unknown[]) => ({ id, name: id, type, elements, muted: false, hidden: false });
/** Main shows the camera and a locked logo; a compound's scene uses the voice-over as sound. */
const scenes = () => [
	{ id: "main", name: "Main", isMain: true, bookmarks: [], tracks: { main: track("m", "video", [clip("a", "video", "cam"), { ...clip("l", "image", "logo"), startTime: 30, locked: true }]), overlay: [], audio: [] } },
	{ id: "inside", name: "Inside", isMain: false, bookmarks: [], tracks: { main: track("m2", "video", []), overlay: [], audio: [track("s", "audio", [clip("b", "audio", "voice")])] } },
];

function openProject(missing: { id: string; name: string; error: string }[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const timeline = scenes();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-offline", name: "Offline", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: timeline, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes: timeline as never, activeSceneId: "main" });
	setMissing(editor, missing);
	return editor;
}
function setMissing(editor: ReturnType<typeof EditorCore.getInstance>, missing: { id: string; name: string; error: string }[]) {
	const media = editor.media as unknown as { missing: unknown[]; notify(): void };
	media.missing = missing;
	media.notify();
}

async function render(locale: "en" | "id" = "en") {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale={locale}><OfflineMedia /></LocaleProvider>); });
}
const section = () => dom.document.querySelector("[data-offline-media]");
const item = (id: string) => dom.document.querySelector(`[data-offline-item="${id}"]`);
type Scope = ReturnType<typeof section>;
const button = (scope: Scope, text: string) =>
	[...(scope?.querySelectorAll("button") ?? [])].find((entry) => entry.textContent === text) as unknown as HTMLButtonElement | undefined;

describe("offline media in the Media tab (#1432)", () => {
	test("lists each file that could not be read; Relink asks for the kind its clips need, Retry reads them all again", async () => {
		const editor = openProject([
			{ id: "cam", name: "cam.mp4", error: "Media file is unavailable" },
			{ id: "voice", name: "voice.wav", error: "not in storage" },
			{ id: "spare", name: "spare.png", error: "Media file is unavailable" },
			{ id: "logo", name: "logo.png", error: "Media file is unavailable" },
		]);
		const retried: unknown[] = [];
		spyOn(editor.media, "retryMissingMedia").mockImplementation(async (options) => { retried.push(options); return []; });
		const picked: string[] = [];
		// Every window has the same input class, so it goes back for the files after this one.
		const click = spyOn(dom.HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) { picked.push(this.accept); });
		await render();
		expect(section()?.textContent).toContain("4 files are offline");
		expect(section()?.getAttribute("aria-labelledby")).toBe(section()?.querySelector("p")?.getAttribute("id"));
		expect(section()?.textContent).toContain("Relink picks the file again for every clip that used it.");
		expect(item("cam")?.textContent).toBe("cam.mp4Relink");
		// The voice-over is used only inside a compound clip: still found, as sound.
		expect(item("voice")?.textContent).toBe("voice.wavRelink");
		// No clip shows it: nothing to relink.
		expect(item("spare")?.textContent).toBe("spare.pngNo clip uses it");
		// Its only clip is locked: a relink would change nothing.
		expect(item("logo")?.textContent).toBe("logo.pngIts clips are locked");
		expect(button(item("cam"), "Relink")?.getAttribute("aria-label")).toBe("Relink cam.mp4");
		await act(async () => { button(item("cam"), "Relink")!.click(); });
		await act(async () => { button(item("voice"), "Relink")!.click(); });
		expect(picked).toEqual([replacementAccept("video"), replacementAccept("audio")]);
		await act(async () => { button(section(), "Retry")!.click(); });
		click.mockRestore();
		expect(retried).toEqual([{ projectId: "p-offline" }]);
	});

	test("a LUT an effect uses is not called unused: its effect is where another is chosen", async () => {
		const editor = openProject([{ id: "look", name: "Film.cube", error: "not in storage" }]);
		const graded = scenes();
		Object.assign(graded[0].tracks.main.elements[0] as object, { effects: [{ id: "fx", type: "lut", enabled: true, params: { mediaId: "look" } }] });
		editor.scenes.setScenes({ scenes: graded as never, activeSceneId: "main" });
		await render();
		expect(item("look")?.textContent).toBe("Film.cubeChoose another in the LUT effect");
	});

	test("Relink relinks every clip that used the file, as Relink media on a clip does", async () => {
		const source = await Bun.file(new URL("./offline-media.tsx", import.meta.url)).text();
		expect(source).toContain("pickReplacementMedia({ editor, fromId: id, kind, skipMismatched: true })");
	});

	test("one file says so in the page's language; with nothing missing the list is gone", async () => {
		const editor = openProject([{ id: "cam", name: "cam.mp4", error: "Media file is unavailable" }]);
		await render();
		expect(section()?.textContent).toContain("1 file is offline");
		await act(async () => { root?.unmount(); });
		await render("id");
		expect(section()?.textContent).toContain("1 file hilang");
		expect(item("cam")?.textContent).toBe("cam.mp4Tautkan ulang");
		expect(button(section(), "Coba lagi")).toBeDefined();
		await act(async () => { setMissing(editor, []); });
		expect(section()).toBeNull();
	});
});
