import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { Canvas, GlobalFonts } from "@napi-rs/canvas";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { resetTextMeasurementContext } from "@/text/measure-element";
import { fixture, text } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { PropertiesPanel } = await import("@/components/editor/panels/properties");
const { usePropertiesStore } = await import("@/components/editor/panels/properties/stores/properties-store");

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";
const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, HTMLTextAreaElement: dom.HTMLTextAreaElement, IS_REACT_ACT_ENVIRONMENT: true, OffscreenCanvas: Canvas,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const realFetch = globalThis.fetch;
let root: Root | null = null;
beforeAll(() => {
	// No saved styles and no default one. The font list is not found: one loaded here would stay for the tests after this file.
	globalThis.fetch = (async (url: string) => {
		const path = String(url);
		return path.includes("font-atlas") ? new Response(null, { status: 404 }) : Response.json(path.endsWith("/default") ? { preset: null } : []);
	}) as unknown as typeof fetch;
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	resetTextMeasurementContext();
});
afterAll(async () => {
	globalThis.fetch = realFetch;
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
	resetTextMeasurementContext();
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	usePropertiesStore.setState({ activeTabPerType: {}, request: null });
	EditorCore.reset();
});

/** The panel with one text clip selected. */
async function open(params: TextElement["params"] = {}, { in3dScene = false, more = {} as Partial<TextElement> } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const made = text("title", 0, 4) as TextElement;
	const clip = { ...made, params: { ...made.params, fontFamily: FONT, content: "GAME OVER", ...params }, ...more };
	const scenes = fixture().map((scene) => (scene.id === "main" ? {
		...scene, ...(in3dScene && { space: "3d" as const }),
		tracks: { ...scene.tracks, overlay: [{ id: "t-text", name: "Text", type: "text" as const, hidden: false, elements: [clip] }] },
	} : scene));
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.selection.setSelectedElements({ elements: [{ trackId: "t-text", elementId: "title" }] });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><PropertiesPanel /></LocaleProvider>); });
	const stored = () => editor.timeline.getElementsWithTracks({ elements: [{ trackId: "t-text", elementId: "title" }] })[0].element as TextElement;
	return { editor, stored, clip };
}
const find = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const click = (selector: string) => act(async () => {
	const button = find(selector);
	if (!button) throw new Error(`no ${selector}`);
	button.click();
});
const SWITCH = "button[role=switch][aria-label='3D text']";
const tabs = () => [...dom.document.querySelectorAll("[data-properties-tabs] button")].map((button) => button.getAttribute("aria-label"));
/** What a part of the list has. */
const inPart = (part: string, selector: string) => [...dom.document.querySelectorAll(`[data-properties-part=${part}] ${selector}`)];
const titles = (part = "text") => inPart(part, "span.text-sm.font-medium").map((node) => node.textContent);
const labels = (part = "text") => ["input", "button[role=switch]", "[role=combobox]"].flatMap((selector) => inPart(part, selector)).map((node) => node.getAttribute("aria-label"));
const names = (selector: string) => [...dom.document.querySelectorAll(`${selector} [data-text-part]`)].map((node) => [node.getAttribute("data-text-part"), node.getAttribute("aria-label")]);

describe("the switch", () => {
	test("makes the text 3D in one undo step, with a look and a turn; off keeps the settings, and on has them again", async () => {
		const { editor, stored, clip } = await open();
		expect(tabs()).toEqual(["Text", "Transform", "Animation", "Masks", "Effects"]);
		expect(find(SWITCH)?.getAttribute("aria-checked")).toBe("false");
		await click(SWITCH);
		expect(stored().params).toMatchObject({ "text3d.enabled": true, "text3d.depth": 30, rotationY: 26 });
		expect(tabs()).toEqual(["Text", "3D text", "Transform", "Animation", "Masks", "Effects"]);
		await act(async () => editor.command.undo());
		expect(stored().params).toEqual(clip.params);
		expect(find(SWITCH)?.getAttribute("aria-checked")).toBe("false");

		await click(SWITCH);
		await click("[data-text-3d-look=gold]");
		expect(find("[data-text-3d-look=gold]")?.getAttribute("aria-pressed")).toBe("true");
		const gold = stored().params;
		await click(SWITCH);
		expect(stored().params).toEqual({ ...gold, "text3d.enabled": false });
		await click(SWITCH);
		expect(stored().params).toEqual(gold);
	});

	test("trying a look that paints the text, then one that does not, brings its own color back", async () => {
		const { stored } = await open({ color: "#33aaff" });
		await click(SWITCH);
		for (const id of ["gold", "chrome"]) {
			await click(`[data-text-3d-look=${id}]`);
			expect(stored().params.color).not.toBe("#33aaff");
		}
		// Also after a look at the 3D tab.
		await click("[data-text-3d-settings]");
		await act(async () => usePropertiesStore.getState().openTab({ elementType: "text", tabId: "text" }));
		await click("[data-text-3d-look=toon]");
		expect(stored().params.color).toBe("#33aaff");
		expect(find("[data-text-3d-look=toon]")?.getAttribute("aria-pressed")).toBe("true");
	});

	test("is not there for a caption", async () => {
		await open({ "text3d.enabled": true }, { more: { caption: { approximate: true, words: [{ text: "GAME", start: 0, end: 1 }, { text: "OVER", start: 1, end: 2 }] } } });
		expect(find(SWITCH)).toBeNull();
		expect(tabs()).not.toContain("3D text");
		expect(titles()).toContain("Outline");
	});

	test("a look is one undo step", async () => {
		const { editor, stored } = await open({ "text3d.enabled": true });
		const before = stored().params;
		await click("[data-text-3d-look=toon]");
		expect(stored().params).toMatchObject({ modelShading: "toon", "text3d.metal": 0 });
		await act(async () => editor.command.undo());
		expect(stored().params).toEqual(before);
	});
});

test("what 3D text does not draw is not offered while it is on, with a line that says so, and is back when it is off", async () => {
	await open();
	for (const title of ["Outline", "Shadow", "Background"]) expect(titles()).toContain(title);
	expect(labels()).toContain("Text Decoration");
	expect(find("[data-text-3d-note]")).toBeNull();
	await click(SWITCH);
	for (const title of ["Outline", "Shadow", "Background"]) expect(titles()).not.toContain(title);
	expect(labels()).not.toContain("Text Decoration");
	expect(labels()).toEqual(expect.arrayContaining(["Font Size", "Letter Spacing"]));
	expect(find("[data-text-3d-note]")?.textContent).toContain("Toon");
	await click(SWITCH);
	expect(titles()).toContain("Outline");
});

describe("the 3D tab", () => {
	const openTab = () => click("[data-text-3d-settings]");

	test("has the shape and the turn first, then the model's groups", async () => {
		await open({ "text3d.enabled": true });
		await openTab();
		expect(usePropertiesStore.getState().activeTabPerType.text).toBe("text3d");
		const shown = inPart("text3d", "label").map((node) => node.textContent);
		expect(shown.slice(0, 10)).toEqual(["Depth", "Edge size", "Side color", "Edge shape", "Shine", "Metal", "Rotation X", "Rotation Y", "Rotation Z", "3D size"]);
		expect(titles("text3d")).toEqual(["3D text", "Shading", "Camera", "Light", "Shadow & background", "Words and letters"]);
		expect(find("[data-scene3d-note]")).toBeNull();
	});

	test("toon shading has an outline, and no shine or metal", async () => {
		await open({ "text3d.enabled": true, modelShading: "toon" });
		await openTab();
		expect(labels("text3d")).toContain("Outline (px)");
		expect(labels("text3d")).not.toContain("Metal");
	});

	test("in a 3D scene it leaves out the camera, light and background, and Transform shows its turns and that it casts a shadow", async () => {
		await open({ "text3d.enabled": true }, { in3dScene: true });
		expect(find("[data-text-3d-note]")?.textContent).toContain("Transform tab");
		await openTab();
		expect(titles("text3d")).toEqual(["3D text", "Shading", "Words and letters"]);
		expect(labels("text3d")).toEqual(expect.arrayContaining(["Rotation Y", "3D size"]));
		expect(find("[data-scene3d-note=modelNote]")).not.toBeNull();
		expect(labels("transform")).toEqual(expect.arrayContaining(["Tilt", "Turn to the side", "Face the camera", "Casts a shadow"]));
		expect(find("button[role=switch][aria-label='Casts a shadow']")?.getAttribute("aria-checked")).toBe("true");
	});

	test("lists the words, and the letters of the one picked, under the numbers they move by", async () => {
		const { stored, editor } = await open({ "text3d.enabled": true, content: "GAME 🏳️‍🌈K" });
		await openTab();
		expect(names("[data-text-words]")).toEqual([["word_1", "Word 1: GAME"], ["word_2", "Word 2: 🏳️‍🌈K"]]);
		expect(find("[data-text-part-name]")?.textContent).toBe("Word 1: GAME");
		await click("[data-text-words] [data-text-part=word_2]");
		expect(names("[data-text-letters]")).toEqual([["word_2", "Whole word"], ["letter_5", "Letter 5: 🏳️‍🌈"], ["letter_6", "Letter 6: K"]]);
		await click("[data-text-part=letter_6]");
		expect(find("[data-text-part-name]")?.textContent).toBe("Letter 6: K");
		expect(labels("text3d")).toEqual(expect.arrayContaining(["Move X", "Move Y", "Move Z", "Scale"]));
		expect(find("[data-text-part-back]")).toBeNull();
		// Its fields are the part's own.
		const toggle = [...dom.document.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Toggle move y keyframe");
		await act(async () => { (toggle as unknown as HTMLElement).click(); });
		expect(Object.keys(stored().animations ?? {})).toEqual(["part.letter_6.positionY"]);
		expect(names("[data-text-words]")[1][1]).toBe("Word 2: 🏳️‍🌈K (moved)");
		await click("[data-text-part-back]");
		expect(Object.keys(stored().animations ?? {})).toEqual([]);
		await act(async () => editor.command.undo());
		expect(Object.keys(stored().animations ?? {})).toEqual(["part.letter_6.positionY"]);
	});

	test("a part the words no longer have breaks nothing, and goes with Put all back", async () => {
		const { stored } = await open({ "text3d.enabled": true, content: "HI", "part.letter_9.positionY": 40, "part.word_4.scale": 2 });
		await openTab();
		expect(names("[data-text-letters]").map(([name]) => name)).toEqual(["word_1", "letter_1", "letter_2"]);
		await click("[data-text-parts-back]");
		expect(stored().params).toMatchObject({ "part.letter_9.positionY": 0, "part.word_4.scale": 1 });
		expect(find("[data-text-parts-back]")).toBeNull();
	});

	test("a text without letters says what to do", async () => {
		await open({ "text3d.enabled": true, content: " " });
		await openTab();
		expect(find("[data-text-part]")).toBeNull();
		expect(dom.document.body.textContent).toContain("Type some words first");
	});
});
