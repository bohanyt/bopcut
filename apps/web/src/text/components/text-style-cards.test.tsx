import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture, getHost, t, text } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";
import type { TextStylePreset } from "@/text/presets";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { CaptionProperties } = await import("@/text/components/caption-properties");
const { TextView, presetCardStyle } = await import("@/text/components/assets-view");
const { resetDefaultTextPreset } = await import("@/text/default-preset");
const { DragDropController } = await import("@/timeline/controllers/drag-drop-controller");
const { TimelineDragSource } = await import("@/timeline/drag-source");

let dom: Window;
let root: Root;
let restoreGlobals: () => void;
const realFetch = globalThis.fetch;

const loud: TextStylePreset = { name: "Loud", style: { fontSize: 120, color: "#ff2200", fontWeight: "bold", "background.enabled": true, "background.color": "#000000" } };
const calm: TextStylePreset = { name: "Calm", style: { fontSize: 40, color: "#ddeeff" } };

/** The workspace's presets and default (#6), as the server answers them. */
function answer(presets: TextStylePreset[], defaultPreset: TextStylePreset | null) {
	globalThis.fetch = (async (url: string) =>
		String(url).endsWith("/default") ? Response.json({ preset: defaultPreset }) : Response.json(presets)) as unknown as typeof fetch;
}

beforeEach(async () => {
	resetDefaultTextPreset();
	dom = new Window();
	const globals = {
		window: dom,
		document: dom.document,
		navigator: dom.navigator,
		HTMLElement: dom.HTMLElement,
		HTMLInputElement: dom.HTMLInputElement,
		Image: dom.Image,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
});

afterEach(async () => {
	await act(async () => root.unmount());
	await dom.close();
	restoreGlobals();
	globalThis.fetch = realFetch;
	mock.restore();
	resetDefaultTextPreset();
	EditorCore.reset();
});

const click = (element: unknown) =>
	act(async () => {
		(element as unknown as HTMLElement).dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
	});

test("saved styles are chips right under the text: one tap styles the text, marks the chip and names the default switch", async () => {
	answer([loud, calm], calm);
	const element = text("title", 0, 4) as TextElement;
	const editor = EditorCore.getInstance();
	spyOn(editor.selection, "getSelectedElements").mockReturnValue([]);
	spyOn(editor.scenes, "getActiveScene").mockReturnValue({
		tracks: { main: { id: "main", elements: [] }, overlay: [{ id: "overlay", type: "text", elements: [element] }], audio: [] },
	} as never);
	const update = spyOn(editor.timeline, "updateElements").mockImplementation(() => {});

	await act(async () => root.render(<CaptionProperties element={element} trackId="overlay" presetsOnly />));
	const chips = () => [...dom.document.querySelectorAll("[data-preset-chip]")];
	expect(chips().map((chip) => chip.textContent)).toEqual(["Loud", "Calm (default)"]);
	expect(chips().map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
	expect(dom.document.querySelector("[role='group']")?.getAttribute("aria-label")).toBe("Text style preset");
	expect(dom.document.body.textContent).toContain("Default for new text and subtitles");

	await click(chips()[0]);
	const updates = update.mock.calls.at(-1)?.[0].updates as unknown as { elementId: string; patch: TextElement }[];
	expect(updates.map(({ elementId, patch }) => [elementId, patch.params.fontSize, patch.params.color, patch.params.content])).toEqual([["title", 120, "#ff2200", "title"]]);
	expect(chips().map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
	expect(dom.document.body.textContent).toContain("Use “Loud” for new text and subtitles");
	// Another style is the default: the line under the switch says which.
	expect(dom.document.body.textContent).toContain("New text and subtitles use “Calm”");
});

test("with no saved style the chips' place says how to make one", async () => {
	answer([], null);
	await act(async () => root.render(<CaptionProperties element={text("title", 0, 4) as TextElement} trackId="overlay" presetsOnly />));
	expect(dom.document.querySelectorAll("[data-preset-chip]").length).toBe(0);
	expect(dom.document.body.textContent).toContain("No saved styles yet: style this text, then save it below.");
});

test("a card's look is its style: font, colour, weight, and its background only when that is on", () => {
	expect(presetCardStyle({ name: "A", style: { ...loud.style, fontFamily: "Bangers", fontStyle: "italic" } })).toEqual({
		fontFamily: "Bangers", color: "#ff2200", fontWeight: "bold", fontStyle: "italic", backgroundColor: "#000000",
	});
	expect(presetCardStyle({ name: "B", style: { fontWeight: 700, "background.enabled": false, "background.color": "#000000" } })).toEqual({
		fontFamily: undefined, color: undefined, fontWeight: 700, fontStyle: undefined, backgroundColor: undefined,
	});
});

test("the Text tab shows a card per saved style after Default text; its + adds text in that style", async () => {
	answer([loud], null);
	const editor = EditorCore.getInstance();
	spyOn(editor.playback, "getCurrentTime").mockReturnValue(0 as never);
	spyOn(editor.scenes, "getActiveScene").mockReturnValue({ id: "main" } as never);
	const inserted: TextElement[] = [];
	spyOn(editor.timeline, "insertElement").mockImplementation(({ element }) => {
		inserted.push(element as TextElement);
	});

	await act(async () => root.render(<TextView />));
	const card = dom.document.querySelector("[data-text-preset-card='Loud']");
	expect(card?.textContent).toBe("Loud");
	const cards = [...dom.document.querySelectorAll("[data-text-cards] > *")];
	expect(cards.length).toBe(2);

	await click(card?.parentElement?.querySelector("button"));
	expect(inserted.map(({ params }) => [params.content, params.fontSize, params.color])).toEqual([["Default text", 120, "#ff2200"]]);
	// Default text stays plain while no default style is set.
	await click(cards[0].querySelector("button"));
	expect(inserted[1].params.color).not.toBe("#ff2200");
});

test("text dragged from a style's card lands in that style", () => {
	const tracks = getHost(fixture()).tracks;
	const rect = { left: 0, top: 0, width: 1200, height: 400, right: 1200, bottom: 400 };
	const dragSource = new TimelineDragSource();
	const dataTransfer = { types: [], files: [], setData() {} } as unknown as DataTransfer;
	dragSource.begin({ dataTransfer, dragData: { id: "temp-text-id", type: "text", name: "Text", content: "Hi", preset: loud } });
	const dropped: TextElement[] = [];
	const controller = new DragDropController({
		configRef: {
			current: {
				dragSource,
				zoomLevel: 1,
				getContainerEl: () => ({ getBoundingClientRect: () => rect }) as HTMLDivElement,
				getHeaderEl: () => null,
				getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => rect }) as HTMLDivElement,
				getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
				startMediaImport: () => null,
				getSceneId: () => "main",
				getSceneTracks: () => tracks,
				getCurrentPlayheadTime: () => t(0),
				getMediaAssets: () => [],
				importMediaFile: async () => null,
				// A new track and the text in one step, or the text on a track that is there.
				executeCommand: (command) => {
					dropped.push((command as unknown as { commands: { element: TextElement }[] }).commands.at(-1)!.element);
				},
				insertElement: ({ element }) => {
					dropped.push(element as TextElement);
				},
				addClipEffect: () => {},
			},
		},
	});
	const at = { clientX: 300, clientY: 20, preventDefault() {}, dataTransfer } as unknown as React.DragEvent;
	controller.onDragOver(at);
	controller.onDrop(at);
	expect(dropped.map(({ params }) => [params.content, params.fontSize, params.color])).toEqual([["Hi", 120, "#ff2200"]]);
});
