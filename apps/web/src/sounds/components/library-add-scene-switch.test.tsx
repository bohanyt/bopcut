import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import type { TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildDefaultScene } = await import("@/timeline/scenes");
const { SfxLibraryView } = await import("./library-search-view");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	AudioBuffer: class { constructor(public options: unknown) {} },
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
	EditorCore.reset();
});

const seconds = (value: number) => Math.round(value * TICKS_PER_SECOND) as MediaTime;
const sounds = (scene: TScene | undefined) => (scene?.tracks.audio ?? []).flatMap(({ elements }) => elements);

const MYINSTANTS_BRUH = { result: { source: "myinstants", ref: "bruh", name: "Bruh", tags: [] as string[] }, saved: { path: "sfx/bruh.mp3", name: "Bruh" } };

async function setup({ result, saved }: { result: Record<string, unknown>; saved: Record<string, unknown> } = MYINSTANTS_BRUH) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const a = { ...buildDefaultScene({ name: "A", isMain: true }), id: "scene-a" };
	const b = { ...buildDefaultScene({ name: "B", isMain: false }), id: "scene-b" };
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [a, b], currentSceneId: "scene-a",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: "scene-a" });
	const asset = { id: "bruh", type: "audio", name: "Bruh", duration: 1, file: new File([], "bruh.mp3") };
	spyOn(editor.media, "importFile").mockResolvedValue(asset as never);
	spyOn(editor.media, "getAssets").mockReturnValue([asset] as never);

	let release = () => {};
	const gate = new Promise<void>((resolve) => { release = resolve; });
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		if (String(url).startsWith("/api/agent/file")) return new Response(new Blob([new Uint8Array(4)], { type: "audio/mpeg" }));
		const body = JSON.parse(String(init?.body ?? "{}"));
		if (body.kind === "search") return Response.json({ results: [result], errors: [] });
		await gate;
		return Response.json(saved);
	}) as typeof fetch;

	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><SfxLibraryView /></LocaleProvider>); });
	const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "bruh");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
	});
	await act(async () => {
		(dom.document.querySelector("form") as unknown as HTMLFormElement).dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as unknown as Event);
	});
	const add = dom.document.querySelector("button[aria-label^='Add Bruh']") as unknown as HTMLElement;
	return { editor, add, release };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

test("a library sound still downloading when another scene opens lands on neither scene", async () => {
	const { editor, add, release } = await setup();
	await act(async () => { add.click(); });
	editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "scene-b" });
	release();
	await settle();
	const scenes = editor.scenes.getScenes();
	expect(sounds(scenes.find(({ id }) => id === "scene-a"))).toHaveLength(0);
	expect(sounds(scenes.find(({ id }) => id === "scene-b"))).toHaveLength(0);
	expect(editor.command.canUndo()).toBe(false);
});

test("without a switch it lands where the playhead was when + was pressed", async () => {
	const { editor, add, release } = await setup();
	// The project is empty, so a seek would stop at 0: the playhead is read from here.
	let now = seconds(2);
	spyOn(editor.playback, "getCurrentTime").mockImplementation(() => now);
	await act(async () => { add.click(); });
	now = seconds(5);
	release();
	await settle();
	const added = sounds(editor.scenes.getActiveScene());
	expect(added).toHaveLength(1);
	expect(added[0].startTime).toBe(seconds(2));
});

test("an Openverse sound shows its licence and creator, a ShareAlike mark, and a credit ready to copy once added", async () => {
	const credit = { license: "CC BY-SA 4.0", creator: "Ann", attributionRequired: true, shareAlike: true, credit: '"Bruh" by Ann is licensed under CC BY-SA 4.0.' };
	const { editor, add, release } = await setup({
		result: { source: "openverse", ref: "eab8a6e2-0ac8-4615-9e0d-ebde30523783", name: "Bruh", tags: [], duration: 3, credit },
		saved: { path: "sfx/openverse/bruh.m4a", name: "Bruh", source: "openverse", pageUrl: "https://freesound.org/s/1", credit },
	});
	const row = add.parentElement?.textContent ?? "";
	expect(row).toContain("Openverse · 0:03 · CC BY-SA 4.0 · Ann");
	const mark = [...dom.document.querySelectorAll("span[title]")].find((span) => span.textContent === "ShareAlike");
	expect(mark?.getAttribute("title")).toContain("same licence");
	let copied = "";
	Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
	const before = toast.getHistory().length;
	await act(async () => { add.click(); });
	release();
	await settle();
	const shown = toast.getHistory().slice(before).find((item) => "description" in item && String(item.description).includes(credit.credit));
	expect(shown).toBeDefined();
	const action = (shown as { action?: { label: string; onClick: () => void } }).action;
	expect(action?.label).toBe("Copy credit");
	action?.onClick();
	await settle();
	expect(copied).toBe(credit.credit);
	// The media item keeps the licence and credit, with the title and page, for the Export panel's credit list.
	expect((editor.media.importFile as unknown as { mock: { calls: [{ credit?: unknown }][] } }).mock.calls[0][0].credit)
		.toEqual({ ...credit, title: "Bruh", pageUrl: "https://freesound.org/s/1" });
});

test("another preview started while the first still loads: no error, and the button follows the one that plays", async () => {
	const players: { url: string; fail: (error: Error) => void; paused: boolean }[] = [];
	const RealAudio = globalThis.Audio;
	// As a browser does: stopping a sound that still loads makes its play() fail.
	(globalThis as { Audio: unknown }).Audio = class {
		player: (typeof players)[number];
		constructor(url: string) { players.push(this.player = { url, fail: () => {}, paused: false }); }
		addEventListener() {}
		play() { return new Promise<void>((_, fail) => { this.player.fail = fail; }); }
		pause() { this.player.paused = true; this.player.fail(new Error("interrupted by pause()")); }
	};
	const errors = spyOn(toast, "error").mockImplementation(() => "");
	try {
		await setup({ result: { ...MYINSTANTS_BRUH.result, previewUrl: "https://sounds.test/bruh.mp3" }, saved: MYINSTANTS_BRUH.saved });
		const play = () => dom.document.querySelector("button[title='Listen']") as unknown as HTMLElement;
		// Its icon: play or pause.
		const label = () => play().querySelector("svg path")!.getAttribute("d");
		const idle = label();
		await act(async () => { play().click(); });
		expect(label()).not.toBe(idle);
		await act(async () => { play().click(); });
		await settle();
		expect(label()).toBe(idle);
		await act(async () => { play().click(); });
		await act(async () => { root?.unmount(); });
		root = null;
		await settle();
		expect(players.map(({ paused }) => paused)).toEqual([true, true]);
		expect(errors).not.toHaveBeenCalled();
	} finally {
		errors.mockRestore();
		globalThis.Audio = RealAudio;
	}
});
