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
const { TextView } = await import("@/text/components/assets-view");
const { presetCardStyle, textCardStyle } = await import("@/text/preset-card-style");
const { loadDefaultTextPreset, resetDefaultTextPreset } = await import("@/text/default-preset");
const { saveTextPreset } = await import("@/text/presets");
const { DragDropController } = await import("@/timeline/controllers/drag-drop-controller");
const { TimelineDragSource } = await import("@/timeline/drag-source");

let dom: Window;
let root: Root;
let restoreGlobals: () => void;
const realFetch = globalThis.fetch;

const loud: TextStylePreset = { name: "Loud", style: { fontSize: 120, color: "#ff2200", fontWeight: "bold", "background.enabled": true, "background.color": "#000000" } };
const calm: TextStylePreset = { name: "Calm", style: { fontSize: 40, color: "#ddeeff" } };

/** The workspace's presets and default (#6), as the server answers them; what was asked is kept. */
const asked: { method: string; url: string; body?: string }[] = [];
function answer(presets: TextStylePreset[], defaultPreset: TextStylePreset | null) {
	asked.length = 0;
	let list = presets;
	let chosen = defaultPreset;
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		const method = init?.method ?? "GET";
		asked.push({ method, url: String(url), body: init?.body ? String(init.body) : undefined });
		if (String(url).endsWith("/default")) {
			if (method === "PUT") {
				const { name } = JSON.parse(String(init?.body)) as { name: string | null };
				chosen = list.find((preset) => preset.name === name) ?? null;
			}
			return Response.json({ preset: chosen });
		}
		if (method === "POST") {
			const saved = JSON.parse(String(init?.body)) as TextStylePreset;
			list = [...list.filter(({ name }) => name !== saved.name), saved];
			return Response.json(saved);
		}
		return Response.json(list);
	}) as unknown as typeof fetch;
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

function textScene(element: TextElement) {
	const editor = EditorCore.getInstance();
	spyOn(editor.selection, "getSelectedElements").mockReturnValue([]);
	spyOn(editor.scenes, "getActiveScene").mockReturnValue({
		tracks: { main: { id: "main", elements: [] }, overlay: [{ id: "overlay", type: "text", elements: [element] }], audio: [] },
	} as never);
	return spyOn(editor.timeline, "updateElements").mockImplementation(() => undefined);
}
const chips = () => [...dom.document.querySelectorAll("[data-preset-chip]")];
const applied = () => chips().filter((chip) => chip.hasAttribute("data-applied")).map((chip) => chip.getAttribute("data-preset-chip"));

test("saved styles are chips right under the text: one tap styles the text and marks the chip", async () => {
	answer([loud, calm], calm);
	const element = text("title", 0, 4) as TextElement;
	const update = textScene(element);

	await act(async () => root.render(<CaptionProperties element={element} trackId="overlay" presetsOnly />));
	expect(chips().map((chip) => chip.textContent)).toEqual(["Loud", "Calm (default)"]);
	expect(chips()[0].getAttribute("title")).toBe("Apply “Loud” to the selected text");
	expect(applied()).toEqual([]);
	expect(dom.document.querySelector("[role='group']")?.getAttribute("aria-label")).toBe("Text style preset");

	await click(chips()[0]);
	const updates = update.mock.calls.at(-1)?.[0].updates as unknown as { elementId: string; patch: TextElement }[];
	expect(updates.map(({ elementId, patch }) => [elementId, patch.params.fontSize, patch.params.color, patch.params.content])).toEqual([["title", 120, "#ff2200", "title"]]);
	expect(applied()).toEqual(["Loud"]);
	// Another clip: the mark was for the one it was applied to.
	await act(async () => root.render(<CaptionProperties element={text("other", 0, 4) as TextElement} trackId="overlay" presetsOnly />));
	expect(applied()).toEqual([]);
});

test("the default for new text is its own choice: changing it leaves the selected text as it is", async () => {
	answer([loud, calm], calm);
	const element = text("title", 0, 4) as TextElement;
	const update = textScene(element);
	await act(async () => root.render(<CaptionProperties element={element} trackId="overlay" presetsOnly />));
	const select = () => dom.document.querySelector("select[data-default-preset]") as unknown as HTMLSelectElement;
	expect(dom.document.querySelector(`label[for='${select().id}']`)?.textContent).toBe("Default for new text and subtitles");
	expect([...select().options].map((option) => option.textContent)).toEqual(["None (plain text)", "Loud", "Calm"]);
	expect(select().value).toBe("Calm");

	await act(async () => {
		select().value = "Loud";
		select().dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event);
	});
	expect(asked.filter(({ method }) => method === "PUT").map(({ body }) => body)).toEqual([JSON.stringify({ name: "Loud" })]);
	expect(select().value).toBe("Loud");
	expect(chips().map((chip) => chip.textContent)).toEqual(["Loud (default)", "Calm"]);
	expect(update).not.toHaveBeenCalled();
});

test("with no saved style the chips' place says how to make one; a failed read says so instead", async () => {
	answer([], null);
	await act(async () => root.render(<CaptionProperties element={text("title", 0, 4) as TextElement} trackId="overlay" presetsOnly />));
	expect(chips().length).toBe(0);
	expect(dom.document.querySelector("select[data-default-preset]")).toBeNull();
	expect(dom.document.body.textContent).toContain("No saved styles yet: style this text, then save it below.");

	await act(async () => root.unmount());
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
	globalThis.fetch = (async () => new Response("down", { status: 500 })) as unknown as typeof fetch;
	await act(async () => root.render(<CaptionProperties element={text("title", 0, 4) as TextElement} trackId="overlay" presetsOnly />));
	expect(dom.document.body.textContent).toContain("Saved styles could not be read.");
	expect(dom.document.body.textContent).not.toContain("No saved styles yet");
});

test("a card's look is its style: font, colour, weight, and its background only when that is on", () => {
	expect(presetCardStyle({ name: "A", style: { ...loud.style, fontFamily: "Bangers", fontStyle: "italic" } })).toEqual({
		fontFamily: "Bangers", color: "#ff2200", fontWeight: "bold", fontStyle: "italic", backgroundColor: "#000000",
	});
	expect(presetCardStyle({ name: "B", style: { fontWeight: 700, "background.enabled": false, "background.color": "#000000" } })).toEqual({
		fontFamily: undefined, color: "#ffffff", fontWeight: 700, fontStyle: undefined, backgroundColor: undefined,
	});
});

test("a style in 3D has a thickness and a 3D mark on its card and its chip; a flat one neither", async () => {
	const deep: TextStylePreset = { name: "Deep", style: { color: "#ffcc00", "background.enabled": true, "background.color": "#000000", "text3d.enabled": true, "text3d.sideColor": "#884400" } };
	expect(textCardStyle(loud)).toEqual(presetCardStyle(loud));
	expect(textCardStyle(deep).textShadow).toContain("#884400");
	expect(textCardStyle(deep).backgroundColor).toBeUndefined();
	const marked = (attribute: string) => [...dom.document.querySelectorAll(`[${attribute}]`)].filter((node) => node.querySelector("[data-3d-badge]")).map((node) => node.getAttribute(attribute));
	answer([loud, deep], null);
	await act(async () => root.render(<TextView />));
	expect(marked("data-text-preset-card")).toEqual(["Deep"]);
	const element = text("title", 0, 4) as TextElement;
	textScene(element);
	await act(async () => root.render(<CaptionProperties element={element} trackId="overlay" presetsOnly />));
	expect(marked("data-preset-chip")).toEqual(["Deep"]);
});

test("the Text tab shows a card per saved style after Default text and 3D text; its + adds text in that style", async () => {
	answer([loud], calm);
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
	expect(cards.length).toBe(3);
	// Each card's + is named after its style.
	const plus = card?.parentElement?.querySelector("button");
	expect(plus?.getAttribute("aria-label")).toBe("Add text in “Loud”");

	await click(plus);
	expect(inserted.map(({ params }) => [params.content, params.fontSize, params.color])).toEqual([["Default text", 120, "#ff2200"]]);
	// Default text takes the default style.
	await click(cards[0].querySelector("button"));
	expect([inserted[1].params.fontSize, inserted[1].params.color]).toEqual([40, "#ddeeff"]);
	expect(Object.keys(inserted[1].params).filter((key) => /^(text3d|rotation)/.test(key))).toEqual([]);
	// 3D text too, with a depth, a turn and sides that go with its color.
	expect(cards[1].querySelector("button")?.getAttribute("aria-label")).toBe("Add 3D text");
	await click(cards[1].querySelector("button"));
	expect(inserted[2].params).toMatchObject({ content: "3D text", color: "#ddeeff", "text3d.enabled": true, "text3d.depth": 30, rotationY: 26 });
});

test("a double click anywhere on a card adds it too; on its + the two clicks add, and nothing more", async () => {
	answer([loud], null);
	const editor = EditorCore.getInstance();
	spyOn(editor.playback, "getCurrentTime").mockReturnValue(0 as never);
	spyOn(editor.scenes, "getActiveScene").mockReturnValue({ id: "main" } as never);
	const insert = spyOn(editor.timeline, "insertElement").mockImplementation(() => undefined as never);
	await act(async () => root.render(<TextView />));
	const picture = dom.document.querySelector("[data-text-preset-card='Loud']")!;
	const card = picture.parentElement!;
	const doubleClick = (target: unknown) => act(async () => {
		(target as HTMLElement).dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as unknown as Event);
	});
	await click(picture);
	expect(insert).not.toHaveBeenCalled();
	await doubleClick(picture);
	expect(insert.mock.calls.map(([{ element }]) => (element as TextElement).params.fontSize)).toEqual([120]);
	await doubleClick(card.querySelector("button"));
	expect(insert).toHaveBeenCalledTimes(1);
});

test("a style saved while the Text tab is open gets its card", async () => {
	answer([loud], null);
	await act(async () => root.render(<TextView />));
	expect([...dom.document.querySelectorAll("[data-text-preset-card]")].map((card) => card.getAttribute("data-text-preset-card"))).toEqual(["Loud"]);
	await act(async () => saveTextPreset(calm));
	expect([...dom.document.querySelectorAll("[data-text-preset-card]")].map((card) => card.getAttribute("data-text-preset-card"))).toEqual(["Loud", "Calm"]);
});

test("text dragged from a style's card lands in that style; Default text in the default style", async () => {
	answer([loud, calm], calm);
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

	// Default text dragged in: the default style, when one is set.
	await loadDefaultTextPreset();
	dragSource.begin({ dataTransfer, dragData: { id: "temp-text-id", type: "text", name: "Text", content: "Plain" } });
	controller.onDragOver(at);
	controller.onDrop(at);
	expect(dropped.slice(1).map(({ params }) => [params.content, params.fontSize, params.color])).toEqual([["Plain", 40, "#ddeeff"]]);

	// 3D text dragged in: the default style, in 3D.
	dragSource.begin({ dataTransfer, dragData: { id: "temp-text-id", type: "text", name: "Text", content: "Deep", solid: true } });
	controller.onDragOver(at);
	controller.onDrop(at);
	expect(dropped[2].params).toMatchObject({ content: "Deep", color: "#ddeeff", "text3d.enabled": true, rotationY: 26 });
});
