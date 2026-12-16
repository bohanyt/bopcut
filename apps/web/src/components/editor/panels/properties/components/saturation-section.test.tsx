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
const { SaturationSection } = await import("./saturation-section");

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
	return selected ? <SaturationSection element={selected.element} trackId="audio" /> : null;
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

const curve = () => dom.document.querySelector("[data-saturation-path]")?.getAttribute("d");
const typeInto = async (label: string, text: string) => {
	await act(async () => {
		const input = dom.document.querySelector(`input[aria-label='${label}']`) as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, text);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
	});
};

test("a style is one click and one Undo step; settings of no preset show as Custom", async () => {
	const editor = await render({ satOn: true });
	expect(dom.document.querySelector("[aria-label='Saturation on']")?.getAttribute("aria-checked")).toBe("true");
	await act(async () => { (dom.document.querySelector("[data-sat-style='tube']") as unknown as HTMLElement).click(); });
	expect(stored().satStyle).toBe("tube");
	await act(async () => { editor.command.undo(); });
	expect(stored().satStyle).toBeUndefined();
	expect(dom.document.querySelector("[aria-label='Preset']")?.textContent).toBe("Custom");
});

test("typing a drive stores it and bends the curve", async () => {
	await render({ satOn: true });
	const before = curve();
	await typeInto("Drive", "18");
	expect(stored().satDrive).toBe(18);
	expect(curve()).not.toBe(before);
});

test("while the clip plays, the meters show the level in and out", async () => {
	globalThis.IntersectionObserver = class {
		constructor(private callback: IntersectionObserverCallback) {}
		observe() { this.callback([{ intersectionRatio: 1 } as IntersectionObserverEntry], this as never); }
		disconnect() {}
	} as never;
	await render({ satOn: true }, (editor) => {
		editor.playback.getIsPlaying = () => true;
		editor.audio.clipSaturationReading = (id: string) => (id === "voice" ? { input: -12, output: -6 } : null);
	});
	expect(frames.length).toBeGreaterThan(0);
	await act(async () => {
		const pending = frames;
		frames = [];
		for (const frame of pending) frame(16);
	});
	const meters = dom.document.querySelector("[data-saturation-meters]") as unknown as HTMLElement;
	expect(meters.textContent).toContain("−6.0 dB");
	const [input, output] = [...meters.querySelectorAll(".bg-emerald-500, .bg-sky-500")] as unknown as HTMLElement[];
	expect(input.style.height).toBe("80%");
	expect(output.style.height).toBe("90%");
});
