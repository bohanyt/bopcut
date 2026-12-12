import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import { text } from "@/timeline/__tests__/compound-fixtures";
import type { TextElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { CaptionProperties } = await import("@/text/components/caption-properties");
const { createTextPreset } = await import("@/text/presets");
const { resetDefaultTextPreset } = await import("@/text/default-preset");

let dom: Window;
let root: Root;
let restoreGlobals: () => void;
const realFetch = globalThis.fetch;

beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom,
		document: dom.document,
		navigator: dom.navigator,
		HTMLElement: dom.HTMLElement,
		HTMLInputElement: dom.HTMLInputElement,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
});

afterEach(async () => {
	await act(async () => root.unmount());
	await dom.close();
	restoreGlobals();
	globalThis.fetch = realFetch;
	mock.restore();
	EditorCore.reset();
});

test("saving under a taken preset name says it replaces it, and Undo writes the old preset back", async () => {
	const base = text("title", 0, 4) as TextElement;
	const element = { ...base, params: { ...base.params, fontSize: 60 } };
	const old = createTextPreset("Judul", { ...element, params: { ...element.params, fontSize: 30 } });
	const saved: { name: string; fontSize: unknown }[] = [];
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			const preset = JSON.parse(String(init.body));
			saved.push({ name: preset.name, fontSize: preset.style.fontSize });
			return Response.json(preset);
		}
		return Response.json([old]);
	}) as unknown as typeof fetch;
	const success = spyOn(toast, "success");
	const editor = EditorCore.getInstance();
	spyOn(editor.playback, "getCurrentTime").mockReturnValue(0 as never);

	await act(async () => root.render(<CaptionProperties element={element} trackId="overlay" presetsOnly />));
	const input = dom.document.querySelector("input[aria-label='Preset name']") as unknown as HTMLInputElement;
	const saveButton = () =>
		[...dom.document.querySelectorAll("button")].find((button) => /^(Save|Replace)$/.test(button.textContent ?? "")) as unknown as HTMLElement | undefined;
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "Judul");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
	});
	expect(saveButton()?.textContent).toBe("Replace");
	expect(dom.document.body.textContent).toContain("A preset named “Judul” exists.");

	await act(async () => saveButton()!.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event));
	expect(saved).toEqual([{ name: "Judul", fontSize: 60 }]);
	const [message, options] = success.mock.calls.at(-1)! as [string, { action: { label: string; onClick: () => void } }];
	expect(message).toBe("Preset “Judul” replaced");

	await act(async () => options.action.onClick());
	expect(saved.at(-1)).toEqual({ name: "Judul", fontSize: 30 });
});

test("Enter in the preset name saves, and the replace warning is announced and tied to the field", async () => {
	const base = text("title", 0, 4) as TextElement;
	const old = createTextPreset("Judul", base);
	const saved: string[] = [];
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		if (init?.method === "POST") {
			const preset = JSON.parse(String(init.body));
			saved.push(preset.name);
			return Response.json(preset);
		}
		return Response.json([old]);
	}) as unknown as typeof fetch;
	spyOn(EditorCore.getInstance().playback, "getCurrentTime").mockReturnValue(0 as never);

	await act(async () => root.render(<CaptionProperties element={base} trackId="overlay" presetsOnly />));
	const input = dom.document.querySelector("input[aria-label='Preset name']") as unknown as HTMLInputElement;
	const type = async (value: string) => act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
	});
	await type("Judul");
	const warning = dom.document.getElementById(input.getAttribute("aria-describedby") ?? "");
	expect(warning?.getAttribute("role")).toBe("status");
	expect(warning?.textContent).toContain("A preset named “Judul” exists.");

	await type("Baru");
	expect(input.getAttribute("aria-describedby")).toBeNull();
	// Enter in a text field submits its form.
	const form = input.closest("form") as unknown as HTMLFormElement;
	expect(form).not.toBeNull();
	await act(async () => { form.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as unknown as Event); });
	expect(saved).toEqual(["Baru"]);
});

/** A fake presets server: the list, the default, and every write in order. */
function presetServer(listed: object[], fromPack: object, defaultPreset: { name: string } | null = null) {
	const calls: string[] = [];
	let current = defaultPreset;
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		if (url.endsWith("/default")) {
			if (init?.method === "PUT") {
				const { name } = JSON.parse(String(init.body)) as { name: string | null };
				calls.push(`PUT default ${name}`);
				current = name === null ? null : (listed.find((preset) => (preset as { name: string }).name === name) as { name: string }) ?? null;
			}
			return Response.json({ preset: current });
		}
		if (init?.method === "DELETE") {
			calls.push(`DELETE ${url}`);
			const name = new URL(url, "http://localhost").searchParams.get("name");
			const gone = listed.find((preset) => (preset as { name: string }).name === name);
			listed = listed.filter((preset) => preset !== gone);
			return Response.json(gone);
		}
		if (init?.method === "POST") {
			const preset = JSON.parse(String(init.body));
			calls.push(`POST ${preset.name}`);
			listed = [preset, fromPack];
			return Response.json(preset);
		}
		return Response.json(listed);
	}) as unknown as typeof fetch;
	return calls;
}

test("a workspace preset chip has a Delete mark, a pack's does not; Delete takes it off and Undo writes it back (#1455)", async () => {
	resetDefaultTextPreset();
	const base = text("title", 0, 4) as TextElement;
	const own = createTextPreset("Judul", base);
	const fromPack = { ...createTextPreset("kit: Bold", base), pack: "kit" };
	const calls = presetServer([own, fromPack], fromPack);
	const success = spyOn(toast, "success");

	await act(async () => root.render(<CaptionProperties element={base} trackId="overlay" presetsOnly />));
	const chips = () => [...dom.document.querySelectorAll("[data-preset-chip]")].map((chip) => chip.getAttribute("data-preset-chip"));
	expect(chips()).toEqual(["Judul", "kit: Bold"]);
	const marks = [...dom.document.querySelectorAll("[data-delete-preset]")] as unknown as HTMLElement[];
	expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual(["Delete preset “Judul”"]);

	await act(async () => marks[0].dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event));
	expect(calls).toEqual(["DELETE /api/agent/presets?name=Judul"]);
	expect(chips()).toEqual(["kit: Bold"]);
	// Focus stays in the presets, not on the page.
	expect(dom.document.activeElement?.getAttribute("role")).toBe("group");
	const [message, options] = success.mock.calls.at(-1)! as unknown as [string, { description?: string; action: { onClick: () => void } }];
	expect(message).toBe("Preset “Judul” deleted");
	expect(options.description).toBeUndefined();

	await act(async () => options.action.onClick());
	expect(calls.at(-1)).toBe("POST Judul");
	expect(chips()).toEqual(["Judul", "kit: Bold"]);
	resetDefaultTextPreset();
});

test("deleting the default preset sets no default and says so; Undo makes it the default again (#1455)", async () => {
	resetDefaultTextPreset();
	const base = text("title", 0, 4) as TextElement;
	const own = createTextPreset("Judul", base);
	const fromPack = { ...createTextPreset("kit: Bold", base), pack: "kit" };
	const calls = presetServer([own, fromPack], fromPack, own);
	const success = spyOn(toast, "success");

	await act(async () => root.render(<CaptionProperties element={base} trackId="overlay" presetsOnly />));
	const select = () => dom.document.querySelector("select[data-default-preset]") as unknown as HTMLSelectElement;
	expect(select().value).toBe("Judul");
	const mark = dom.document.querySelector("[data-delete-preset='Judul']") as unknown as HTMLElement;
	await act(async () => mark.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event));
	expect(calls).toEqual(["DELETE /api/agent/presets?name=Judul", "PUT default null"]);
	expect(select().value).toBe("");
	const [, options] = success.mock.calls.at(-1)! as unknown as [string, { description?: string; action: { onClick: () => void } }];
	expect(options.description).toBe("New text and subtitles start as plain text again.");

	await act(async () => options.action.onClick());
	expect(calls.slice(2)).toEqual(["POST Judul", "PUT default Judul"]);
	expect(select().value).toBe("Judul");
	resetDefaultTextPreset();
});
