import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { audio, fixture, getHost } from "@/timeline/__tests__/compound-fixtures";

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
const { PitchSection } = await import("./pitch-section");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;
let frames: FrameRequestCallback[] = [];

function setup(params: Record<string, number | string | boolean> = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const voice = audio("voice", 0, 6, 0);
	voice.params = { ...voice.params, ...params };
	getHost(scenes).tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [voice] }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return selected ? <PitchSection element={selected.element} trackId="audio" /> : null;
}

const stored = () => {
	const [selected] = EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return (selected?.element as { params: Record<string, unknown> }).params;
};

async function render(params?: Record<string, number | string | boolean>, before?: (editor: ReturnType<typeof setup>) => void) {
	const editor = setup(params);
	before?.(editor);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	return editor;
}

beforeAll(() => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	const proto = dom.HTMLElement.prototype as unknown as { setPointerCapture: () => void; releasePointerCapture: () => void };
	proto.setPointerCapture = () => {};
	proto.releasePointerCapture = () => {};
});
afterAll(async () => {
	await dom.close();
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else delete (globalThis as Record<string, unknown>)[name];
	}
});
beforeEach(() => {
	frames = [];
	globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => frames.push(callback)) as never;
	globalThis.cancelAnimationFrame = () => {};
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	delete (globalThis as Record<string, unknown>).IntersectionObserver;
	EditorCore.reset();
});

const button = (preset: string) => dom.document.querySelector(`[data-pitch-preset='${preset}']`) as unknown as HTMLButtonElement;

test("a ready-made voice is one click and one Undo step; clicked again the voice is its own", async () => {
	const editor = await render();
	await act(async () => { button("chipmunk").click(); });
	expect(stored().pitch).toBe(9);
	expect([button("chipmunk"), button("monster")].map((each) => each.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
	await act(async () => { button("monster").click(); });
	expect(stored().pitch).toBe(-8);
	await act(async () => { editor.command.undo(); });
	expect(stored().pitch).toBe(9);
	await act(async () => { button("chipmunk").click(); });
	expect(stored().pitch).toBe(0);
	expect(button("chipmunk").getAttribute("aria-pressed")).toBe("false");
});

test("any other shift is typed, and held to an octave either way", async () => {
	await render({ pitch: 9 });
	const input = dom.document.querySelector("input[aria-label='Pitch (semitones)']") as unknown as HTMLInputElement;
	const type = async (text: string) => {
		await act(async () => {
			input.focus();
			Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, text);
			input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
		});
	};
	await type("-2.5");
	expect(stored().pitch).toBe(-2.5);
	await type("30");
	expect(stored().pitch).toBe(12);
	expect(button("chipmunk").getAttribute("aria-pressed")).toBe("false");
});

test("a locked clip keeps its voice", async () => {
	await render({}, () => { getHost(EditorCore.getInstance().scenes.getScenes()).tracks.audio[0].elements[0].locked = true; });
	expect(button("monster").disabled).toBe(true);
});
