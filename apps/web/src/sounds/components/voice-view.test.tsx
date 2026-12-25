import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { LocaleProvider } = await import("@/i18n/provider");
const { resetReadAloud, useVoiceChoice, useVoiceText } = await import("@/editing/read-aloud");
const { VoiceView } = await import("./voice-view");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, Node: dom.Node, Element: dom.Element, DocumentFragment: dom.DocumentFragment, MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
let fetched: ReturnType<typeof spyOn>;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	fetched.mockRestore();
	resetReadAloud();
	useVoiceChoice.setState({ voice: "Kore", style: "", ownVoice: "", speed: 1 });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

const query = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
async function show(answer: (url: string) => unknown) {
	fetched = spyOn(globalThis, "fetch").mockImplementation((async (url: unknown) => Response.json(answer(String(url)))) as unknown as typeof fetch);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><VoiceView /></LocaleProvider>); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

test("without a key it says what is needed and links to Setup; back from there it asks again", async () => {
	let available = false;
	await show(() => (available ? { available: true, by: "google" } : { available: false }));
	expect(query("[data-voice-not-set-up]")?.textContent).toContain("Google or OpenRouter key");
	expect(query("[data-voice-not-set-up] a")?.getAttribute("href")).toBe("/?tab=setup");
	available = true;
	await act(async () => {
		dom.dispatchEvent(new dom.Event("focus"));
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(query("[data-voice-not-set-up]")).toBeNull();
	expect(query("button[role='combobox']")).not.toBeNull();
	expect(dom.document.body.textContent).toContain("Made by Google with your key");
	// Nothing to say yet.
	expect((query("button[type='submit']") as HTMLButtonElement).disabled).toBe(true);
});

test("what was typed is still there when the tab is shown again, and not in another project", async () => {
	const answer = () => ({ available: true, by: "command" }), typed = () => (query("textarea") as HTMLTextAreaElement).value;
	await show(answer);
	await act(async () => { useVoiceText.setState({ projectId: null, text: "Welcome back" }); });
	expect(typed()).toBe("Welcome back");
	await act(async () => { root?.unmount(); });
	fetched.mockRestore();
	dom.document.body.innerHTML = "";
	await show(answer);
	expect(typed()).toBe("Welcome back");
	await act(async () => { useVoiceText.setState({ projectId: "another" }); });
	expect(typed()).toBe("");
	useVoiceText.setState({ projectId: null, text: "" });
});

test("a command that lists its voices and takes a speed offers both, still without a style", async () => {
	await show((url) => (url.includes("own=1") ? { voices: [{ id: "id-f1", name: "Sari" }], speed: true } : { available: true, by: "command" }));
	expect([...dom.document.querySelectorAll("label")].map((label) => label.textContent)).toEqual(["Voice", "Speed"]);
	expect(dom.document.querySelectorAll("button[role='combobox']")).toHaveLength(2);
	expect(query("input")).toBeNull();
});

test("a command of the person's own has its own voice: no voice or style to pick", async () => {
	await show(() => ({ available: true, by: "command" }));
	expect(query("textarea")).not.toBeNull();
	expect(query("button[role='combobox']")).toBeNull();
	expect(query("input")).toBeNull();
	expect(dom.document.body.textContent).toContain("voice command set on this computer");
});
