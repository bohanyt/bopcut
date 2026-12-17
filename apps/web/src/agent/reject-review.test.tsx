import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import type { TScene, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { NotesList } = await import("@/timeline/bookmarks/components/notes-list");
const { useAppliedDraft, showAppliedDraft } = await import("./applied-draft");
const { computeAgentDraft } = await import("./draft");
const { AgentDraftCommand } = await import("./draft-command");
const { cutsIn } = await import("./draft-cuts");

const dom = new Window({ url: "http://localhost:3000/" });
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
let said: string[] = [], spies: { mockRestore: () => void }[] = [];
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
beforeEach(() => {
	said = [];
	const say = (title: unknown, options?: { description?: unknown }) => { said.push(`${title} | ${options?.description}`); return ""; };
	spies = [spyOn(toast, "success").mockImplementation(say as never), spyOn(toast, "info").mockImplementation(say as never)];
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	for (const spy of spies) spy.mockRestore();
	useAppliedDraft.setState({ draft: null, session: [] });
	EditorCore.reset();
});

const T = (seconds: number) => seconds * TICKS_PER_SECOND;
const text = (id: string, start: number, duration: number) => ({
	id, agentId: id, type: "text", name: id, startTime: T(start), duration: T(duration), trimStart: 0, trimEnd: 0, params: { content: id, color: "#ffffff" },
}) as unknown as TimelineElement;

/** An editor with three captions after this draft was applied to them, and the notes list open. */
async function afterDraft(ops: object[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [text("a", 0, 4), text("b", 4, 4), text("c", 8, 2)] }], audio: [] },
	}] as unknown as TScene[];
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } } } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const before = editor.scenes.getScenes();
	const { scenes: after, results } = computeAgentDraft({ scenes: before, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	expect(results.every(({ ok }) => ok)).toBe(true);
	const command = new AgentDraftCommand({ before, after, selection: [], openBefore: "main" });
	editor.command.asAgent(() => editor.command.execute({ command }));
	showAppliedDraft({ projectId: "p", label: null, applied: results.length, failed: 0, rootSceneId: "main", elsewhere: null, before, after, cuts: cutsIn(results), ripple: false, mediaName: new Map(), command });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><NotesList /></LocaleProvider>); });
	return editor;
}
const click = (selector: string) => act(async () => { (dom.document.querySelector(selector) as unknown as HTMLElement).click(); });
const clips = () => EditorCore.getInstance().scenes.getActiveScene().tracks.overlay[0].elements.map(({ name, startTime, duration, params }) => `${name} ${startTime / T(1)}-${(startTime + duration) / T(1)}${params.color === "#ffffff" ? "" : " red"}`);
const note = () => EditorCore.getInstance().scenes.getActiveScene().bookmarks[0];

const CUT = { op: "cut", start: 3, end: 5 };
const SURE = { op: "note", text: "Cut here?", start: 3, review: true };
const RED = { op: "set", match: { agentId: "c" }, params: { color: "#ff0000" } };

test("Reject takes the edit back at once as one Undo step, and leaves the rest of the draft", async () => {
	const editor = await afterDraft([RED, CUT, SURE]);
	expect(useAppliedDraft.getState().draft?.cuts).toEqual([{ start: T(3), end: T(5), removed: 0, trimmed: 2 }]);
	expect(clips()).toEqual(["a 0-3", "b 3-6", "c 6-8 red"]);
	await click("[data-review-reject]");
	expect(clips()).toEqual(["a 0-4", "b 4-8", "c 8-10 red"]);
	expect(note()).toMatchObject({ review: "rejected", resolved: true });
	expect(said).toEqual(["Edit undone | Undo brings it back."]);
	expect(dom.document.querySelector("[data-note-time]")).toBeNull();
	// Nobody is marked as having edited these clips by hand.
	expect(editor.scenes.getActiveScene().tracks.overlay[0].elements.some((element) => "humanFields" in element)).toBe(false);
	await act(async () => { editor.command.undo(); });
	expect(clips()).toEqual(["a 0-3", "b 3-6", "c 6-8 red"]);
	expect(note()).toMatchObject({ review: "open", resolved: false });
	await act(async () => { editor.command.redo(); });
	expect(clips()).toEqual(["a 0-4", "b 4-8", "c 8-10 red"]);
});

test("where it cannot, the note waits for the agent, and says why", async () => {
	const editor = await afterDraft([{ ...RED, match: { agentId: "b" } }, CUT, SURE]);
	const made = clips();
	await click("[data-review-reject]");
	expect(clips()).toEqual(made);
	expect(note()).toMatchObject({ review: "rejected", resolved: false });
	expect(said.pop()).toBe("Rejected, not undone yet | Other edits of the same draft depend on it. Send your notes to your AI and it undoes the edit.");
	expect(dom.document.querySelector("[data-review-keep-after-all]")).not.toBeNull();
	// The page was loaded again since: the draft is not known any more.
	await act(async () => { editor.command.undo(); });
	useAppliedDraft.setState({ draft: null, session: [] });
	await click("[data-review-reject]");
	expect(clips()).toEqual(made);
	expect(said.pop()).toStartWith("Rejected, not undone yet | The editor no longer has what this edit changed.");
});

test("all that a draft did goes back when it did one thing", async () => {
	await afterDraft([{ op: "cut", start: 7, end: 10 }, { ...SURE, start: 6.5 }]);
	expect(clips()).toEqual(["a 0-4", "b 4-7"]);
	await click("[data-review-reject]");
	expect(clips()).toEqual(["a 0-4", "b 4-8", "c 8-10"]);
});
