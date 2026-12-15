import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import type { Bookmark } from "@/timeline/types";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { notesPrompt, startPrompt } = await import("@/agent/components/connect-ai");
const { activityKey } = await import("@/agent/components/ai-indicator");
const { mcpOutcome, noteMcpCall, noteMcpClient, projectActivity, resetMcpPresence } = await import("@/agent/mcp-presence");
const { noteBookmarks, notesToHandOff, openPersonNotes } = await import("@/timeline/bookmarks/open-notes");
const { NotesList } = await import("@/timeline/bookmarks/components/notes-list");
const { BriefView } = await import("./components/brief-view");

const at = (seconds: number) => mediaTimeFromSeconds({ seconds });
const BOOKMARKS: Bookmark[] = [
	{ id: "n3", time: at(9), note: "Cut this pause", author: "user" },
	{ id: "n1", time: at(2), note: "Louder here", author: "user", replies: [{ id: "r1", text: "Raised it 3 dB", author: "agent", createdAt: "" }] },
	{ id: "n2", time: at(5), note: "Please check this part.", author: "agent" },
	{ id: "n4", time: at(7), note: "Done one", author: "user", resolved: true },
	{ id: "b5", time: at(11) },
];

describe("the handoff to the AI app", () => {
	test("open notes are the noted, unresolved bookmarks by time; the notes prompt counts the person's own", () => {
		expect(noteBookmarks(BOOKMARKS).map((bookmark) => bookmark.id)).toEqual(["n1", "n2", "n3"]);
		expect(noteBookmarks(BOOKMARKS, { resolved: true }).map((bookmark) => bookmark.id)).toEqual(["n1", "n2", "n4", "n3"]);
		expect(openPersonNotes(BOOKMARKS)).toBe(2);
		const prompt = notesPrompt({ id: "p1", name: "Part 3" }, 2);
		expect(prompt).toContain('"Part 3" (id p1), call get_notes and work through the 2 open notes');
		expect(prompt).toContain("reply-note");
		expect(notesPrompt({ id: "p1", name: "Part 3" }, 1)).toContain("the 1 open note:");
		expect(prompt).not.toContain("rejected");
	});

	test("reviews the person rejected go to the AI app too, to be undone (#1424)", () => {
		const rejected = (id: string, extra: Partial<Bookmark> = {}) => ({ id, time: at(20), note: "Tight cut", author: "agent", review: "rejected", ...extra }) as Bookmark;
		const notes = [...BOOKMARKS, rejected("r1"), rejected("r2", { resolved: true }), rejected("r3", { review: "open" })];
		expect(notesToHandOff(notes)).toEqual({ open: 2, rejected: 1 });
		const both = notesPrompt({ id: "p1", name: "Part 3" }, 2, 1);
		expect(both).toContain("work through the 2 open notes");
		expect(both).toContain('rejected 1 edit you staged for review (review:"rejected"). Those notes are not requests: undo each edit in a draft, then resolve its note with a resolve-note op.');
		// A rejected review without text is not shown to the agent, so it is not counted.
		expect(notesToHandOff([rejected("r4", { note: " " })])).toEqual({ open: 0, rejected: 0 });
		const only = notesPrompt({ id: "p1", name: "Part 3" }, 0, 2);
		expect(only).toContain("call get_notes. The person rejected 2 edits");
		expect(only).not.toContain("open note");
	});

	test("a change says it applied only when its answer confirmed it", () => {
		const answer = (value: unknown) => ({ content: [], structuredContent: value });
		expect(mcpOutcome("submit_draft", answer({ answered: true, applied: true }))).toBe("applied");
		expect(mcpOutcome("get_draft_result", answer({ answered: true, applied: false }))).toBe("notApplied");
		expect(mcpOutcome("submit_draft", answer({ answered: false, waiting: true }))).toBeUndefined();
		expect(mcpOutcome("apply_ops", answer({ seq: 4, applied: 2, refused: [] }))).toBe("applied");
		expect(mcpOutcome("apply_ops", answer({ seq: 4, applied: 0, refused: [{}] }))).toBe("notApplied");
		expect(mcpOutcome("read_timeline", answer({ answered: true, applied: true }))).toBeUndefined();
		expect(mcpOutcome("submit_draft", { content: [{ type: "text", text: "No such project." }], isError: true })).toBeUndefined();

		resetMcpPresence();
		noteMcpClient({ name: "agent-app" });
		noteMcpCall("submit_draft", "p1", 1000);
		expect(projectActivity("p1")).toEqual({ client: { name: "agent-app" }, tool: "submit_draft", at: 1000 });
		noteMcpCall("submit_draft", "p1", 2000, "applied");
		expect(projectActivity("p1")?.outcome).toBe("applied");
		resetMcpPresence();

		expect(activityKey({ tool: "submit_draft" })).toBe("aiTool.draftSent");
		expect(activityKey({ tool: "submit_draft", outcome: "applied" })).toBe("aiTool.draftApplied");
		expect(activityKey({ tool: "get_draft_result", outcome: "notApplied" })).toBe("aiTool.draftNotApplied");
		expect(activityKey({ tool: "apply_ops" })).toBe("aiTool.editing");
		expect(activityKey({ tool: "apply_ops", outcome: "applied" })).toBe("aiTool.opsApplied");
		expect(activityKey({ tool: "some_new_tool" })).toBeNull();
		expect(activityKey({ tool: "set_script" })).toBe("aiTool.script");
		expect(activityKey({ tool: "set_script", outcome: "applied" })).toBe("aiTool.scriptSaved");
		expect(mcpOutcome("set_script", answer({ lines: 3, coded: 3, updatedAt: "" }))).toBe("applied");
	});
});

const dom = new Window({ url: "http://localhost:3000/" });
const copied: string[] = [];
Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	HTMLTextAreaElement: dom.HTMLTextAreaElement,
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
	copied.length = 0;
	EditorCore.reset();
});

/** An editor with the fixture's scenes and these bookmarks on the main scene. */
function openProject(bookmarks: Bookmark[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture().map((scene) => (scene.id === "main" ? { ...scene, bookmarks } : scene));
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p1", name: "Part 3", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

async function render(node: React.ReactNode) {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}
const buttons = () => [...dom.document.querySelectorAll("button")] as unknown as HTMLButtonElement[];
const button = (text: string) => buttons().find((entry) => entry.textContent === text);

describe("the notes list", () => {
	test("lists the open notes by time with the latest reply; jump seeks, Resolve takes one off", async () => {
		const editor = openProject(BOOKMARKS);
		await render(<NotesList />);
		const items = () => [...dom.document.querySelectorAll("[data-note-time]")].map((item) => item.getAttribute("data-note-time"));
		expect(items()).toEqual(["2", "5", "9"]);
		const first = dom.document.querySelector("[data-note-time]")!;
		expect(first.textContent).toContain("Louder here");
		expect(first.textContent).toContain("AI: Raised it 3 dB");

		await act(async () => { (dom.document.querySelector('[aria-label="Go to the note at 0:09"]') as unknown as HTMLButtonElement).click(); });
		expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(9, 3);

		await act(async () => { (first.querySelector("button:last-child") as unknown as HTMLButtonElement).click(); });
		expect(items()).toEqual(["5", "9"]);
		expect(editor.scenes.getActiveScene().bookmarks.find((bookmark) => bookmark.id === "n1")?.resolved).toBe(true);

		// The resolved ones come back with the switch.
		await act(async () => { (dom.document.querySelector("[data-notes-resolved]") as unknown as HTMLButtonElement).click(); });
		expect(items()).toEqual(["2", "5", "7", "9"]);
	});

	test("hands its notes to the AI app with the Brief's prompt, and says where to paste it (#1730)", async () => {
		const rejected = { id: "r1", time: at(20), note: "Tight cut", author: "agent", review: "rejected" } as Bookmark;
		const editor = openProject([...BOOKMARKS, rejected]);
		// Inside a compound clip: the root timeline's notes and rejected reviews count, as in the Brief.
		const { compound } = editor.timeline.createCompound({ elements: [{ trackId: "t-text", elementId: "title" }] });
		await editor.scenes.enterCompound(compound);
		await render(<NotesList />);
		await act(async () => { button("Send notes to your AI")?.click(); });
		expect(copied).toEqual([notesPrompt({ id: "p1", name: "Part 3" }, 2, 1)]);
		expect(button("Copied. Paste it in your AI.")).toBeDefined();
	});

	test("with nothing to hand over, the notes list offers no prompt", async () => {
		openProject(BOOKMARKS.map((bookmark) => (bookmark.author === "user" ? { ...bookmark, resolved: true } : bookmark)));
		await render(<NotesList />);
		// The AI's own note is listed, but is not a request.
		expect(dom.document.querySelectorAll("[data-note-time]")).toHaveLength(1);
		expect(button("Send notes to your AI")).toBeUndefined();
	});

	test("inside a compound clip the root timeline's notes follow under its name: Resolve works there, a jump goes back there", async () => {
		const editor = openProject(BOOKMARKS);
		const { compound, sceneId } = editor.timeline.createCompound({ elements: [{ trackId: "t-text", elementId: "title" }] });
		await editor.scenes.enterCompound(compound);
		expect(editor.scenes.getActiveScene().id).toBe(sceneId);
		await render(<NotesList />);
		const rootList = () => dom.document.querySelector("[data-root-notes]");
		const rootItems = () => [...(rootList()?.querySelectorAll("[data-note-time]") ?? [])].map((item) => item.getAttribute("data-note-time"));
		expect(rootItems()).toEqual(["2", "5", "9"]);
		expect(rootList()?.textContent).toContain("Notes in main");
		expect(dom.document.body.textContent).not.toContain("No open notes.");

		// Resolve marks the root timeline's note, and the compound clip stays open.
		await act(async () => { (rootList()?.querySelector("[data-note-time] button:last-child") as unknown as HTMLButtonElement).click(); });
		expect(editor.scenes.getActiveScene().id).toBe(sceneId);
		expect(editor.scenes.getScenes().find((scene) => scene.id === "main")?.bookmarks.find((bookmark) => bookmark.id === "n1")?.resolved).toBe(true);
		expect(rootItems()).toEqual(["5", "9"]);

		// A jump leaves the compound clip for the root timeline, at the note's time.
		await act(async () => {
			(dom.document.querySelector('[aria-label="Go to the note at 0:09"]') as unknown as HTMLButtonElement).click();
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(editor.scenes.getActiveScene().id).toBe("main");
		expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(9, 3);
		// Back on the root timeline its notes are the list itself.
		expect(rootList()).toBeNull();
		expect([...dom.document.querySelectorAll("[data-note-time]")].map((item) => item.getAttribute("data-note-time"))).toEqual(["5", "9"]);
	});

	test("a note the AI staged for review has Play, Keep and Reject in place of Resolve", async () => {
		const editor = openProject([
			{ id: "r1", time: at(4), note: "Tight cut after the laugh", author: "agent", review: "open", resolved: false },
			{ id: "r2", time: at(6), note: "B-roll of the map", author: "agent", review: "open", resolved: false },
		]);
		await render(<NotesList />);
		const item = (time: string) => dom.document.querySelector(`[data-note-time="${time}"]`)!;
		expect(item("4").textContent).toContain("Needs review");
		expect(item("4").textContent).not.toContain("Resolve");
		// Play listens from a moment before the note.
		const play = spyOn(editor.playback, "play").mockImplementation(() => {});
		await act(async () => { (item("4").querySelector('[aria-label="Play from just before"]') as unknown as HTMLButtonElement).click(); });
		expect(mediaTimeToSeconds({ time: editor.playback.getCurrentTime() })).toBeCloseTo(2.5, 3);
		expect(play).toHaveBeenCalledTimes(1);
		play.mockRestore();
		// Keep resolves it; Reject leaves it open for the AI to undo the edit.
		await act(async () => { (item("4").querySelector("[data-review-keep]") as unknown as HTMLButtonElement).click(); });
		await act(async () => { (item("6").querySelector("[data-review-reject]") as unknown as HTMLButtonElement).click(); });
		const notes = editor.scenes.getActiveScene().bookmarks;
		expect(notes.find((bookmark) => bookmark.id === "r1")).toMatchObject({ review: "kept", resolved: true });
		expect(notes.find((bookmark) => bookmark.id === "r2")).toMatchObject({ review: "rejected", resolved: false });
		expect([...dom.document.querySelectorAll("[data-note-time]")].map((entry) => entry.getAttribute("data-note-time"))).toEqual(["6"]);
		expect(item("6").textContent).toContain("Rejected: the AI undoes it");
		// No Resolve: resolving it by hand would hide the rejection from the AI and leave the edit. The
		// person can still keep it after all.
		expect(item("6").textContent).not.toContain("Resolve");
		await act(async () => { (item("6").querySelector("[data-review-keep-after-all]") as unknown as HTMLButtonElement).click(); });
		expect(editor.scenes.getActiveScene().bookmarks.find((bookmark) => bookmark.id === "r2")).toMatchObject({ review: "kept", resolved: true });
	});

	test("says so when there are none", async () => {
		openProject([]);
		await render(<NotesList />);
		expect(dom.document.body.textContent).toContain("No open notes.");
	});
});

describe("the Brief", () => {
	test("copies the start prompt, and the notes prompt while the person has open notes; the remark waits behind + remark", async () => {
		openProject(BOOKMARKS);
		const brief = { goal: "A 30 s teaser", sources: [], updatedAt: "2026-11-30T00:00:00.000Z" };
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json(brief)) as never);
		try {
			await render(<BriefView />);
			await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
			await act(async () => { button("Copy prompt for AI")!.click(); });
			await act(async () => { button("Copy notes prompt (2)")!.click(); });
			expect(copied).toEqual([startPrompt({ id: "p1", name: "Part 3" }), notesPrompt({ id: "p1", name: "Part 3" }, 2)]);

			expect(dom.document.querySelector('[aria-label="Remark"]')).toBeNull();
			const add = button("Add source")!;
			expect(add.parentElement?.querySelector("input")).not.toBeNull();
			await act(async () => { button("+ remark")!.click(); });
			expect(dom.document.querySelector('[aria-label="Remark"]')).not.toBeNull();
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("a rejected review alone still offers the notes prompt, asking to undo it (#1424)", async () => {
		openProject([{ id: "r1", time: at(3), note: "Tight cut", author: "agent", review: "rejected" }]);
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ goal: "", sources: [], updatedAt: "2026-11-30T00:00:00.000Z" })) as never);
		try {
			await render(<BriefView />);
			await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
			await act(async () => { button("Copy notes prompt (1)")!.click(); });
			expect(copied).toEqual([notesPrompt({ id: "p1", name: "Part 3" }, 0, 1)]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("inside a compound clip the root timeline's notes and rejected reviews still offer the notes prompt (#1424)", async () => {
		const editor = openProject([...BOOKMARKS, { id: "r1", time: at(3), note: "Tight cut", author: "agent", review: "rejected" }]);
		const { compound } = editor.timeline.createCompound({ elements: [{ trackId: "t-text", elementId: "title" }] });
		await editor.scenes.enterCompound(compound);
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ goal: "", sources: [], updatedAt: "2026-11-30T00:00:00.000Z" })) as never);
		try {
			await render(<BriefView />);
			await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
			await act(async () => { button("Copy notes prompt (3)")!.click(); });
			expect(copied).toEqual([notesPrompt({ id: "p1", name: "Part 3" }, 2, 1)]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("a goal changed elsewhere while the person types is shown, not overwritten; they pick which stays", async () => {
		openProject([]);
		const { promises: fs } = await import("node:fs");
		const os = await import("node:os");
		const path = await import("node:path");
		const { handleBriefGet, handleBriefPost } = await import("./brief-route");
		const { readBrief } = await import("./brief-store-server");
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "brief-view-"));
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(new URL(String(input), "http://localhost:3000"), init);
			return request.method === "POST" ? handleBriefPost(request, workspace) : handleBriefGet(request, workspace);
		}) as never);
		const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
		// The saves write real files: wait until the tab shows the answer.
		const until = async (check: () => boolean) => {
			for (let tries = 0; tries < 100 && !check(); tries++) await settle();
			expect(check()).toBe(true);
		};
		const goal = () => dom.document.querySelector("#brief-goal") as unknown as HTMLTextAreaElement;
		try {
			await render(<BriefView />);
			await settle();
			await act(async () => {
				Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(goal(), "Human goal typing");
				goal().dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			});
			// Another tab (or the AI editing the file) saves a goal before this one is saved.
			await handleBriefPost(new Request("http://localhost:3000/api/agent/brief?projectId=p1", { method: "POST", body: JSON.stringify({ goal: "Agent goal", sources: [], base: null }) }), workspace);
			// The person alt-tabs: the pending save goes out.
			await act(async () => { dom.window.dispatchEvent(new dom.Event("blur") as never); });
			await until(() => dom.document.querySelector('[role="alert"]') !== null);
			expect((await readBrief(workspace, "p1")).goal).toBe("Agent goal");
			expect(goal().value).toBe("Human goal typing");
			const alert = dom.document.querySelector('[role="alert"]');
			expect(alert?.textContent).toContain("changed elsewhere");
			expect(alert?.textContent).toContain("Agent goal");
			// Coming back does not hide it or replace the typing.
			await act(async () => { dom.window.dispatchEvent(new dom.Event("focus") as never); });
			await settle();
			expect(goal().value).toBe("Human goal typing");

			await act(async () => { button("Keep mine")!.click(); });
			await until(() => dom.document.querySelector('[role="status"]')?.textContent?.startsWith("Saved") === true);
			expect((await readBrief(workspace, "p1")).goal).toBe("Human goal typing");
			expect(dom.document.querySelector('[role="alert"]')).toBeNull();

			// The other way round: the saved one replaces the typing, and nothing is written.
			await act(async () => {
				Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!.call(goal(), "Second draft");
				goal().dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			});
			await handleBriefPost(new Request("http://localhost:3000/api/agent/brief?projectId=p1", { method: "POST", body: JSON.stringify({ goal: "Other tab again", sources: [], base: null }) }), workspace);
			await act(async () => { dom.window.dispatchEvent(new dom.Event("blur") as never); });
			await until(() => button("Use the saved one") !== undefined);
			await act(async () => { button("Use the saved one")!.click(); });
			await settle();
			expect(goal().value).toBe("Other tab again");
			expect((await readBrief(workspace, "p1")).goal).toBe("Other tab again");
		} finally {
			fetchSpy.mockRestore();
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("at the cap Add is off and says why; removing one turns it back on", async () => {
		openProject([]);
		const sources = Array.from({ length: 200 }, (_, index) => ({ id: `s${index}`, kind: "note", value: `n${index}`, by: "person", addedAt: "" }));
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ goal: "", sources, updatedAt: "2026-11-30T00:00:00.000Z" })) as never);
		try {
			await render(<BriefView />);
			await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
			const input = dom.document.querySelector('[aria-label="Link"]') as unknown as HTMLInputElement | null;
			expect(input).not.toBeNull();
			await act(async () => {
				const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!;
				setValue.call(input, "one more");
				input!.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
			});
			expect(button("Add source")!.disabled).toBe(true);
			expect(dom.document.body.textContent).toContain("The Brief is full.");
			await act(async () => { input!.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as never); });
			expect(dom.document.querySelectorAll('[aria-label="Sources"] > li')).toHaveLength(200);
			const remove = dom.document.querySelector('[aria-label="Sources"] > li button') as unknown as HTMLButtonElement;
			await act(async () => { remove.click(); });
			expect(button("Add source")!.disabled).toBe(false);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("offers no notes prompt without open notes of the person", async () => {
		openProject(BOOKMARKS.filter((bookmark) => bookmark.author === "agent"));
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ goal: "", sources: [], updatedAt: "" })) as never);
		try {
			await render(<BriefView />);
			expect(button("Copy prompt for AI")).toBeDefined();
			expect(buttons().some((entry) => entry.textContent?.startsWith("Copy notes prompt"))).toBe(false);
		} finally {
			fetchSpy.mockRestore();
		}
	});
});
