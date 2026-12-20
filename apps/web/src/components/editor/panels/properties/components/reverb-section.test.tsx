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
const { ReverbSection, reverbPicture } = await import("./reverb-section");
const { DEFAULT_REVERB } = await import("@/media/audio-reverb");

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
	return selected ? <ReverbSection element={selected.element} trackId="audio" open /> : null;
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

const picture = () => dom.document.querySelector("[data-reverb-path]")?.getAttribute("d");
const typeInto = async (label: string, text: string) => {
	await act(async () => {
		const input = dom.document.querySelector(`input[aria-label='${label}']`) as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(input, text);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never);
	});
};

test("a kind of place is one click and one Undo step; settings of no preset show as Custom", async () => {
	const editor = await render({ revOn: true });
	expect(dom.document.querySelector("[aria-label='Reverb on']")?.getAttribute("aria-checked")).toBe("true");
	await act(async () => { (dom.document.querySelector("[data-rev-type='hall']") as unknown as HTMLElement).click(); });
	expect(stored().revType).toBe("hall");
	await act(async () => { editor.command.undo(); });
	expect(stored().revType).toBeUndefined();
	expect(dom.document.querySelector("[aria-label='Preset']")?.textContent).toBe("Custom");
});

test("typing a decay stores it, turns a reverb that was off on and stretches the picture", async () => {
	await render({ revDecay: 1 });
	const before = picture();
	await typeInto("Decay", "4.5");
	expect(stored()).toMatchObject({ revOn: true, revDecay: 4.5 });
	expect(picture()).not.toBe(before);
});

test("the picture: the wait moves the reverb, a longer decay reaches further, and Mix weighs the two", () => {
	const settings = { ...DEFAULT_REVERB, on: true, preDelay: 0, decay: 1, mix: 50 };
	const points = (area: string) => [...area.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
	const start = (change: object) => points(reverbPicture({ ...settings, ...change }).area)[0].x;
	const end = (change: object) => points(reverbPicture({ ...settings, ...change }).area).at(-1)!.x;
	expect(start({ preDelay: 100 })).toBeGreaterThan(start({}) + 5);
	expect(end({ decay: 10, preDelay: 200 })).toBeCloseTo(100, 1);
	expect(end({})).toBeLessThan(end({ decay: 3 }));
	// Half and half both start at the top; with less the reverb starts lower, alone the sound itself is gone.
	expect([points(reverbPicture(settings).area)[1].y, reverbPicture(settings).dry]).toEqual([8, 8]);
	expect(points(reverbPicture({ ...settings, mix: 10 }).area)[1].y).toBeGreaterThan(20);
	expect(reverbPicture({ ...settings, mix: 100 }).dry).toBe(100);
});
