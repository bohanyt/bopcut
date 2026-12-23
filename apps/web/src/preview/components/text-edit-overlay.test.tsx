import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { makeCaption } from "@/text/caption";
import { resetTextMeasurementContext } from "@/text/measure-element";
import type { TextElement } from "@/timeline";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { PreviewViewportProvider } = await import("./preview-viewport");
const { TextEditOverlay } = await import("./text-edit-overlay");

const dom = new Window();
/** Every letter is 10 px wide. */
class TenPixelCanvas {
	getContext() {
		return {
			font: "", textBaseline: "", textAlign: "", letterSpacing: "0px", save() {}, restore() {},
			measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10 }),
		};
	}
}
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, OffscreenCanvas: TenPixelCanvas, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;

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
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

/** The field over a text, and where it is put: the canvas's middle is 0, and a canvas pixel is a screen pixel. */
async function field({ params, caption = false, content = "one two three four", onCommit = () => {} }: { params?: TextElement["params"]; caption?: boolean; content?: string; onCommit?: () => void }) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const element = {
		id: "c", name: "C", type: "text", startTime: 0, duration: 4 * TICKS_PER_SECOND, trimStart: 0, trimEnd: 0,
		...(caption && { caption: makeCaption(content, 4) }),
		params: { content, fontFamily: "Inter", fontSize: 15, textAlign: "center", ...params },
	} as unknown as TextElement;
	const viewport = { getDisplayScale: () => ({ x: 1, y: 1 }), positionToOverlay: ({ positionX, positionY }: { positionX: number; positionY: number }) => ({ x: positionX, y: positionY }) };
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root.render(
			<LocaleProvider initialLocale="en">
				<PreviewViewportProvider value={viewport as never}><TextEditOverlay element={element} onPreview={() => {}} onCommit={onCommit} /></PreviewViewportProvider>
			</LocaleProvider>,
		);
	});
	const box = dom.document.querySelector("[contenteditable]") as unknown as HTMLElement;
	return { box, style: box.style, left: box.parentElement?.style.left };
}

test("a caption's field wraps at the caption's limit, as it is drawn", async () => {
	const { style, left } = await field({ caption: true, params: { "caption.maxWidth": 100, "caption.wordSpacing": 0.2 } });
	expect([style.whiteSpace, style.width, style.wordSpacing, left]).toEqual(["pre-wrap", "101px", "0.2em", "0px"]);
	// A word wider than the limit is not broken.
	expect([style.overflowWrap, style.wordBreak]).toEqual(["normal", "keep-all"]);
});

test("Escape in the field keeps the typed text; one meant for an input method's window does nothing", async () => {
	let kept = 0;
	const { box } = await field({ onCommit: () => { kept += 1; } });
	const press = (isComposing: boolean) => {
		const event = new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		Object.defineProperty(event, "isComposing", { value: isComposing });
		box.dispatchEvent(event as never);
		return [kept, event.defaultPrevented];
	};
	expect([press(true), press(false)]).toEqual([[0, false], [1, true]]);
});

test("an aligned caption's field starts where its lines do", async () => {
	expect((await field({ caption: true, params: { "caption.maxWidth": 100, textAlign: "left" } })).left).toBe("50px");
});

test("a caption without a limit, and a plain text, stay on one line", async () => {
	expect((await field({ caption: true })).style.whiteSpace).toBe("pre");
	await act(async () => { root.unmount(); });
	const plain = await field({ params: { textAlign: "left" } });
	expect([plain.style.whiteSpace, plain.style.width, plain.style.wordSpacing, plain.left]).toEqual(["pre", "max-content", "", "90px"]);
});
