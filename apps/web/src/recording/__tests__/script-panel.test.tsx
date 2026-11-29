import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { LocaleProvider } = await import("@/i18n/provider");
const { ScriptPanel, useScriptPanel, SCRIPT_REFRESH_MS } = await import("../script-panel");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLTextAreaElement: dom.HTMLTextAreaElement,
	KeyboardEvent: dom.KeyboardEvent,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const realFetch = globalThis.fetch;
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
	globalThis.fetch = realFetch;
	useScriptPanel.setState({ open: false, current: 0 });
});

/** The panel with the server answered in the test: the script text, then 304s until it changes. */
async function show(script: { text: string | null }, saved: string[] = []) {
	let version = 1;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const href = String(input);
		expect(href).toBe("/api/agent/script?projectId=p1");
		if (init?.method === "POST") {
			saved.push(String(init.body));
			script.text = String(init.body);
			version++;
			return new Response(JSON.stringify({ ok: true }), { headers: { ETag: `"v${version}"` } });
		}
		const sent = new Headers(init?.headers).get("if-none-match");
		if (sent === `"v${version}"`) return new Response(null, { status: 304 });
		return new Response(JSON.stringify({ text: script.text }), { headers: { ETag: `"v${version}"`, "Content-Type": "application/json" } });
	}) as typeof fetch;
	const bump = () => { version++; };
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><ScriptPanel projectId="p1" /></LocaleProvider>); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	return { bump };
}

const lines = () => [...dom.document.querySelectorAll("[data-line]")].map((item) => item.textContent);
const current = () => dom.document.querySelector('[aria-current="true"]')?.textContent;

test("shows the project's lines large, with the line being read marked", async () => {
	await show({ text: "# Hook\nA01. Delapan hari setelah rilis.\nA02. Siapa yang mulai?\n" });
	expect(lines()).toEqual(["A01Delapan hari setelah rilis.", "A02Siapa yang mulai?"]);
	expect(current()).toBe("A01Delapan hari setelah rilis.");
	expect(dom.document.body.textContent).toContain("A01 · 1 of 2");
});

test("arrow keys and the line buttons move through the script", async () => {
	await show({ text: "A01. One.\nA02. Two.\nA03. Three.\n" });
	const panel = dom.document.querySelector("[data-script-panel]")!;
	await act(async () => { panel.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }) as never); });
	await act(async () => { panel.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }) as never); });
	expect(current()).toBe("A03Three.");
	// A take recorded now is named by this line.
	expect(useScriptPanel.getState().currentCode).toBe("A03");
	// No line past the end.
	await act(async () => { panel.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }) as never); });
	expect(current()).toBe("A03Three.");
	await act(async () => { (dom.document.querySelector('[data-line="0"] button') as unknown as HTMLButtonElement).click(); });
	expect(current()).toBe("A01One.");
});

test("an agent's edit shows up on its own, without a reload", async () => {
	const script = { text: "A01. Versi lama." as string | null };
	const { bump } = await show(script);
	expect(lines()).toEqual(["A01Versi lama."]);
	script.text = "A01. Versi baru.";
	bump();
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, SCRIPT_REFRESH_MS + 100)); });
	expect(lines()).toEqual(["A01Versi baru."]);
});

test("with no script yet, one can be pasted and saved", async () => {
	const saved: string[] = [];
	await show({ text: null }, saved);
	expect(dom.document.body.textContent).toContain("scripts/p1.txt");
	const area = dom.document.querySelector("textarea")!;
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(area, "A01. Baris pertama.");
		area.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
	await act(async () => { (dom.document.querySelector('button[type="submit"]') as unknown as HTMLButtonElement).click(); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(saved).toEqual(["A01. Baris pertama."]);
	expect(lines()).toEqual(["A01Baris pertama."]);
});

test("the mic's setup offers it, and the editor mounts it", async () => {
	const control = await Bun.file(new URL("../voice-over-control.tsx", import.meta.url)).text();
	expect(control).toContain("useScriptPanel.setState({ open: !scriptOpen })");
	const page = await Bun.file(new URL("../../app/editor/[project_id]/page.tsx", import.meta.url)).text();
	expect(page).toContain("<ScriptPanelHost />");
});
