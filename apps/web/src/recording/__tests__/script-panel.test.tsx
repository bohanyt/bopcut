import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { LocaleProvider } = await import("@/i18n/provider");
const { ScriptPanel, useScriptPanel } = await import("../script-panel");
const { setScriptEdit } = await import("../script-store");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLButtonElement: dom.HTMLButtonElement,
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
	setScriptEdit("p1", null);
});

/** The panel with the server answered in the test: the script text, then 304s until it changes. */
async function show(script: { text: string | null }, saved: string[] = []) {
	let version = 1;
	const reads = { count: 0 };
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const href = String(input);
		if (init?.method !== "POST") reads.count++;
		expect(href).toBe("/api/agent/script?projectId=p1");
		if (init?.method === "POST") {
			const base = new Headers(init.headers).get("if-match");
			if (base && base !== `"v${version}"`) return new Response(JSON.stringify({ error: "changed", text: script.text }), { status: 412, headers: { ETag: `"v${version}"` } });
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
	Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><ScriptPanel projectId="p1" /></LocaleProvider>); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	return { bump, reads };
}
const copied: string[] = [];

const lines = () => [...dom.document.querySelectorAll("[data-line]")].map((item) => item.textContent);
const current = () => dom.document.querySelector('[aria-current="true"]')?.textContent;

test("shows the project's lines large, with the line being read marked", async () => {
	await show({ text: "# Hook\nA01. Delapan hari setelah rilis.\nA02. Siapa yang mulai?\n" });
	expect(lines()).toEqual(["A01Delapan hari setelah rilis.", "A02Siapa yang mulai?"]);
	expect(current()).toBe("A01Delapan hari setelah rilis.");
	expect(dom.document.body.textContent).toContain("A01 · 1 of 2");
	// The line on screen can be recorded from here.
	expect(dom.document.querySelector("[data-script-record]")?.textContent).toContain("Record");
});

test("a server that was away is no longer said to be once it answers, also when the script is the same", async () => {
	await show({ text: "A01. One." });
	const answering = globalThis.fetch;
	const refocus = async () => { await act(async () => { dom.dispatchEvent(new dom.Event("focus")); await new Promise((resolve) => setTimeout(resolve, 20)); }); };
	globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
	await refocus();
	expect(dom.document.body.textContent).toContain("could not be read");
	globalThis.fetch = answering;
	await refocus();
	expect(dom.document.body.textContent).not.toContain("could not be read");
	expect(lines()).toEqual(["A01One."]);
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

test("an open panel asks for nothing while idle; an agent's edit shows up on returning to the window", async () => {
	const script = { text: "A01. Versi lama." as string | null };
	const { bump, reads } = await show(script);
	expect(lines()).toEqual(["A01Versi lama."]);
	expect(reads.count).toBe(1);
	script.text = "A01. Versi baru.";
	bump();
	// No timer: a second and a half later, nothing was asked.
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1500)); });
	expect(reads.count).toBe(1);
	expect(lines()).toEqual(["A01Versi lama."]);
	// The person comes back from their AI app.
	await act(async () => { dom.window.dispatchEvent(new dom.Event("focus") as never); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(lines()).toEqual(["A01Versi baru."]);
	// The Refresh button reads it again too.
	script.text = "A01. Versi ketiga.";
	bump();
	await act(async () => { (dom.document.querySelector('button[aria-label="Read the script again"]') as unknown as HTMLButtonElement).click(); });
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
	expect(lines()).toEqual(["A01Versi ketiga."]);
});

test("with no script yet, one can be pasted and saved", async () => {
	const saved: string[] = [];
	await show({ text: null }, saved);
	// Where the file is kept stays under details; the request for the AI is one click.
	expect(dom.document.querySelector("details")?.textContent).toContain("scripts/p1.txt");
	await act(async () => { [...dom.document.querySelectorAll("button")].find((button) => button.textContent?.includes("Copy request for AI"))?.click(); });
	expect(copied.at(-1)).toContain("call get_brief first");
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

const button = (label: string) => [...dom.document.querySelectorAll("button")].find((item) => item.textContent === label) as unknown as HTMLButtonElement | undefined;
async function type(text: string) {
	const area = dom.document.querySelector("textarea")!;
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
		area.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

test("an AI save during an edit is shown on returning to the window, and Save does not drop it silently", async () => {
	const saved: string[] = [];
	const script = { text: "A01. Original in editor." as string | null };
	const { bump } = await show(script, saved);
	await act(async () => { button("Edit")?.click(); });
	await type("A01. User still typing locally.");
	// The AI rewrites the script (MCP set_script) and the person comes back to the editor.
	script.text = "A01. AI rewrote this line.\n";
	bump();
	await act(async () => { dom.window.dispatchEvent(new dom.Event("focus") as never); });
	await settle();
	expect(dom.document.querySelector("textarea")?.value).toBe("A01. User still typing locally.");
	expect(dom.document.querySelector('[role="alert"]')?.textContent).toContain("saved a new script while you were editing");
	// Opening the new one puts the AI's text in the editor; Save then writes on top of that version.
	await act(async () => { button("Open the new script")?.click(); });
	expect(dom.document.querySelector("textarea")?.value).toBe("A01. AI rewrote this line.\n");
	expect(dom.document.querySelector('[role="alert"]')).toBeNull();
	await type("A01. AI rewrote this line, then I fixed it.");
	await act(async () => { (dom.document.querySelector('button[type="submit"]') as unknown as HTMLButtonElement).click(); });
	await settle();
	expect(saved).toEqual(["A01. AI rewrote this line, then I fixed it."]);
	expect(lines()).toEqual(["A01AI rewrote this line, then I fixed it."]);
});

test("a Save refused because the AI changed the script shows the change; Save mine anyway overwrites it", async () => {
	const saved: string[] = [];
	const script = { text: "A01. Original in editor." as string | null };
	const { bump } = await show(script, saved);
	await act(async () => { button("Edit")?.click(); });
	await type("A01. Mine.");
	// Changed on disk with no focus event in between: the server refuses the save.
	script.text = "A01. AI rewrote this line.";
	bump();
	await act(async () => { (dom.document.querySelector('button[type="submit"]') as unknown as HTMLButtonElement).click(); });
	await settle();
	expect(saved).toEqual([]);
	expect(script.text).toBe("A01. AI rewrote this line.");
	expect(dom.document.querySelector("textarea")?.value).toBe("A01. Mine.");
	expect(dom.document.querySelector('[role="alert"]')?.textContent).toContain("saved a new script while you were editing");
	await act(async () => { button("Save mine anyway")?.click(); });
	await settle();
	expect(saved).toEqual(["A01. Mine."]);
	expect(lines()).toEqual(["A01Mine."]);
});

test("text that was not saved is still there when the panel opens again, and closing the page asks first", async () => {
	const asks = () => { const event = new dom.Event("beforeunload", { cancelable: true }); dom.window.dispatchEvent(event as never); return event.defaultPrevented; };
	const saved: string[] = [];
	await show({ text: "A01. Original." }, saved);
	await act(async () => { button("Edit")?.click(); });
	expect(asks()).toBe(false);
	await type("A01. Half a new line");
	expect(asks()).toBe(true);
	await act(async () => { root?.unmount(); });
	await show({ text: "A01. Original." }, saved);
	expect(dom.document.querySelector("textarea")?.value).toBe("A01. Half a new line");
	await act(async () => { button("Cancel")?.click(); });
	expect([lines(), asks()]).toEqual([["A01Original."], false]);
	await act(async () => { button("Edit")?.click(); });
	await type("A01. Done.");
	await act(async () => { (dom.document.querySelector('button[type="submit"]') as unknown as HTMLButtonElement).click(); });
	await settle();
	expect([saved, asks()]).toEqual([["A01. Done."], false]);
});

test("a code used twice is pointed out in the script, and an edit that repeats one cannot be saved", async () => {
	const saved: string[] = [];
	await show({ text: "A01. One.\nA01. Two.\n" }, saved);
	expect(lines()).toEqual(["A01One.", "A01Two."]);
	expect(dom.document.querySelector('[role="alert"]')?.textContent).toContain("A01 is used more than once");
	await act(async () => { button("Edit")?.click(); });
	const submit = () => dom.document.querySelector('button[type="submit"]') as unknown as HTMLButtonElement;
	expect(submit().disabled).toBe(true);
	await type("A01. One.\nA02. Two.\n");
	expect(dom.document.querySelector('[role="alert"]')).toBeNull();
	expect(submit().disabled).toBe(false);
	await act(async () => { submit().click(); });
	await settle();
	expect(saved).toEqual(["A01. One.\nA02. Two.\n"]);
	expect(lines()).toEqual(["A01One.", "A02Two."]);
});

test("the toolbar and the mic's setup toggle it, and it docks above the preview", async () => {
	const control = await Bun.file(new URL("../voice-over-control.tsx", import.meta.url)).text();
	expect(control).toContain("useScriptPanel.setState({ open: !scriptOpen })");
	const toolbar = await Bun.file(new URL("../../timeline/components/timeline-toolbar.tsx", import.meta.url)).text();
	expect(toolbar).toContain("<ScriptToggle />");
	const page = await Bun.file(new URL("../../app/editor/[project_id]/page.tsx", import.meta.url)).text();
	expect(page).toContain("<PreviewWithScript");
	// Not an overlay over the preview any more.
	const panel = await Bun.file(new URL("../script-panel.tsx", import.meta.url)).text();
	expect(panel).not.toContain("fixed top-16");
});
