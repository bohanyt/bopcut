import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { MicVerdictLine, ScriptRecordControls, VoiceOverControl } = await import("./voice-over-control");
const { useTightenPausesPreview } = await import("@/editing/components/tighten-pauses-dialog");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	KeyboardEvent: dom.KeyboardEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	mock.restore();
	EditorCore.reset();
});

type Snapshot = ReturnType<ReturnType<typeof EditorCore.getInstance>["voiceOver"]["getSnapshot"]>;

/** The panel driven through the manager's store, in the given phase. */
async function show(phase: Snapshot["phase"], onNext?: () => void, more: Partial<Snapshot> = {}) {
	EditorCore.reset();
	const { voiceOver } = EditorCore.getInstance();
	let state: Snapshot = { ...voiceOver.getSnapshot(), phase, takes: [{ mediaId: "m1" }] as never, activeTake: "m1", ...more };
	const listeners = new Set<() => void>();
	spyOn(voiceOver, "subscribe").mockImplementation((listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); });
	spyOn(voiceOver, "getSnapshot").mockImplementation(() => state);
	const go = (next: Snapshot["phase"]) => { state = { ...state, phase: next }; listeners.forEach((listener) => listener()); };
	const close = () => go("idle");
	const done = spyOn(voiceOver, "done").mockImplementation(close);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><VoiceOverControl />{onNext && <ScriptRecordControls onNext={onNext} />}</LocaleProvider>); });
	return { voiceOver, done, close, go };
}
const focused = () => (dom.document.activeElement as unknown as HTMLElement | null);

test("review moves focus to Done, Escape keeps the take, and focus goes back to the mic button", async () => {
	const { done } = await show("review");
	expect(focused()?.textContent).toBe("Done");
	await act(async () => {
		focused()!.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event);
	});
	expect(done).toHaveBeenCalledTimes(1);
	expect(focused()?.getAttribute("aria-label")).toBe("Record voice-over");
});

test("the script's button records, stops and keeps in one place, and keeps the focus", async () => {
	const next = mock(() => {});
	const { voiceOver, go } = await show("idle", next);
	const record = spyOn(voiceOver, "recordNow").mockImplementation(() => {});
	const keep = spyOn(voiceOver, "keepAndNext").mockImplementation(() => { go("idle"); return true; });
	const button = dom.document.querySelector("[data-script-record]") as unknown as HTMLButtonElement;
	button.focus();
	const press = () => act(async () => { button.click(); });
	await press();
	await act(async () => { go("recording"); });
	expect(button.textContent).toBe("Stop recording");
	await press();
	expect(record).toHaveBeenCalledTimes(2);
	// A second press while the take is saved does nothing.
	await act(async () => { go("saving"); });
	await press();
	expect(record).toHaveBeenCalledTimes(2);
	await act(async () => { go("review"); });
	expect(button.textContent).toBe("Keep and next");
	expect(button.isConnected && focused() === button).toBe(true);
	expect(button.nextElementSibling?.textContent).toBe("Retake");
	await press();
	expect([keep.mock.calls.length, next.mock.calls.length]).toEqual([1, 1]);
	expect(button.textContent).toBe("Record");
	expect(focused() === button).toBe(true);
});

test("the microphone in use is named while recording, and Backspace starts the take over", async () => {
	const { voiceOver, go } = await show("count-in", undefined, { ready: true, micName: "Headset (USB)" });
	expect(dom.document.querySelector("[data-mic-name]")?.textContent).toContain("Headset (USB)");
	const again = spyOn(voiceOver, "startOver").mockImplementation(() => {});
	const press = (target: unknown = dom.document.body) => act(async () => {
		(target as HTMLElement).dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }) as unknown as Event);
	});
	await press();
	expect(again).toHaveBeenCalledTimes(0);
	await act(async () => { go("recording"); });
	expect(dom.document.querySelector("[data-mic-name]")?.textContent).toContain("Headset (USB)");
	await press();
	expect(again).toHaveBeenCalledTimes(1);
	// In a text field it still deletes a letter.
	await press(dom.document.body.appendChild(dom.document.createElement("textarea")));
	expect(again).toHaveBeenCalledTimes(1);
	await act(async () => { (dom.document.querySelector("[data-start-over]") as unknown as HTMLButtonElement).click(); });
	expect(again).toHaveBeenCalledTimes(2);
	await act(async () => { go("review"); });
	expect(dom.document.querySelector("[data-start-over]")).toBeNull();
});

test("with the script open, a take recorded with the shortcut is kept from the script's button", async () => {
	await show("review", () => {});
	expect(focused()?.textContent).toBe("Keep and next");
});

test("recovery moves focus to Save WAV and offers Discard next to it", async () => {
	await show("recovery");
	expect(focused()?.textContent).toBe("Save WAV");
	const buttons = [...dom.document.querySelectorAll("[role='region'] button")].map((button) => button.textContent);
	expect(buttons).toContain("Discard");
});

test("a muted microphone is told in the setup before anything is recorded, and during a take", async () => {
	for (const phase of ["setup", "recording"] as const) {
		let level = (_peak: number) => {};
		EditorCore.reset();
		const { voiceOver } = await show("idle", undefined, { ready: true });
		spyOn(voiceOver, "subscribeLevel").mockImplementation((listener) => { level = listener; return () => {}; });
		await act(async () => { root?.render(<LocaleProvider initialLocale="en"><MicVerdictLine voiceOver={voiceOver} problemsOnly={phase === "recording"} /></LocaleProvider>); });
		const line = () => dom.document.querySelector("[data-mic-check]");
		const clock = spyOn(performance, "now");
		const hear = (peak: number, at: number) => act(async () => { clock.mockReturnValue(at); level(peak); });
		await hear(0, 0);
		expect(line()?.textContent).toBe(phase === "setup" ? "Say something to test the microphone." : "");
		await hear(0, 2600);
		expect(line()?.textContent).toStartWith("No sound at all from this microphone.");
		for (let i = 0; i < 4; i++) await hear(0.2, 2700 + i * 50);
		expect(line()?.textContent).toBe(phase === "setup" ? "Your voice comes through." : "");
		clock.mockRestore();
		await act(async () => { root?.unmount(); });
		root = null;
		dom.document.body.innerHTML = "";
	}
});

test("the review offers to shorten the take's pauses, and shades them once ticked", async () => {
	const cuts = [{ trackId: "a", elementId: "m1", start: 10, end: 20 }] as never;
	const { voiceOver } = await show("review", undefined, { pauses: { cuts, removed: 1.84, levels: {}, skipped: [] } });
	const tighten = spyOn(voiceOver, "setTighten").mockImplementation(() => {});
	const box = dom.document.querySelector("[data-tighten-take]") as unknown as HTMLInputElement;
	expect(box.closest("label")?.textContent).toBe("Tighten its pauses when I keep itPauses to shorten: 1, saving 1.8 s");
	expect(useTightenPausesPreview.getState().cuts).toEqual([]);
	await act(async () => { box.click(); });
	expect(tighten).toHaveBeenCalledWith(true);
	await act(async () => { root?.unmount(); });
	root = null;
	await show("review", undefined, { pauses: { cuts, removed: 1.84, levels: {}, skipped: [] }, preferences: { ...voiceOver.getSnapshot().preferences, tighten: true } });
	expect(useTightenPausesPreview.getState().cuts).toBe(cuts);
	await act(async () => { root?.unmount(); });
	root = null;
	expect(useTightenPausesPreview.getState().cuts).toEqual([]);
});
