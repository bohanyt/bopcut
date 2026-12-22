import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MixReading } from "@/media/mix-meter";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { MixMeter } = await import("./mix-meter");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/p" });
let frames: FrameRequestCallback[] = [];
let cancelled = 0;
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
	requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback), cancelAnimationFrame: () => { cancelled++; frames = []; },
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	Object.defineProperty(dom.HTMLElement.prototype, "offsetParent", { configurable: true, get: () => dom.document.body });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	await act(async () => { root?.unmount(); });
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

test("it draws only while playing, tells the loudness, and stays red after a peak over 0 dB until pressed", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	let playing = false;
	const told: (() => void)[] = [];
	editor.playback.getIsPlaying = () => playing;
	const subscribe = editor.selection.subscribe.bind(editor.selection);
	spyOn(editor.selection, "subscribe").mockImplementation((listener) => { told.push(listener); return subscribe(listener); });
	let reading: MixReading | null = { left: 0.5, right: 0.25, loudness: -14.2 };
	const read = spyOn(editor.audio, "mixReading").mockImplementation(() => reading);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => root!.render(<LocaleProvider initialLocale="en"><MixMeter /></LocaleProvider>));
	const meter = dom.document.querySelector("[data-mix-meter]") as unknown as HTMLElement;
	const widths = () => [...meter.querySelectorAll<HTMLElement>("[style]")].map((bar) => Number(/scaleX\((.*)\)/.exec(bar.style.transform)![1]));
	const start = performance.now();
	const draw = (ms: number) => { const now = frames; frames = []; for (const callback of now) callback(start + ms); };
	const set = async (value: boolean) => { playing = value; await act(async () => { for (const listener of told) listener(); }); };

	expect([frames.length, widths(), meter.textContent]).toEqual([0, [0, 0], "–LUFS"]);
	await set(true);
	draw(20);
	expect(widths()[0]).toBeCloseTo(1 - 6.02 / 48, 2);
	expect(widths()[1]).toBeCloseTo(1 - 12.04 / 48, 2);
	expect(meter.textContent).toBe("−14LUFS");
	expect("over" in meter.dataset).toBe(false);
	reading = { left: 1.2, right: 0.1, loudness: -5 };
	draw(40);
	expect(widths()[0]).toBe(1);
	expect("over" in meter.dataset).toBe(true);
	// The number does not flicker with every frame.
	expect(meter.textContent).toBe("−14LUFS");
	await act(async () => meter.click());
	expect("over" in meter.dataset).toBe(false);
	draw(60);
	await set(false);
	expect(cancelled).toBeGreaterThan(0);
	expect([widths(), meter.textContent, "over" in meter.dataset]).toEqual([[0, 0], "–LUFS", true]);
	const looks = read.mock.calls.length;
	draw(80);
	expect(read.mock.calls.length).toBe(looks);
	await set(true);
	expect("over" in meter.dataset).toBe(false);
});
