import { afterEach, describe, expect, test } from "bun:test";
import os from "node:os";
import path from "node:path";
import type { EditorCore } from "@/core";
import { editHere, isViewOnly, startEditingTab } from "./editing-client";
import { useOpenTabs } from "./open-tabs";
import { isProjectOpen } from "./render-server";
import { tabStreamMessage } from "./tab-stream";
import { startAgentWake } from "./wake-client";
import { editingReleased, editingTab, handleEditing, handleWake, isTabOpening, OPENING_MS, resetWake, takeEditing } from "./wake-server";

afterEach(() => {
	resetWake();
	useOpenTabs.setState({ count: 1, viewOnly: null });
});

const UNWATCHED = path.join(os.tmpdir(), `bopcut-editing-unwatched-${process.pid}`);
const until = async (check: () => boolean, ms = 2000) => {
	const end = Date.now() + ms;
	while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
	return check();
};

/** Opens a tab's wake stream and collects what it is told: who edits, and requests to let go. */
function openTab(projectId: string, tab: string, as?: string) {
	const controller = new AbortController();
	const url = `http://127.0.0.1:3000/api/agent/wake?projectId=${projectId}&tab=${tab}${as ? `&as=${as}` : ""}`;
	const response = handleWake(new Request(url, { signal: controller.signal }), UNWATCHED);
	const tabs: { count: number; editor?: string | null }[] = [];
	const events: string[] = [];
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	const reading = (async () => {
		let text = "";
		for (;;) {
			const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
			if (done) return;
			text += decoder.decode(value);
			for (const match of text.matchAll(/event: (\w+)\ndata: (.+)\n\n/g)) {
				events.push(match[1]);
				if (match[1] === "tabs") tabs.push(JSON.parse(match[2]));
			}
			text = text.slice(text.lastIndexOf("\n\n") + 2);
		}
	})();
	return { tabs, events, last: () => tabs[tabs.length - 1], close: () => { controller.abort(); return reading; } };
}

describe("one editor per project: the server", () => {
	test("the first person's tab edits the project; a later one is told so", async () => {
		const first = openTab("p1", "a1", "editor");
		expect(editingTab("p1")).toBe("a1");
		const second = openTab("p1", "b1", "editor");
		expect(editingTab("p1")).toBe("a1");
		expect(await until(() => second.last()?.editor === "a1" && first.last()?.count === 2)).toBe(true);
		expect(first.last()).toEqual({ count: 2, editor: "a1" });
		// Another project is not held by it.
		const other = openTab("p2", "b2", "editor");
		expect(editingTab("p2")).toBe("b2");
		await Promise.all([first.close(), second.close(), other.close()]);
	});

	test("a tab that only shows the project, the hidden editor and an older page do not hold it", async () => {
		const viewer = openTab("p1", "v1", "viewer");
		const agent = openTab("p1", "g1", "agent");
		const old = openTab("p1", "o1");
		expect(editingTab("p1")).toBeNull();
		const person = openTab("p1", "a1", "editor");
		expect(editingTab("p1")).toBe("a1");
		expect(await until(() => viewer.last()?.editor === "a1" && agent.last()?.count === 4 && old.last()?.count === 4)).toBe(true);
		// Only a person's tab hears who edits.
		expect(agent.last()).toEqual({ count: 4 });
		expect(old.last()).toEqual({ count: 4 });
		await Promise.all([viewer.close(), agent.close(), old.close(), person.close()]);
	});

	test("the editing tab keeps the project while its stream reconnects, and loses it once no tab is left", async () => {
		const first = openTab("p1", "a1", "editor");
		const viewer = openTab("p1", "b1", "viewer");
		await first.close();
		// Its stream is down: nobody edits now, but the project is still its own when it comes back.
		expect(editingTab("p1")).toBeNull();
		const back = openTab("p1", "a1", "editor");
		expect(editingTab("p1")).toBe("a1");
		await Promise.all([back.close(), viewer.close()]);
		const next = openTab("p1", "c1", "editor");
		expect(editingTab("p1")).toBe("c1");
		await next.close();
	});

	test("a new tab edits the project when the tab that did is gone", async () => {
		const first = openTab("p1", "a1", "editor");
		const viewer = openTab("p1", "b1", "viewer");
		await first.close();
		const next = openTab("p1", "c1", "editor");
		expect(editingTab("p1")).toBe("c1");
		expect(await until(() => viewer.last()?.editor === "c1")).toBe(true);
		await Promise.all([viewer.close(), next.close()]);
	});

	test("Edit here asks the editing tab to save and let go, and waits for its answer", async () => {
		const first = openTab("p1", "a1", "editor");
		const viewer = openTab("p1", "b1", "viewer");
		let done: { released: boolean } | null = null;
		const taking = takeEditing({ projectId: "p1", tab: "b1" }).then((result) => { done = result; });
		expect(await until(() => first.events.includes("release"))).toBe(true);
		expect(viewer.events).not.toContain("release");
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(done).toBeNull();
		// Another tab's answer is not the editing tab's.
		editingReleased({ projectId: "p1", tab: "zz" });
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(done).toBeNull();
		editingReleased({ projectId: "p1", tab: "a1" });
		await taking;
		expect(done!).toEqual({ released: true });
		expect(editingTab("p1")).toBeNull();
		expect(await until(() => viewer.last()?.editor === null)).toBe(true);
		// The tab that asked loads again and is the next editor's stream to open.
		const again = openTab("p1", "b2", "editor");
		expect(editingTab("p1")).toBe("b2");
		await Promise.all([first.close(), viewer.close(), again.close()]);
	});

	test("Edit here does not wait for a tab that is gone, and gives up on one that does not answer", async () => {
		const first = openTab("p1", "a1", "editor");
		const viewer = openTab("p1", "b1", "viewer");
		expect(await takeEditing({ projectId: "p1", tab: "b1", waitMs: 40 })).toEqual({ released: false });
		expect(editingTab("p1")).toBeNull();
		await first.close();
		const second = openTab("p1", "c1", "editor");
		const taking = takeEditing({ projectId: "p1", tab: "b1", waitMs: 5000 });
		await second.close();
		expect(await taking).toEqual({ released: true });
		// Nobody edits it: nothing to wait for.
		expect(await takeEditing({ projectId: "p1", tab: "b1" })).toEqual({ released: true });
		await viewer.close();
	});

	test("a tab that only shows the project does not count as an open editor for agent work", async () => {
		const viewer = openTab("p1", "v1", "viewer");
		expect(isProjectOpen("p1")).toBe(false);
		const person = openTab("p1", "a1", "editor");
		expect(isProjectOpen("p1")).toBe(true);
		await Promise.all([viewer.close(), person.close()]);
	});

	test("with live sync on, every tab edits: none holds the project", async () => {
		const before = process.env.BOPENCUT_LIVE_SYNC;
		process.env.BOPENCUT_LIVE_SYNC = "1";
		try {
			const first = openTab("p1", "a1", "editor");
			const second = openTab("p1", "b1", "editor");
			expect(editingTab("p1")).toBeNull();
			expect(await until(() => second.last()?.count === 2)).toBe(true);
			expect(second.last()).toEqual({ count: 2 });
			await Promise.all([first.close(), second.close()]);
		} finally {
			if (before === undefined) delete process.env.BOPENCUT_LIVE_SYNC;
			else process.env.BOPENCUT_LIVE_SYNC = before;
		}
	});

	test("the editing requests: who edits, take and released", async () => {
		const first = openTab("p1", "a1", "editor");
		const get = await handleEditing(new Request("http://127.0.0.1:3000/api/agent/editing?projectId=p1"));
		expect(await get.json()).toEqual({ editor: "a1" });
		const post = (body: unknown) => handleEditing(new Request("http://127.0.0.1:3000/api/agent/editing", { method: "POST", body: JSON.stringify(body) }));
		expect((await post({ action: "take", projectId: "p1" })).status).toBe(400);
		expect((await post({ action: "other", projectId: "p1", tab: "b1" })).status).toBe(400);
		const taking = post({ action: "take", projectId: "p1", tab: "b1" });
		expect(await until(() => first.events.includes("release"))).toBe(true);
		expect(await (await post({ action: "released", projectId: "p1", tab: "a1" })).json()).toEqual({ ok: true });
		expect(await (await taking).json()).toEqual({ released: true });
		const foreign = await handleEditing(new Request("http://127.0.0.1:3000/api/agent/editing?projectId=p1", { headers: { origin: "https://example.com" } }));
		expect(foreign.status).toBe(403);
		await first.close();
	});

	test("a tab that just opened the project counts as open before its stream does, so a draft waits for it", async () => {
		const ask = (projectId: string) => handleEditing(new Request(`http://127.0.0.1:3000/api/agent/editing?projectId=${projectId}`));
		expect(isProjectOpen("p1")).toBe(false);
		await ask("p1");
		expect(isProjectOpen("p1")).toBe(true);
		expect(isProjectOpen("p2")).toBe(false);
		// A tab that never opens its stream (it was closed while loading) is forgotten.
		expect(isTabOpening("p1", Date.now() + OPENING_MS)).toBe(false);
		// Once its stream is open, only the stream says so: closed right after, nothing has it open.
		const tab = openTab("p1", "a1", "editor");
		expect(isProjectOpen("p1")).toBe(true);
		await tab.close();
		expect(await until(() => !isProjectOpen("p1"))).toBe(true);
		// The hidden editor's stream says nothing about the person's tab.
		await ask("p2");
		const agent = openTab("p2", "g1", "agent");
		await agent.close();
		expect(isTabOpening("p2")).toBe(true);
	});
});

/** A stand-in editor: one open project, its save manager's calls recorded. */
function fakeEditor(projectId: string | null = "p1") {
	const calls: string[] = [];
	let unsaved = 0;
	let project = projectId;
	const listeners = new Set<() => void>();
	const editor = {
		project: {
			getActiveOrNull: () => project ? { metadata: { id: project } } : null,
			subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
		},
		playback: { getIsPlaying: () => false, pause: () => {} },
		voiceOver: { finishForNavigation: () => null },
		save: {
			hasUnsavedChangesOf: () => unsaved > 0,
			settleProject: async (id: string) => { calls.push(`save ${id}`); unsaved--; return null; },
			discardProject: (id: string) => { calls.push(`discard ${id}`); },
		},
	};
	return {
		editor: editor as unknown as EditorCore, calls,
		edit: (count = 1) => { unsaved = count; },
		open: (id: string | null) => { project = id; for (const listener of [...listeners]) listener(); },
	};
}
const noServer = async () => new Response(null, { status: 503 });

describe("one editor per project: the tab", () => {
	test("a tab told that another tab edits its project stops saving and only shows it", () => {
		const fake = fakeEditor();
		const tab = startEditingTab({ editor: fake.editor, streamTab: "b1", fetchImpl: noServer, agentPage: false });
		expect(tab.mode.get()).toBe("editor");
		const modes: string[] = [];
		const off = tab.mode.subscribe(() => modes.push(tab.mode.get()));
		// Nobody, or this tab itself, or a stream that does not say (live sync): it goes on editing.
		tab.onTabs(2, null);
		tab.onTabs(2, "b1");
		tab.onTabs(3);
		expect(isViewOnly()).toBe(false);
		expect(useOpenTabs.getState().count).toBe(3);
		tab.onTabs(2, "a1");
		expect(useOpenTabs.getState().viewOnly).toBe("p1");
		expect(fake.calls).toEqual(["discard p1"]);
		expect(modes).toEqual(["viewer"]);
		// Told again: nothing more happens.
		tab.onTabs(2, "a1");
		expect(fake.calls).toEqual(["discard p1"]);
		// Another project opened in the same page starts as editable.
		fake.open("p2");
		expect(isViewOnly()).toBe(false);
		expect(tab.mode.get()).toBe("editor");
		off();
		tab.stop();
	});

	test("a project that is being edited elsewhere is known as it opens, before the stream says so", async () => {
		const fake = fakeEditor(null);
		const asked: string[] = [];
		const tab = startEditingTab({
			editor: fake.editor, streamTab: "b1", agentPage: false,
			fetchImpl: async (url) => { asked.push(url); return Response.json({ editor: url.includes("p1") ? "a1" : null }); },
		});
		fake.open("p1");
		expect(await until(() => isViewOnly())).toBe(true);
		expect(asked).toEqual(["/api/agent/editing?projectId=p1"]);
		fake.open("p2");
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(isViewOnly()).toBe(false);
		expect(asked).toHaveLength(2);
		tab.stop();
	});

	test("the editing tab saves what is unsaved, lets go and says so", async () => {
		const fake = fakeEditor();
		const sent: unknown[] = [];
		const tab = startEditingTab({
			editor: fake.editor, streamTab: "a1", agentPage: false,
			fetchImpl: async (url, init) => { if (init?.method === "POST") sent.push(JSON.parse(String(init.body))); return Response.json({ editor: null }); },
		});
		fake.edit(2);
		tabStreamMessage("p1", "release", {});
		expect(await until(() => sent.length === 1)).toBe(true);
		// An edit made while the first write ran is written too, before saving stops.
		expect(fake.calls).toEqual(["save p1", "save p1", "discard p1"]);
		expect(sent).toEqual([{ action: "released", projectId: "p1", tab: "a1" }]);
		expect(useOpenTabs.getState().viewOnly).toBe("p1");
		tab.stop();
	});

	test("the hidden editor is never held off and never lets go", async () => {
		const fake = fakeEditor();
		const asked: string[] = [];
		const tab = startEditingTab({ editor: fake.editor, streamTab: "g1", agentPage: true, fetchImpl: async (url) => { asked.push(url); return Response.json({ editor: "a1" }); } });
		expect(tab.mode.get()).toBe("agent");
		tab.onTabs(2, "a1");
		tabStreamMessage("p1", "release", {});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(isViewOnly()).toBe(false);
		expect(asked).toEqual([]);
		expect(fake.calls).toEqual([]);
		tab.stop();
	});

	test("Edit here asks the server, then loads the page again; not when the server cannot be asked", async () => {
		const fake = fakeEditor();
		const tab = startEditingTab({ editor: fake.editor, streamTab: "b1", fetchImpl: noServer, agentPage: false });
		const sent: unknown[] = [];
		let reloads = 0;
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: async (_url, init) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ released: true }); } })).toBe(true);
		expect(sent).toEqual([{ action: "take", projectId: "p1", tab: "b1" }]);
		expect(reloads).toBe(1);
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: noServer })).toBe(false);
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: async () => { throw new Error("offline"); } })).toBe(false);
		expect(reloads).toBe(1);
		tab.stop();
	});
});

/** A stand-in EventSource. */
class FakeSource {
	static opened: FakeSource[] = [];
	onopen: ((event: Event) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	readyState = 1;
	closed = false;
	listeners = new Map<string, (event: MessageEvent) => void>();
	constructor(readonly url: string) { FakeSource.opened.push(this); }
	addEventListener(type: string, listener: (event: MessageEvent) => void) { this.listeners.set(type, listener); }
	close() { this.closed = true; }
	tabs(data: unknown) { this.listeners.get("tabs")?.(new MessageEvent("tabs", { data: JSON.stringify(data) })); }
}

describe("one editor per project: the tab's stream", () => {
	test("the stream says what the tab is, passes on who edits, and opens again when the tab stops editing", () => {
		FakeSource.opened = [];
		let mode: "editor" | "viewer" = "editor";
		let modeChanged = () => {};
		const told: [number, string | null | undefined][] = [];
		const target = new EventTarget();
		const stop = startAgentWake({
			read: { draft: () => {}, frames: () => {}, changes: () => {}, export: () => {} },
			projectId: () => "p1",
			onProjectChange: () => () => {},
			busy: () => false,
			onTabs: (count, editor) => told.push([count, editor]),
			mode: { get: () => mode, subscribe: (listener) => { modeChanged = listener; return () => {}; } },
			streamTab: "t1",
			EventSourceImpl: FakeSource as never,
			setTimer: () => 0,
			clearTimer: () => {},
			target: target as never,
			doc: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible" } as never,
		});
		target.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId: "p1", open: false, synced: false } }));
		expect(FakeSource.opened.map((source) => source.url)).toEqual(["/api/agent/wake?projectId=p1&tab=t1&as=editor"]);
		told.length = 0;
		FakeSource.opened[0].tabs({ count: 2, editor: "a1" });
		FakeSource.opened[0].tabs({ count: 2, editor: null });
		FakeSource.opened[0].tabs({ count: 3 });
		FakeSource.opened[0].tabs({ count: 3, editor: 7 });
		expect(told).toEqual([[2, "a1"], [2, null], [3, undefined], [3, undefined]]);
		// Unchanged: the stream stays.
		modeChanged();
		expect(FakeSource.opened).toHaveLength(1);
		mode = "viewer";
		modeChanged();
		expect(FakeSource.opened[0].closed).toBe(true);
		expect(FakeSource.opened[1].url).toBe("/api/agent/wake?projectId=p1&tab=t1&as=viewer");
		stop();
	});
});
