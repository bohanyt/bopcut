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
const { CompressorSection } = await import("./compressor-section");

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
	return selected ? <CompressorSection element={selected.element} trackId="audio" /> : null;
}

const stored = () => {
	const [selected] = EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return (selected?.element as { params: Record<string, unknown> }).params;
};
const dot = (name: string) => dom.document.querySelector(`[data-comp-dot="${name}"]`) as unknown as HTMLElement;

async function render(params?: Record<string, number | string | boolean>, before?: (editor: ReturnType<typeof setup>) => void) {
	const editor = setup(params);
	before?.(editor);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	const graph = dom.document.querySelector("[data-compressor-graph]") as unknown as HTMLElement;
	graph.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 300, width: 300, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
	return editor;
}

async function pointer(target: Element, type: string, x: number, y: number) {
	await act(async () => {
		target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0 }) as never);
	});
}

async function key(target: Element, name: string) {
	await act(async () => {
		target.dispatchEvent(new dom.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }) as never);
	});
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

test("a clip without a compressor shows it off, with its two dots at the usual settings", async () => {
	await render();
	expect(dom.document.querySelector("[aria-label='Compressor on']")?.getAttribute("aria-checked")).toBe("false");
	expect(dot("threshold").getAttribute("aria-valuetext")).toBe("−18.0 dB");
	expect(dot("ratio").getAttribute("aria-valuetext")).toBe("4:1");
	expect(dom.document.querySelector("[aria-label='Preset']")).not.toBeNull();
});

test("the switch turns it on and off as one Undo step each", async () => {
	const editor = await render();
	await act(async () => { (dom.document.querySelector("[aria-label='Compressor on']") as unknown as HTMLElement).click(); });
	expect(stored().compOn).toBe(true);
	await act(async () => { editor.command.undo(); });
	expect(stored().compOn).toBeUndefined();
});

test("dragging the threshold dot is one change, heard while it moves, and turns the compressor on", async () => {
	const editor = await render();
	const target = dot("threshold");
	await pointer(target, "pointerdown", 210, 90);
	await pointer(target, "pointermove", 240, 90);
	await pointer(target, "pointermove", 260, 90);
	expect(stored().compThreshold).toBeUndefined();
	expect(editor.timeline.getPreviewTracks()?.audio[0].elements[0]).toMatchObject({ params: { compOn: true, compThreshold: -8 } });
	await pointer(target, "pointerup", 260, 90);
	expect(stored()).toMatchObject({ compOn: true, compThreshold: -8 });
	await act(async () => { editor.command.undo(); });
	expect(stored().compThreshold).toBeUndefined();
	expect(stored().compOn).toBeUndefined();
});

test("dragging the ratio dot down squeezes harder; a cancelled drag leaves the clip as it was", async () => {
	await render({ compOn: true, compThreshold: -30, compRatio: 2, compKnee: 0 });
	const target = dot("ratio");
	await pointer(target, "pointerdown", 290, 100);
	await pointer(target, "pointermove", 290, 160);
	await pointer(target, "pointercancel", 290, 160);
	expect(stored().compRatio).toBe(2);
	expect(EditorCore.getInstance().timeline.isPreviewActive()).toBe(false);
	await pointer(target, "pointerdown", 290, 100);
	await pointer(target, "pointermove", 290, 145);
	await pointer(target, "pointerup", 290, 145);
	// 15% of the graph's height down doubles it.
	expect(stored().compRatio).toBe(4);
});

test("keys move a dot, a double-click puts it back, and Delete is left to the editor", async () => {
	await render({ compOn: true, compRatio: 4 });
	await key(dot("ratio"), "ArrowDown");
	expect(stored().compRatio).toBe(6);
	await key(dot("threshold"), "ArrowRight");
	expect(stored().compThreshold).toBe(-17);
	await act(async () => { dot("ratio").dispatchEvent(new dom.MouseEvent("dblclick", { bubbles: true }) as never); });
	expect(stored().compRatio).toBe(4);
	const event = new dom.KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
	await act(async () => { dot("threshold").dispatchEvent(event as never); });
	expect(event.defaultPrevented).toBe(false);
});

test("a trackpad's small turns on the ratio dot add up to a whole step before it changes", async () => {
	await render({ compOn: true, compRatio: 3.3 });
	const turn = async (deltaY: number) => {
		await act(async () => { dot("ratio").dispatchEvent(new dom.WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }) as never); });
	};
	await turn(-20);
	await turn(-20);
	expect(EditorCore.getInstance().timeline.getPreviewTracks()?.audio[0].elements[0]).toMatchObject({ params: { compRatio: 3.3 } });
	await turn(-20);
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
	expect(stored().compRatio).toBe(3);
});

test("without a secure page, the section says preview plays the clip without its compressor", async () => {
	await render({ compOn: true }, (editor) => {
		editor.audio.canPreviewCompressor = () => false;
	});
	expect(dom.document.querySelector("[data-compressor-unheard]")?.textContent).toContain("https");
});

test("the wheel on the threshold dot softens the knee, as one change", async () => {
	const editor = await render({ compOn: true, compKnee: 6 });
	const event = new dom.WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true });
	await act(async () => { dot("threshold").dispatchEvent(event as never); });
	expect(event.defaultPrevented).toBe(true);
	await act(async () => { dot("threshold").dispatchEvent(new dom.WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }) as never); });
	expect(stored().compKnee).toBe(6);
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
	expect(stored().compKnee).toBe(10);
	await act(async () => { editor.command.undo(); });
	expect(stored().compKnee).toBe(6);
});

test("while the clip plays, the meters show what the compressor does", async () => {
	globalThis.IntersectionObserver = class {
		constructor(private callback: IntersectionObserverCallback) {}
		observe() { this.callback([{ intersectionRatio: 1 } as IntersectionObserverEntry], this as never); }
		disconnect() {}
	} as never;
	await render({ compOn: true, compThreshold: -20, compRatio: 4 }, (editor) => {
		editor.playback.getIsPlaying = () => true;
		editor.audio.clipCompressorReading = (id: string) => (id === "voice" ? { reduction: -6, level: -6 } : null);
	});
	expect(frames.length).toBeGreaterThan(0);
	await act(async () => {
		const pending = frames;
		frames = [];
		for (const frame of pending) frame(16);
	});
	const meters = dom.document.querySelector("[data-compressor-meters]") as unknown as HTMLElement;
	expect(meters.textContent).toContain("−6.0 dB");
	const [input, reduction] = [...meters.querySelectorAll(".bg-emerald-500, .bg-amber-500")] as unknown as HTMLElement[];
	expect(input.style.height).toBe("90%");
	expect(reduction.style.height).toBe("25%");
});

test("Auto make-up shows the gain it chose; typing a gain takes over by hand", async () => {
	await render({ compOn: true, compThreshold: -20, compRatio: 4, compKnee: 0, compMakeup: 2 });
	const field = () => dom.document.querySelector("input[aria-label='Make-up gain']") as unknown as HTMLInputElement;
	expect(field().value).toContain("2");
	await act(async () => { (dom.document.querySelector("[aria-label='Auto make-up gain']") as unknown as HTMLElement).click(); });
	expect(stored()).toMatchObject({ compAutoMakeup: true, compMakeup: 2 });
	expect(field().value).toContain("15");
	await act(async () => {
		const input = field();
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, "6");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
	});
	expect(stored()).toMatchObject({ compAutoMakeup: false, compMakeup: 6 });
});

test("turning Auto make-up off keeps the gain it chose, so the level does not jump", async () => {
	await render({ compOn: true, compThreshold: -20, compRatio: 4, compKnee: 0, compMakeup: 2, compAutoMakeup: true });
	await act(async () => { (dom.document.querySelector("[aria-label='Auto make-up gain']") as unknown as HTMLElement).click(); });
	expect(stored()).toMatchObject({ compAutoMakeup: false, compMakeup: 15 });
});

test("the ratio dot at the top of its range reads ∞", async () => {
	await render({ compOn: true, compRatio: 100 });
	expect(dot("ratio").getAttribute("aria-valuetext")).toBe("∞:1");
});

const styleButton = (style: string) => dom.document.querySelector(`[data-comp-style="${style}"]`) as unknown as HTMLElement;
const typeInto = async (label: string, text: string) => {
	await act(async () => {
		const input = dom.document.querySelector(`input[aria-label='${label}']`) as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, text);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
	});
};

test("Punchy stores the ratio and times it runs, offers its ratios as buttons, and is one Undo step", async () => {
	const editor = await render({ compOn: true, compRatio: 6, compAttack: 10, compRelease: 2000 });
	await act(async () => { styleButton("punchy").click(); });
	expect(stored()).toMatchObject({ compStyle: "punchy", compRatio: 8, compAttack: 0.8, compRelease: 1100 });
	// Its ratio and bend are its own: only the threshold dot is left, and no knee field.
	expect(dot("ratio")).toBeNull();
	expect(dom.document.querySelector("input[aria-label='Knee']")).toBeNull();
	const all = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "All") as unknown as HTMLElement;
	await act(async () => { all.click(); });
	expect(stored().compAll).toBe(true);
	const twelve = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "12") as unknown as HTMLElement;
	await act(async () => { twelve.click(); });
	expect(stored()).toMatchObject({ compAll: false, compRatio: 12 });
	await act(async () => { editor.command.undo(); });
	await act(async () => { editor.command.undo(); });
	await act(async () => { editor.command.undo(); });
	expect(stored()).toMatchObject({ compRatio: 6, compAttack: 10, compRelease: 2000 });
	expect(stored().compStyle).toBeUndefined();
});

test("Smooth sets how far down by peak reduction, and the wheel leaves its fixed bend alone", async () => {
	await render({ compOn: true, compStyle: "smooth", compKnee: 6 });
	const field = () => dom.document.querySelector("input[aria-label='Peak reduction']") as unknown as HTMLInputElement;
	expect(field().value).toContain("18");
	await typeInto("Peak reduction", "26");
	expect(stored().compThreshold).toBe(-26);
	expect(dot("ratio")).toBeNull();
	expect(dom.document.querySelector("input[aria-label='Attack']")).toBeNull();
	const event = new dom.WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true });
	await act(async () => { dot("threshold").dispatchEvent(event as never); });
	expect(event.defaultPrevented).toBe(false);
	await act(async () => { styleButton("clean").click(); });
	expect(stored().compStyle).toBe("clean");
	expect(dot("ratio")).not.toBeNull();
});
