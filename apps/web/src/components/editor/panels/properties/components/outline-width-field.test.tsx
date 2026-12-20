import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture, getHost, t, text } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { ElementParamsTab } = await import("./element-params-tab");
const { OUTLINE_UNITS } = await import("@/text/outline-unit");
const { resetTextMeasurementContext } = await import("@/text/measure-element");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
	// Every letter is 10 wide.
	OffscreenCanvas: class {
		getContext() {
			return { font: "", save() {}, restore() {}, measureText: (words: string) => ({ width: words.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: words.length * 10 }) };
		}
	},
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;
let editor: ReturnType<typeof setup>;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.overlay = [{ id: "text", name: "Text", type: "text", hidden: false, elements: [text("one", 0, 2), text("two", 2, 2)] }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.selection.setSelectedElements({ elements: [{ trackId: "text", elementId: "one" }] });
	editor.playback.seek({ time: t(1) });
	return editor;
}

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const elements = useEditor((e) => e.selection.getSelectedElements());
	const [selected] = editor.timeline.getElementsWithTracks({ elements });
	return selected && <ElementParamsTab element={selected.element} trackId="text" groups={[{ rows: [{ outline: "outer" }] }]} sectionKey="text" />;
}

const button = (name: string) => [...dom.document.querySelectorAll("button")].find((each) => each.textContent === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const clip = () => editor.scenes.getActiveScene().tracks.overlay[0].elements[0];
const widths = () => ["width", "widthPx"].map((key) => clip().params[`stroke.outer.${key}`]);
const shown = () => [dom.document.querySelector("input")!.value, OUTLINE_UNITS.find((unit) => button(unit).getAttribute("aria-pressed") === "true")];
/** Types a number, as a person does: the field takes it when it is left. */
async function enter(value: string) {
	const input = dom.document.querySelector("input")!;
	await act(async () => { input.focus(); });
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
		input.dispatchEvent(new dom.InputEvent("input", { bubbles: true }));
	});
	await act(async () => { input.blur(); });
}
const render = async (params: Record<string, number>) => {
	editor.timeline.updateElements({ updates: [{ trackId: "text", elementId: "one", patch: { params: { ...clip().params, fontSize: 10, ...params } } as never }] });
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
};

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	resetTextMeasurementContext();
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
	resetTextMeasurementContext();
});
beforeEach(async () => {
	editor = setup();
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	EditorCore.reset();
});

test("an outline is one width, in the unit it is drawn in; switching keeps how it looks, in one Undo", async () => {
	await render({ "stroke.outer.width": 0.1 });
	expect(shown()).toEqual(["0.1", "em"]);
	// Letters of size 10 in a frame 1080 high are 120 pixels.
	await press("px");
	expect([widths(), shown()]).toEqual([[0, 12], ["12", "px"]]);
	await press("px");
	await act(async () => { editor.command.undo(); });
	expect([widths()[0], shown()]).toEqual([0.1, ["0.1", "em"]]);
});

test("at 0 pixels an outline from before does not come back in em, and the unit stays", async () => {
	await render({ "stroke.outer.width": 0.1, "stroke.outer.widthPx": 4 });
	expect(shown()).toEqual(["4", "px"]);
	await enter("0");
	expect([widths(), shown()]).toEqual([[0, 0], ["0", "px"]]);
	await enter("6");
	expect([widths(), shown()]).toEqual([[0, 6], ["6", "px"]]);
});

test("without an outline the unit is chosen first", async () => {
	await render({});
	expect(shown()).toEqual(["0", "em"]);
	await press("px");
	expect(shown()).toEqual(["0", "px"]);
	await enter("3");
	expect(widths()).toEqual([0, 3]);
});
