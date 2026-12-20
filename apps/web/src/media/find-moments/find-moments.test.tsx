import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { decideOn, type Moment } from "@/candidates/moments";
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
const { tabStreamMessage } = await import("@/agent/tab-stream");
const { FindMoments } = await import("./find-moments");
const { playedOnce } = await import("./add");
const { MAX_PROMPT, momentsPrompt } = await import("./prompt");
const { momentsIn } = await import("./use-moments");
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
const restore: (() => void)[] = [];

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
	useFindMoments.setState({ open: null, view: "words", reading: null, queries: {} });
	useTakeWordsRuns.setState({}, true);
	useTakeWordsStatus.setState({}, true);
	for (const undo of restore.splice(0)) undo();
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

/** The server's side of the moments, for the recording "talk". */
function serveMoments(moments: Moment[]) {
	const server = { moments, sent: [] as Record<string, unknown>[], reads: 0, refuse: false, late: null as Promise<void> | null, lateMoments: moments };
	const spy = spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init?: RequestInit) => {
		if (init?.method !== "POST") {
			server.reads++;
			if (server.late) {
				await server.late;
				return Response.json({ goals: [], decisions: [], recordings: [{ mediaId: "talk", proposedAt: "", moments: server.lateMoments }] });
			}
		}
		else if (server.refuse) return new Response("{}", { status: 500 });
		else {
			const body = JSON.parse(String(init.body));
			server.sent.push(body);
			server.moments = body.action === "keep" ? [...server.moments, { id: `kept-${body.start}`, start: body.start, end: body.end, title: body.title, by: "person" }]
				: decideOn(server.moments, body.momentId, body.action) ?? server.moments;
		}
		return Response.json({ goals: [], decisions: [], recordings: [{ mediaId: "talk", proposedAt: "", moments: server.moments }] });
	}) as never);
	restore.push(() => spy.mockRestore());
	return server;
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const proposed = (): Moment[] => [
	{ id: "m1", start: 5, end: 12, title: "Scared by a sound", why: "They whisper, then run", by: "agent" },
	{ id: "m2", start: 0, end: 5, title: "Hello", by: "agent" },
];
const card = (id: string) => find(`[data-moment="${id}"]`);
const pressButton = async (id: string, label: string) => {
	const button = [...(card(id)?.querySelectorAll("button") ?? [])].find(({ textContent }) => textContent === label);
	expect(button).toBeDefined();
	await click(button as never);
	await settle();
};

test("the AI's moments are played, added with the ends the person gave them, and rejected", async () => {
	const server = serveMoments(proposed());
	const editor = openEditor();
	await render();
	await settle();
	expect(find("[data-view='moments']")?.textContent).toBe("Moments (2)");
	expect(find("[data-moments-list]")).toBeNull();
	await click(find("[data-view='moments']") as HTMLElement);
	expect(card("m1")?.textContent).toContain("AI · Scared by a sound");
	expect(card("m1")?.textContent).toContain("They whisper, then run");
	// The text stays behind it, where nothing in it can be reached.
	expect(grid().className).toContain("invisible");
	player = [];
	await pressButton("m1", "Play");
	expect(player).toEqual(["5.00", "play"]);
	expect(card("m1")?.dataset.chosen).toBe("true");
	expect(useSourceView.getState().marks).toEqual({ in: 5, out: 12 });
	// One word later, then added from below the list: the AI hears what was really used.
	await click(find("[data-nudge='start1']") as HTMLElement);
	expect(card("m1")?.dataset.chosen).toBe("true");
	const { in: from, out: to } = useSourceView.getState().marks;
	const count = main(editor).length;
	await click(find("[data-add-passage]") as HTMLElement);
	await settle();
	expect(main(editor)).toHaveLength(count + 1);
	expect(server.sent).toEqual([{ mediaId: "talk", momentId: "m1", action: "pick", start: from, end: to }]);
	expect(card("m1")?.textContent).toContain("On the timeline");
	expect(dom.document.activeElement).toBe(find("[data-moments-list]") as never);

	await pressButton("m2", "Reject");
	expect(server.sent.at(-1)).toEqual({ mediaId: "talk", momentId: "m2", action: "reject" });
	expect(dom.document.activeElement).toBe(find("[data-moments-list]") as never);
	expect(find("[data-view='moments']")?.textContent).toBe("Moments (1)");
	expect(find("details")?.textContent).toContain("Rejected (1)");
	await pressButton("m2", "Restore");
	expect(find("[data-view='moments']")?.textContent).toBe("Moments (2)");
	// A choice that was not saved says so.
	server.refuse = true;
	await pressButton("m2", "Reject");
	expect(find("[data-added]")?.textContent).toContain("could not be saved");
	// The search is of the words: Ctrl+F goes back to them.
	await press("f", { ctrlKey: true }, find("[data-moments-list]") as HTMLElement);
	expect(dom.document.activeElement).toBe(find("input") as never);
	await type("gila");
	expect(find("[data-moments-list]")).toBeNull();
	expect(row(4).dataset.active).toBe("true");
});

test("the lines of a moment are marked in the text, without its first line moving", async () => {
	const server = serveMoments(proposed());
	openEditor();
	await render();
	await settle();
	const marked = () => all("[data-in-moment]").map((line) => `${line.dataset.row} ${line.dataset.inMoment} ${line.title}`);
	const tops = all("[data-row]").map((line) => line.style.top);
	const marks = marked();
	expect(marks.some((mark) => mark.endsWith("AI · Scared by a sound"))).toBe(true);
	expect(marks.filter((mark) => mark.includes("AI · Hello"))[0]).toContain("0 start");
	expect(row(0).querySelector(".sr-only")?.textContent).toBe("AI · Hello: ");
	// A rejected one is a moment no more.
	await click(find("[data-view='moments']") as HTMLElement);
	await pressButton("m2", "Reject");
	expect(marked().some((mark) => mark.includes("Hello"))).toBe(false);
	expect(marked()).toHaveLength(marks.filter((mark) => !mark.includes("Hello")).length);
	expect(all("[data-row]").map((line) => line.style.top)).toEqual(tops);
	expect(server.sent).toHaveLength(1);
});

test("a passage is kept for later with Shift+Enter, and all kept ones are added as one step", async () => {
	const server = serveMoments([]);
	const editor = openEditor();
	await render();
	await settle();
	await click(row(2));
	await press("Enter", { shiftKey: true });
	await settle();
	expect(main(editor)).toHaveLength(1);
	expect(server.sent[0]).toMatchObject({ action: "keep", title: LINES[2] });
	expect(chosen()).toBe("");
	expect(find("[data-added]")?.textContent).toBe("Kept under Moments.");
	await click(row(0));
	await click(find("[data-keep]") as HTMLElement);
	await settle();
	await click(find("[data-view='moments']") as HTMLElement);
	expect(all("[data-moment]").map(({ textContent }) => textContent)).toEqual([expect.stringContaining(`You · ${LINES[2]}`), expect.stringContaining(`You · ${LINES[0]}`)]);
	const count = main(editor).length;
	await click(find("[data-add-kept]") as HTMLElement);
	await settle();
	const [first, second] = main(editor).slice(-2);
	expect(main(editor)).toHaveLength(count + 2);
	// In the order of the recording, one after another.
	expect(first.trimStart).toBeLessThan(second.trimStart);
	expect(Number(second.startTime)).toBe(first.startTime + first.duration);
	expect(server.sent.slice(-2).map(({ action }) => action)).toEqual(["pick", "pick"]);
	expect(find("[data-added]")?.textContent).toContain("Added 2 passages");
	await act(async () => { editor.command.undo(); });
	expect(main(editor)).toHaveLength(count);
	await pressButton(server.moments[0].id, "Remove");
	expect(all("[data-moment]")).toHaveLength(1);
});

test("moments that come while the person reads are counted and said, without moving the text", async () => {
	const server = serveMoments([]);
	openEditor();
	await render();
	await settle();
	await click(row(2));
	const line = row(2).dataset.active;
	server.moments = proposed();
	await act(async () => { tabStreamMessage("p2", "candidates", {}); });
	await settle();
	expect(server.reads).toBe(1);
	await act(async () => { tabStreamMessage("p1", "candidates", { mediaId: "talk" }); });
	await settle();
	expect(server.reads).toBe(2);
	expect(find("[data-view='moments']")?.textContent).toBe("Moments (2)");
	expect(find("[data-moments-news]")?.textContent).toContain("2 moments from your AI");
	expect(find("[data-moments-list]")).toBeNull();
	expect(row(2).dataset.active).toBe(line);
	expect(chosen()).toBe(LINES[2]);
});

test("a list read before a choice was saved does not bring the choice back", async () => {
	const server = serveMoments(proposed());
	openEditor();
	await render();
	await settle();
	await click(find("[data-view='moments']") as HTMLElement);
	let answer = () => {};
	const old = server.moments;
	server.late = new Promise<void>((resolve) => { answer = resolve; });
	await act(async () => { tabStreamMessage("p1", "candidates", {}); });
	await pressButton("m2", "Reject");
	expect(card("m2")?.closest("details")).not.toBeNull();
	server.lateMoments = old;
	server.late = null;
	await act(async () => { answer(); });
	await settle();
	expect(card("m2")?.closest("details")).not.toBeNull();
	// It read again instead.
	expect(server.reads).toBe(3);
});

test("a passage that covers several moments is all of them; a rejected one only when it is meant", () => {
	const [m1, m2] = proposed();
	const no: Moment = { id: "no", start: 20, end: 30, title: "no", by: "agent", state: "rejected" };
	expect(momentsIn([m1, m2, no], { from: 0, to: 40 }).map(({ id }) => id)).toEqual(["m1", "m2"]);
	expect(momentsIn([m1, m2, no], { from: 20, to: 29 }).map(({ id }) => id)).toEqual(["no"]);
	expect(momentsIn([m1, m2, no], { from: 7, to: 9 }).map(({ id }) => id)).toEqual(["m1"]);
	expect(playedOnce([{ from: 25, to: 40 }, { from: 10, to: 30 }, { from: 12, to: 20 }])).toEqual([{ from: 10, to: 30 }, { from: 30, to: 40 }]);
});

test("without words the moments are there to judge too", async () => {
	const server = serveMoments(proposed());
	const editor = openEditor({});
	await render();
	await settle();
	await pressButton("m1", "Add");
	expect(main(editor).at(-1)).toMatchObject({ mediaId: "talk" });
	expect(server.sent).toEqual([{ mediaId: "talk", momentId: "m1", action: "pick", start: 5, end: 12 }]);
});

test("the prompt says what is used, kept and rejected already, and stays short", () => {
	const project = { id: "p1", name: "Stream clips" }, recording = { id: "m1", name: "stream-part1.mp4", duration: 9670 };
	const first = momentsPrompt({ project, media: recording, moments: [], used: [], language: "Indonesian" });
	expect(first).toContain('Project "Stream clips" (id p1), recording "stream-part1.mp4" (media id m1, 2:41:10).');
	expect(first).not.toContain("I kept");
	expect(first).toContain("in Indonesian");
	const later = momentsPrompt({ project, media: recording, used: [{ from: 3726.4, to: 3752.2 }], language: "English", moments: [
		{ id: "a", start: 842, end: 880, title: "boss fight", by: "person" }, { id: "b", start: 1, end: 9, title: "no", by: "agent", state: "rejected" }, { id: "c", start: 20, end: 50, title: "waits", by: "agent" },
	] });
	expect(later).toContain('Already on the timeline: 1:02:06-1:02:33. I kept: 14:02-14:40 "boss fight". I rejected 1 (no need');
	expect(later).not.toContain("waits");
	const many = Array.from({ length: 200 }, (_, i): Moment => ({ id: `${i}`, start: i * 40, end: i * 40 + 30, title: "a long title that goes on and on and on".repeat(3), by: "person" }));
	const long = momentsPrompt({ project: { id: "x".repeat(128), name: "n".repeat(500) }, media: { ...recording, id: "y".repeat(128), name: "r".repeat(500) }, moments: many, used: many.map(({ start, end }) => ({ from: start, to: end })), language: "Indonesian" });
	expect(long.length).toBeLessThanOrEqual(MAX_PROMPT);
	expect(long).toContain("propose_candidates");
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
