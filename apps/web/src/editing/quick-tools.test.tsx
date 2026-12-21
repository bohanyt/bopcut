import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MediaAsset } from "@/media/types";
import type { TimelineElement } from "@/timeline";
import { audio, fixture, rect, text, video } from "@/timeline/__tests__/compound-fixtures";
import { clipKind, quickToolsFor } from "./quick-tools";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { ClipToolStrip, QuickToolsBar } = await import("./components/quick-tools");
const { useAssetsPanelStore } = await import("@/components/editor/panels/assets/assets-panel-store");
const { usePropertiesStore } = await import("@/components/editor/panels/properties/stores/properties-store");
const { usePhoneSheet } = await import("@/components/editor/phone-sheet");
const { useTightenPausesRequest } = await import("./components/tighten-pauses-dialog");
const { useNormalizing } = await import("./normalize-loudness");
const { buildTemplate } = await import("@/templates/build");
const { BUILT_IN_TEMPLATES } = await import("@/templates/built-in");
const { useTemplateFocus } = await import("@/templates/focus");
// The panels' stores as the editor starts, put back after each test: the tools change their tabs.
const startingAssets = useAssetsPanelStore.getState();
const startingProperties = usePropertiesStore.getState();

const recording = (words?: MediaAsset["words"]) => ({ id: "rec", name: "Take", type: "audio", words }) as MediaAsset;
const footage = (extra: Partial<MediaAsset> = {}) => ({ id: "cam", name: "Cam", type: "video", ...extra }) as MediaAsset;
const said = [{ text: "halo", start: 0, end: 0.4 }];
const library = { ...audio("lib", 0, 2), sourceType: "library", sourceUrl: "/x.mp3" } as unknown as TimelineElement;

describe("which quick tools a clip gets (#1728)", () => {
	test("a recording with speech, a song, and one whose words were not read", () => {
		const take = audio("take", 0, 4);
		expect(clipKind(take, recording(said))).toBe("talking");
		expect(quickToolsFor({ element: take, asset: recording(said), locked: false })).toEqual(["tightenPauses", "cleanVoice", "makeCaptions"]);
		expect(clipKind(library, null)).toBe("music");
		expect(quickToolsFor({ element: library, asset: null, locked: false })).toEqual(["lowerMusic", "fade"]);
		// Read, and no speech heard: music.
		expect(quickToolsFor({ element: take, asset: recording([]), locked: false })).toEqual(["lowerMusic", "beats", "fade"]);
		// Not read yet: it could be either.
		expect(clipKind(take, recording())).toBe("sound");
		expect(quickToolsFor({ element: take, asset: recording(), locked: false })).toEqual(["tightenPauses", "cleanVoice", "lowerMusic", "beats", "fade", "makeCaptions"]);
	});

	test("a talking video, a muted or silent one, text, and the rest", () => {
		const cam = video("cam", 0, 4);
		expect(quickToolsFor({ element: cam, asset: footage(), locked: false })).toEqual(["followFace", "cleanVoice", "makeCaptions"]);
		// Its sound separated or off, or a file without any: the picture's tools.
		const muted = { ...cam, isSourceAudioEnabled: false } as TimelineElement;
		expect(quickToolsFor({ element: muted, asset: footage(), locked: false })).toEqual(["followFace", "animation"]);
		expect(quickToolsFor({ element: cam, asset: footage({ hasAudio: false }), locked: false })).toEqual(["followFace", "animation"]);
		expect(quickToolsFor({ element: text("title", 0, 2), asset: null, locked: false })).toEqual(["style", "animation"]);
		expect(quickToolsFor({ element: rect("box", 0, 2), asset: null, locked: false })).toEqual([]);
		// A template with words to fill in.
		expect(quickToolsFor({ element: rect("box", 0, 2), asset: null, locked: false, fillsIn: true })).toEqual(["editText"]);
		// Over a video, what can be drawn on it can follow a point in it.
		for (const element of [text("title", 0, 2), rect("box", 0, 2)]) expect(quickToolsFor({ element, asset: null, locked: false, overVideo: true }).at(-1)).toBe("followPoint");
		expect(quickToolsFor({ element: { ...text("line", 0, 2), caption: {} } as unknown as TimelineElement, asset: null, locked: false, overVideo: true })).toEqual(["style", "animation"]);
		// A locked clip: none, as each would change it.
		expect(quickToolsFor({ element: cam, asset: footage(), locked: true })).toEqual([]);
	});
});

const dom = new Window({ url: "http://localhost:3000/" });
let phone = false;
Object.defineProperty(dom, "matchMedia", {
	configurable: true,
	value: () => ({ get matches() { return phone; }, addEventListener: () => {}, removeEventListener: () => {} }),
});
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLButtonElement: dom.HTMLButtonElement,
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
	phone = false;
	usePhoneSheet.setState({ sheet: null });
	useTightenPausesRequest.setState({ takes: null });
	useNormalizing.setState({ running: false });
	useAssetsPanelStore.setState(startingAssets, true);
	usePropertiesStore.setState(startingProperties, true);
	EditorCore.reset();
});

/** The fixture open, with a take of speech on the audio track and a talking video on Main. */
function openEditor() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p1", name: "Part 3", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [
		{ id: "media-music", name: "Take", type: "audio", words: said } as never,
		{ id: "media-bg", name: "Cam", type: "video", hasAudio: true } as never,
	] });
	return editor;
}

async function render(node: React.ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}
const tools = () => [...dom.document.querySelectorAll("[data-quick-tool]")] as unknown as HTMLButtonElement[];
const names = () => tools().map((tool) => tool.getAttribute("data-quick-tool"));
const press = (key: string) =>
	act(async () => {
		(dom.document.activeElement as unknown as HTMLElement | null)?.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true }) as unknown as Event);
	});

describe("quick tools in Properties and on the phone's strip (#1728)", () => {
	test("a labelled toolbar with one tab stop; the arrow keys move along it, and a tool runs as the clip menu's", async () => {
		openEditor();
		await render(<QuickToolsBar clip={{ trackId: "t-music", elementId: "music" }} />);
		const bar = dom.document.querySelector("[role='toolbar']");
		expect(bar?.getAttribute("aria-label")).toBe("Quick tools");
		expect(tools().map((tool) => tool.textContent)).toEqual(["Tighten pauses", "Clean voice", "Make captions…"]);
		expect(tools().map((tool) => tool.tabIndex)).toEqual([0, -1, -1]);
		tools()[0].focus();
		await press("ArrowRight");
		expect(dom.document.activeElement?.getAttribute("data-quick-tool")).toBe("cleanVoice");
		await press("ArrowLeft");
		await press("ArrowLeft");
		expect(dom.document.activeElement?.getAttribute("data-quick-tool")).toBe("makeCaptions");
		expect(tools().map((tool) => tool.tabIndex)).toEqual([-1, -1, 0]);
		await press("Home");
		expect(dom.document.activeElement?.getAttribute("data-quick-tool")).toBe("tightenPauses");

		await act(async () => tools()[0].click());
		expect(useTightenPausesRequest.getState().takes).toEqual([{ trackId: "t-music", elementId: "music" }]);
		await act(async () => tools()[2].click());
		expect(useAssetsPanelStore.getState().activeTab).toBe("captions");
		// Not on a phone: no sheet opens.
		expect(usePhoneSheet.getState().sheet).toBeNull();
	});

	test("text opens its Style and Animation parts; a locked clip shows no tools", async () => {
		const editor = openEditor();
		await render(<QuickToolsBar clip={{ trackId: "t-text", elementId: "title" }} />);
		// It is over a video, so it can follow a point in that.
		expect(names()).toEqual(["style", "animation", "followPoint"]);
		await act(async () => tools()[0].click());
		expect(usePropertiesStore.getState().request).toMatchObject({ elementType: "text", tabId: "text" });
		await act(async () => tools()[1].click());
		expect(usePropertiesStore.getState().request).toMatchObject({ elementType: "text", tabId: "animation" });
		expect(dom.document.querySelector("[data-quick-tools]")).not.toBeNull();
		await act(async () => { editor.timeline.setElementsLocked({ elements: [{ trackId: "t-text", elementId: "title" }], locked: true }); });
		expect(dom.document.querySelector("[data-quick-tools]")).toBeNull();
	});

	test("while a sound job runs, Clean voice stays in the row and keeps its focus but does nothing", async () => {
		openEditor();
		await render(<QuickToolsBar clip={{ trackId: "t-music", elementId: "music" }} />);
		const clean = () => tools().find((tool) => tool.getAttribute("data-quick-tool") === "cleanVoice")!;
		clean().focus();
		await act(async () => { useNormalizing.setState({ running: true }); });
		expect(clean().getAttribute("aria-disabled")).toBe("true");
		expect(clean().disabled).toBe(false);
		expect(dom.document.activeElement).toBe(clean() as never);
		const running = useNormalizing.getState();
		await act(async () => clean().click());
		expect(useNormalizing.getState()).toBe(running);
		// Still on the row's keys.
		await press("ArrowRight");
		expect(dom.document.activeElement?.getAttribute("data-quick-tool")).toBe("makeCaptions");
	});

	test("Follow the face on a hidden clip says to show it", async () => {
		const editor = openEditor();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "bg", patch: { hidden: true } as never }] });
			await render(<QuickToolsBar clip={{ trackId: "t-main", elementId: "bg" }} />);
			await act(async () => tools().find((tool) => tool.getAttribute("data-quick-tool") === "followFace")!.click());
			expect(info).toHaveBeenCalledWith("Show the clip to follow its face.");
		} finally {
			info.mockRestore();
		}
	});

	test("on a phone a selected clip gets Split, Delete and Speed, its tools, then Undo; a panel opens in the sheet", async () => {
		phone = true;
		const editor = openEditor();
		editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
		await render(<ClipToolStrip />);
		expect(dom.document.querySelector("[role='toolbar']")?.getAttribute("aria-label")).toBe("Clip tools");
		expect(names()).toEqual(["split", "delete", "speed", "followFace", "cleanVoice", "makeCaptions", "undo", "redo"]);
		// Each fills the strip's height: 48 px on a touch screen.
		expect(tools()[0].className).toContain("h-full");
		await act(async () => tools()[2].click());
		expect(usePropertiesStore.getState().request).toMatchObject({ elementType: "video", tabId: "speed" });
		expect(usePhoneSheet.getState().sheet).toBe("properties");
		await act(async () => tools()[5].click());
		expect(useAssetsPanelStore.getState().activeTab).toBe("captions");
		expect(usePhoneSheet.getState().sheet).toBe("assets");
		// Two clips: what applies to both.
		await act(async () => {
			editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }, { trackId: "t-text", elementId: "title" }] });
		});
		expect(names()).toEqual(["split", "delete", "undo", "redo"]);
	});

	test("on a phone a template has Edit text: its words open in the sheet with the first one ready to type over", async () => {
		phone = true;
		const editor = openEditor();
		const built = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: { width: 1080, height: 1920 }, locale: "en" });
		let placed!: ReturnType<typeof editor.timeline.addTemplate>;
		await act(async () => {
			placed = editor.timeline.addTemplate({ ...built, startTime: 0 as never });
			editor.selection.setSelectedElements({ elements: [placed] });
		});
		await render(<ClipToolStrip />);
		expect(names()).toEqual(["split", "delete", "editText", "undo", "redo"]);
		expect(tools()[2].textContent).toBe("Edit text");
		await act(async () => tools()[2].click());
		expect(usePropertiesStore.getState().request).toMatchObject({ elementType: "compound", tabId: "compound" });
		expect([usePhoneSheet.getState().sheet, useTemplateFocus.getState().elementId]).toEqual(["properties", placed.elementId]);
		useTemplateFocus.setState({ elementId: null });
		// In Properties the words are in front of the person already; a plain compound clip has none.
		await act(async () => { root?.unmount(); });
		await render(<QuickToolsBar clip={placed} />);
		expect(names()).toEqual([]);
	});
});
