import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { SourceView } = await import("@/media/components/source-view");
const { sourceViewTakes, useSourceView } = await import("@/media/source-view");
const { useTakeWordsRuns, useTakeWordsStatus } = await import("@/recording/take-words");
const { isKeyForFocusedControl } = await import("@/utils/browser");
const { FindMoments } = await import("./find-moments");
const { closeFindMoments, openFindMoments, placeIn, useFindMoments } = await import("./store");

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
	HTMLButtonElement: dom.HTMLButtonElement, HTMLInputElement: dom.HTMLInputElement, DocumentFragment: dom.DocumentFragment, getComputedStyle: dom.getComputedStyle.bind(dom),
	requestAnimationFrame: dom.requestAnimationFrame.bind(dom), cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
/** What the player was asked to do. The stubs are on the prototype other test files share: put back at the end. */
let player: string[] = [];
const stubbed = ["play", "pause", "paused", "currentTime"] as const;
const media = dom.HTMLMediaElement.prototype as unknown as Record<string, unknown>;
const before = stubbed.map((key) => [key, Object.getOwnPropertyDescriptor(media, key)] as const);
let playing = false, at = 0;
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	const define = (key: string, descriptor: PropertyDescriptor) => Object.defineProperty(media, key, { configurable: true, ...descriptor });
	define("play", { value: async () => { playing = true; player.push("play"); } });
	define("pause", { value: () => { if (playing) player.push("pause"); playing = false; } });
	define("paused", { get: () => !playing });
	define("currentTime", { get: () => at, set: (value: number) => { at = value; player.push(value.toFixed(2)); } });
});
afterAll(async () => {
	for (const [key, descriptor] of before) {
		if (descriptor) Object.defineProperty(media, key, descriptor);
		else Reflect.deleteProperty(media, key);
	}
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});
beforeEach(() => { player = []; playing = false; at = 0; });
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	dom.localStorage.clear();
	useSourceView.getState().close();
	useFindMoments.setState({ open: null, reading: null, queries: {} });
	useTakeWordsRuns.setState({}, true);
	useTakeWordsStatus.setState({}, true);
	EditorCore.reset();
});

/** Lines of four words, 1.6 s each, with a second between them: line n starts at n * 2.6. */
const LINES = ["halo semua selamat malam", "kita main game horor", "eh itu suara apa", "jangan ke situ dulu", "lari lari lari gila", "udah aman kita lanjut"];
const words = LINES.flatMap((line, n) => line.split(" ").map((text, i) => ({ text, start: n * 2.6 + i * 0.4, end: n * 2.6 + i * 0.4 + 0.3 })));

function openEditor(more: Record<string, unknown> = { words }) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p1", name: "Talks", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [{ id: "talk", name: "Talk", type: "video", duration: 60, url: "/media/talk.mp4", ...more } as never] });
	return editor;
}
async function render() {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const Bin = () => {
		const open = useFindMoments((state) => state.open);
		return open ? <FindMoments mediaId={open.mediaId} /> : <p data-bin="">bin</p>;
	};
	openFindMoments({ projectId: "p1", mediaId: "talk" });
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Bin /><SourceView /></LocaleProvider>); });
}
const find = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const row = (n: number) => find(`[data-row="${n}"]`) as HTMLElement;
const chosen = () => all("[data-word]").filter((word) => word.className.includes("bg-primary/30")).map((word) => word.textContent?.trim()).join(" ");
const grid = () => find("[data-moments-text]") as HTMLElement;
const click = (target: Element, more: object = {}) => act(async () => { target.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, ...more }) as never); });
const press = (key: string, more: object = {}, target: Element = grid()) => act(async () => { target.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }) as never); });
const type = (text: string) => act(async () => {
	const field = find("input") as HTMLInputElement;
	Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")?.set?.call(field, text);
	field.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
});
const main = (editor: ReturnType<typeof openEditor>) => editor.scenes.getScenes().find(({ isMain }) => isMain)?.tracks.main.elements ?? [];

test("a click on a line chooses it and plays from the word; Shift goes on to another line; Enter adds it", async () => {
	const editor = openEditor();
	await render();
	const count = main(editor).length;
	expect(all("[data-row]")).toHaveLength(LINES.length + 1);
	expect(row(6).textContent).toContain("quiet for 0:4");
	expect(find("[data-passage]")).toBeNull();
	await click(row(2).querySelectorAll("[data-word]")[1]);
	expect(chosen()).toBe(LINES[2]);
	expect(player).toEqual(["5.60", "play"]);
	player = [];
	await click(row(4), { shiftKey: true });
	expect(chosen()).toBe(LINES.slice(2, 5).join(" "));
	expect(player).toEqual([]);
	expect(find("[data-passage]")?.textContent).toContain("· 7 s");
	expect(find("[data-passage]")?.textContent).toContain("shorter than 20 s");
	await press("Enter");
	const added = main(editor).at(-1);
	expect(main(editor)).toHaveLength(count + 1);
	expect(added).toMatchObject({ type: "video", mediaId: "talk" });
	expect((added?.trimStart ?? 0) / TICKS_PER_SECOND).toBeCloseTo(5.05, 1);
	expect(find("[data-added]")?.textContent).toContain("at the end of Main");
	expect(chosen()).toBe("");
	expect(dom.document.activeElement).toBe(grid() as never);
	// What is on the timeline is marked, until it is taken back.
	expect(row(3).textContent).toContain("On the timeline");
	await act(async () => { editor.command.undo(); });
	expect(main(editor)).toHaveLength(count);
	expect(row(3).textContent).not.toContain("On the timeline");
	// What was added is not taken along with the next one: Shift starts anew, with a click and with the arrows.
	await click(row(5), { shiftKey: true });
	expect(chosen()).toBe(LINES[5]);
	await press("Escape");
	await press("ArrowUp", { shiftKey: true });
	expect(chosen()).toBe(LINES.slice(4).join(" "));
	await press("ArrowUp", { shiftKey: true });
	expect(chosen()).toBe(LINES.slice(3).join(" "));
});

test("after a click on a button the keys are the text's again", async () => {
	openEditor();
	await render();
	const button = async (selector: string, detail: number) => {
		const target = find(selector) as HTMLElement;
		target.focus();
		await click(target, { detail });
		return dom.document.activeElement === (grid() as never);
	};
	await click(row(2));
	expect(await button("[data-passage] button", 1)).toBe(true);
	// From the keyboard the focus stays on the button, to press it again.
	expect(await button("[data-nudge='end1']", 0)).toBe(false);
	// Unless the button goes with its press.
	await act(async () => { useSourceView.getState().setMarks({ in: 2.5, out: 5.35 }); });
	expect(await button("[data-cut-word] button", 0)).toBe(true);
	expect(find("[data-cut-word]")).toBeNull();
});

test("Back shows the bin, also right after it was used before", async () => {
	openEditor();
	await render();
	for (let i = 0; i < 2; i++) {
		await click(find("[data-moments-back]") as HTMLElement);
		expect(find("[data-bin]")).not.toBeNull();
		await act(async () => { openFindMoments({ projectId: "p1", mediaId: "talk" }); });
		expect(row(0).textContent).toContain("halo");
	}
});

test("In and Out in the source view choose the words between them, and the other way round", async () => {
	openEditor();
	await render();
	await act(async () => { useSourceView.getState().setMarks({ in: 2.5, out: 6.2 }); });
	expect(chosen()).toBe("kita main game horor eh itu suara");
	// One end by a word, heard; the marks go along.
	await press("ArrowRight", { ctrlKey: true, shiftKey: true });
	expect(chosen()).toBe("kita main game horor eh itu suara apa");
	expect(useSourceView.getState().marks.out).toBeCloseTo(6.95, 1);
	expect(player).toContain("play");
	await press("ArrowRight", { altKey: true, shiftKey: true });
	expect(chosen()).toBe("main game horor eh itu suara apa");
	await act(async () => { sourceViewTakes("mark-in"); });
	expect(useSourceView.getState().marks.in).toBeCloseTo(at, 5);
	// An end inside a word says so, and can take the whole word.
	await act(async () => { useSourceView.getState().setMarks({ in: 2.5, out: 5.35 }); });
	expect(find("[data-cut-word]")?.textContent).toContain("eh");
	await click(find("[data-cut-word] button") as HTMLElement);
	expect(chosen()).toBe("kita main game horor eh");
	expect(find("[data-cut-word]")).toBeNull();
	await press("Escape");
	expect(useSourceView.getState().marks).toEqual({ in: null, out: null });
	await press("Escape");
	expect(useSourceView.getState().mediaId).toBeNull();
});

test("Space plays what is chosen and stops at its end; a click on a quiet stretch plays from there", async () => {
	openEditor();
	await render();
	await act(async () => { useSourceView.getState().setMarks({ in: 2.5, out: 6.2 }); });
	await press(" ");
	expect(player).toEqual(["2.50", "play"]);
	const video = find("video") as HTMLVideoElement;
	const says = (name: string) => act(async () => { video.dispatchEvent(new dom.Event(name) as never); });
	await says("play");
	// On its way the browser waited for the file; then the end is there.
	await says("waiting");
	at = 6.2;
	await says("playing");
	expect(player).toEqual(["2.50", "play", "pause"]);
	await says("pause");
	// Seeking by hand forgets the end.
	await press(" ");
	await act(async () => { sourceViewTakes("seek-forward"); });
	player = [];
	at = 6.3;
	await says("playing");
	expect(player).toEqual([]);
	await click(row(6));
	// It plays already, so it goes on from there.
	expect(player).toEqual([(LINES.length * 2.6 - 1.1).toFixed(2)]);
	expect(chosen()).toBe("");
});

test("the search goes to the hits; similar ones are shown apart; the place and the search stay", async () => {
	openEditor();
	await render();
	expect(dom.document.activeElement).toBe(find("input") as never);
	await type("kita");
	expect(find("[data-hit-count]")?.textContent).toBe("1 of 2");
	expect(row(1).dataset.active).toBe("true");
	expect(player).toEqual(["2.60"]);
	await press("Enter", {}, find("input") as HTMLElement);
	expect(find("[data-hit-count]")?.textContent).toBe("2 of 2");
	expect(row(5).dataset.active).toBe("true");
	await press("ArrowUp", { altKey: true });
	expect(find("[data-hit-count]")?.textContent).toBe("1 of 2");
	await type("jangen");
	expect(dom.document.body.textContent).toContain("No exact match. These sound similar:");
	expect(row(3).dataset.active).toBe("true");
	await type("zzz");
	expect(find("[data-no-hit]")).not.toBeNull();
	await type("");
	expect(find("[data-hit-count]")).toBeNull();
	await type("situ");
	await act(async () => { closeFindMoments(); });
	expect(find("[data-bin]")).not.toBeNull();
	expect(placeIn("talk")).toBeCloseTo(7.8, 5);
	await act(async () => { openFindMoments({ projectId: "p1", mediaId: "talk" }); });
	expect((find("input") as HTMLInputElement).value).toBe("situ");
	expect(row(3).dataset.active).toBe("true");
});

test("its keys are its own after a mouse click too, and the rest stay the editor's", async () => {
	openEditor();
	await render();
	for (const key of ["enter", "delete", "backspace", "shift+delete", "ctrl+x", "space", "up", "shift+down", "escape", "ctrl+f"]) expect(isKeyForFocusedControl({ element: grid(), key })).toBe(true);
	for (const key of ["i", "o", "j", "k", "l", "left", "right", "shift+left", "ctrl+z"]) expect(isKeyForFocusedControl({ element: grid(), key })).toBe(false);
});

test("without words it says why and what to do", async () => {
	const editor = openEditor({});
	await render();
	const text = () => find("[data-moments-state]")?.textContent ?? "";
	// The recording is beside it, so a part can be marked by hand.
	expect(useSourceView.getState().mediaId).toBe("talk");
	expect(text()).toContain("Get words first");
	expect(text()).toContain("Open Setup");
	await act(async () => { useTakeWordsRuns.setState({ talk: { name: "Talk", projectId: "p1", waiting: false, part: 3, parts: 8 } }); });
	expect(text()).toContain("3");
	expect(text()).toContain("Cancel");
	await act(async () => { useTakeWordsRuns.setState({}, true); useTakeWordsStatus.setState({ talk: "failed" }, true); });
	expect(text()).toContain("Could not get the words");
	await act(async () => { useTakeWordsStatus.setState({}, true); editor.media.setAssets({ assets: [{ ...editor.media.getAssets()[0], words: [] }] }); });
	expect(text()).toContain("No speech was heard in this recording");
	await act(async () => { editor.media.setAssets({ assets: [{ ...editor.media.getAssets()[0], words }] }); });
	expect(row(0).textContent).toContain("halo");
	// Deleted: the bin again.
	await act(async () => { editor.media.setAssets({ assets: [] }); });
	expect(find("[data-bin]")).not.toBeNull();
});
