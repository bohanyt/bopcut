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
const { DynamicsSection } = await import("./dynamics-section");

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

let shown: "gate" | "deess" | "limit" = "gate";
function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return selected ? <DynamicsSection fx={shown} element={selected.element} trackId="audio" /> : null;
}

const stored = () => {
	const [selected] = EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return (selected?.element as { params: Record<string, unknown> }).params;
};
const q = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;

async function render(fx: typeof shown, params?: Record<string, number | string | boolean>, before?: (editor: ReturnType<typeof setup>) => void) {
	shown = fx;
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

test("a clip without a limiter shows it off at its usual settings, with what it does in one line", async () => {
	await render("limit");
	expect(q("[aria-label='Limiter on']")?.getAttribute("aria-checked")).toBe("false");
	expect(dom.document.body.textContent).toContain("Keeps the clip under the ceiling");
	expect((q("input[aria-label='Ceiling']") as HTMLInputElement | null)?.value).toContain("-1");
	expect((q("input[aria-label='Release']") as HTMLInputElement | null)?.value).toContain("50");
	expect(q("[aria-label='Preset']")).not.toBeNull();
});

test("the switch turns it on and off as one Undo step each", async () => {
	const editor = await render("gate");
	await act(async () => { q("[aria-label='Noise gate on']")!.click(); });
	expect(stored().gateOn).toBe(true);
	await act(async () => { editor.command.undo(); });
	expect(stored().gateOn).toBeUndefined();
});

test("typing a setting stores it rounded and turns it on, as one Undo step", async () => {
	const editor = await render("deess");
	// Off, it starts folded (unless it was unfolded before, which the panel remembers): unfold it first.
	const fold = q("button[aria-expanded]")!;
	if (fold.getAttribute("aria-expanded") === "false") await act(async () => { fold.click(); });
	expect(fold.getAttribute("aria-expanded")).toBe("true");
	await act(async () => {
		const input = q("input[aria-label='Frequency']") as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, "7234");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
	});
	expect(stored()).toMatchObject({ deessOn: true, deessFrequency: 7230 });
	await act(async () => { editor.command.undo(); });
	expect(stored().deessFrequency).toBeUndefined();
});

test("without a secure page, the section says preview plays the clip without it", async () => {
	await render("gate", { gateOn: true }, (editor) => {
		editor.audio.canPreviewCompressor = () => false;
	});
	expect(q("[data-dynamics-unheard]")?.textContent).toContain("without the Noise gate");
});

test("while the clip plays, the meter shows what the gate hears against its threshold, and that it is closed", async () => {
	globalThis.IntersectionObserver = class {
		constructor(private callback: IntersectionObserverCallback) {}
		observe() { this.callback([{ intersectionRatio: 1 } as IntersectionObserverEntry], this as never); }
		disconnect() {}
	} as never;
	await render("gate", { gateOn: true, gateThreshold: -45 }, (editor) => {
		editor.playback.getIsPlaying = () => true;
		editor.audio.clipDynamicsReading = (id: string, fx: string) => (id === "voice" && fx === "gate" ? { reduction: -12, level: -30 } : null);
	});
	expect(q("[data-dynamics-line]")?.style.left).toBe("25%");
	expect(frames.length).toBeGreaterThan(0);
	await act(async () => {
		const pending = frames;
		frames = [];
		for (const frame of pending) frame(16);
	});
	const meter = q("[data-dynamics-meter='gate']")!;
	expect(meter.textContent).toContain("Closed −12.0 dB");
	const [level, reduction] = [...meter.querySelectorAll(".bg-emerald-500, .bg-amber-500")] as unknown as HTMLElement[];
	expect(level.style.width).toBe("50%");
	expect(reduction.style.width).toBe("50%");
});
