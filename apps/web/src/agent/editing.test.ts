import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import os from "node:os";
import path from "node:path";
import type { EditorCore } from "@/core";
import { lastVisit } from "@/project/last-visits";
import { editHere, isViewOnly, startEditingTab } from "./editing-client";
import { useOpenTabs } from "./open-tabs";
import { isProjectOpen } from "./render-server";
import { tabStreamClosed, tabStreamMessage, tabStreamOpened } from "./tab-stream";
import { startAgentWake } from "./wake-client";
import { editingReleased, editingTab, handleEditing, handleWake, isPersonsTabOpen, isTabOpening, OPENING_MS, resetWake, takeEditing } from "./wake-server";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const whileAway = await import("./while-away");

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

	test("a tab with edits it cannot save keeps the project, unless the person takes it without them", async () => {
		const first = openTab("p1", "a1", "editor");
		const viewer = openTab("p1", "b1", "viewer");
		const taking = takeEditing({ projectId: "p1", tab: "b1" });
		expect(await until(() => first.events.includes("release"))).toBe(true);
		editingReleased({ projectId: "p1", tab: "a1", saved: false });
		expect(await taking).toEqual({ released: false, unsaved: true });
		expect(editingTab("p1")).toBe("a1");
		const forced = takeEditing({ projectId: "p1", tab: "b1", force: true });
		expect(await until(() => first.events.filter((event) => event === "release").length === 2)).toBe(true);
		editingReleased({ projectId: "p1", tab: "a1" });
		expect(await forced).toEqual({ released: true });
		expect(editingTab("p1")).toBeNull();
		await Promise.all([first.close(), viewer.close()]);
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

	test("drafts are for a person's tab from the moment it opens the project, not for the hidden editor beside it", async () => {
		const agent = openTab("p1", "g1", "agent");
		const viewer = openTab("p1", "v1", "viewer");
		expect(isPersonsTabOpen("p1")).toBe(false);
		await handleEditing(new Request("http://127.0.0.1:3000/api/agent/editing?projectId=p1"));
		expect(isPersonsTabOpen("p1")).toBe(true);
		const person = openTab("p1", "a1", "editor");
		expect(isPersonsTabOpen("p1")).toBe(true);
		// It asks again as its stream came back: it is open, not opening, and gone once it is closed.
		await handleEditing(new Request("http://127.0.0.1:3000/api/agent/editing?projectId=p1"));
		expect(isTabOpening("p1")).toBe(false);
		await person.close();
		expect(isPersonsTabOpen("p1")).toBe(false);
		await Promise.all([agent.close(), viewer.close()]);
	});

	test("a tab hears what the hidden editor left, and who edits also when that cannot be said", async () => {
		const ask = async (handOver: Parameters<typeof handleEditing>[1], query = "") => (await handleEditing(new Request(`http://127.0.0.1:3000/api/agent/editing?projectId=p1${query}`), handOver)).json();
		expect(await ask({ handOver: async (projectId) => ({ revision: `${projectId}-2` }) })).toEqual({ editor: null, revision: "p1-2" });
		expect(await ask({ handOver: async () => ({ agentWorking: true }) })).toEqual({ editor: null, agentWorking: true });
		expect(await ask({ handOver: async (_id, again) => ({ revision: String(again) }) }, "&again=1")).toEqual({ editor: null, revision: "true" });
		const error = console.error;
		console.error = () => {};
		try {
			expect(await ask({ handOver: async () => { throw new Error("no disk"); } })).toEqual({ editor: null });
		} finally {
			console.error = error;
		}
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
			storedCopy: (id: string) => ({ id }),
			readAgain: async ({ had, revision }: { had: { id: string }; revision: string }) => { calls.push(`read ${had.id} ${revision}`); return true; },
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

	test("a tab that opens while the hidden editor finishes a draft says so, waits, then reads the saved project", async () => {
		const fake = fakeEditor(null);
		const answers: unknown[] = [{ editor: null, agentWorking: true }, { editor: null, agentWorking: true }, { editor: null, revision: "r2" }];
		const urls: string[] = [];
		const loading = spyOn(toast, "loading").mockImplementation((() => "") as never);
		const dismiss = spyOn(toast, "dismiss").mockImplementation((() => "") as never);
		try {
			const tab = startEditingTab({ editor: fake.editor, streamTab: "b1", agentPage: false, fetchImpl: async (url) => { urls.push(url); return Response.json(answers[urls.length - 1] ?? { editor: null }); } });
			fake.open("p1");
			expect(await until(() => fake.calls.length > 0)).toBe(true);
			expect(fake.calls).toEqual(["read p1 r2"]);
			expect(urls.map((url) => url.split("?")[1])).toEqual(["projectId=p1", "projectId=p1&again=1", "projectId=p1&again=1"]);
			expect(loading.mock.calls[0][0]).toBe("AI is finishing an edit in this project. It shows here in a moment.");
			expect(dismiss.mock.calls.at(-1)).toEqual(["agent-working:p1"]);
			tab.stop();
		} finally {
			loading.mockRestore();
			dismiss.mockRestore();
		}
	});

	test("says what changed since the last visit, in a tab that edits the project", async () => {
		const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const kept = new Map<string, string>();
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
		const show = spyOn(whileAway, "showWhileAway").mockImplementation(async () => {});
		try {
			const visit = async (editingTab: string | null) => {
				const fake = fakeEditor(null);
				const tab = startEditingTab({ editor: fake.editor, streamTab: "b1", agentPage: false, fetchImpl: async () => Response.json({ editor: editingTab, revision: "r1" }) });
				fake.open("p1");
				expect(await until(() => fake.calls.includes("read p1 r1"))).toBe(true);
				await new Promise((resolve) => setTimeout(resolve, 20));
				tab.stop();
				useOpenTabs.setState({ viewOnly: null });
				return fake.editor;
			};
			// The first visit has nothing to catch up on; another tab edits it in the second.
			await visit(null);
			const first = lastVisit("p1");
			expect(first).not.toBeNull();
			await visit("a1");
			expect([lastVisit("p1"), show.mock.calls.length]).toEqual([first, 0]);
			const editor = await visit(null);
			expect(show.mock.calls).toEqual([[{ editor, projectId: "p1", left: first! }]]);
			const last = lastVisit("p1");
			expect(last).toBeGreaterThan(first!);
			// Left for another project while what was saved since is read: the next visit tells of it.
			const fake = fakeEditor(null);
			const tab = startEditingTab({ editor: fake.editor, streamTab: "b1", agentPage: false, fetchImpl: async () => Response.json({ editor: null, revision: "r2" }) });
			fake.editor.save.readAgain = async ({ had }) => { if ((had as unknown as { id: string }).id === "p1") fake.open("p2"); return true; };
			fake.open("p1");
			expect(await until(() => lastVisit("p2") !== null)).toBe(true);
			await new Promise((resolve) => setTimeout(resolve, 20));
			tab.stop();
			expect([lastVisit("p1"), show.mock.calls.length]).toEqual([last, 1]);
		} finally {
			show.mockRestore();
			if (original) Object.defineProperty(globalThis, "localStorage", original);
			else delete (globalThis as { localStorage?: unknown }).localStorage;
		}
	});

	test("a tab whose stream was gone and came back asks again; a stream that opens first does not", async () => {
		const fake = fakeEditor();
		let asked = 0;
		const tab = startEditingTab({ editor: fake.editor, streamTab: "b1", agentPage: false, fetchImpl: async () => { asked++; return Response.json({ editor: "b1", revision: `r${asked}` }); } });
		tabStreamOpened({ projectId: "p1", tab: "b1" });
		expect(await until(() => fake.calls.length === 1)).toBe(true);
		tabStreamClosed({ projectId: "p1", tab: "b1" });
		tabStreamOpened({ projectId: "p1", tab: "b1" });
		expect(await until(() => fake.calls.length === 2)).toBe(true);
		expect(fake.calls).toEqual(["read p1 r1", "read p1 r2"]);
		tab.stop();
		tabStreamClosed({ projectId: "p1", tab: "b1" });
		tabStreamOpened({ projectId: "p1", tab: "b1" });
		tabStreamClosed({ projectId: "p1", tab: "b1" });
		expect(asked).toBe(2);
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

	test("the editing tab keeps edits it cannot save, and lets go of them only when told to", async () => {
		const fake = fakeEditor();
		fake.editor.save.settleProject = async (id) => { fake.calls.push(`fail ${id}`); return "The disk is full"; };
		const sent: unknown[] = [];
		const tab = startEditingTab({
			editor: fake.editor, streamTab: "a1", agentPage: false,
			fetchImpl: async (url, init) => { if (init?.method === "POST") sent.push(JSON.parse(String(init.body))); return Response.json({ editor: null }); },
		});
		fake.edit();
		tabStreamMessage("p1", "release", {});
		expect(await until(() => sent.length === 1)).toBe(true);
		expect(sent).toEqual([{ action: "released", projectId: "p1", tab: "a1", saved: false }]);
		expect([fake.calls, isViewOnly()]).toEqual([["fail p1", "fail p1"], false]);
		tabStreamMessage("p1", "release", { force: true });
		expect(await until(() => sent.length === 2)).toBe(true);
		expect(sent[1]).toEqual({ action: "released", projectId: "p1", tab: "a1" });
		expect([fake.calls.at(-1), isViewOnly()]).toEqual(["discard p1", true]);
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
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: async (_url, init) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ released: true }); } })).toBe("taken");
		expect(sent).toEqual([{ action: "take", projectId: "p1", tab: "b1" }]);
		expect(reloads).toBe(1);
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: noServer })).toBe("unreachable");
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: async () => { throw new Error("offline"); } })).toBe("unreachable");
		expect(await editHere({ projectId: "p1", reload: () => { reloads++; }, fetchImpl: async () => Response.json({ released: false, unsaved: true }) })).toBe("unsaved");
		expect(reloads).toBe(1);
		expect(await editHere({ projectId: "p1", force: true, reload: () => { reloads++; }, fetchImpl: async (_url, init) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ released: true }); } })).toBe("taken");
		expect([sent.at(-1), reloads]).toEqual([{ action: "take", projectId: "p1", tab: "b1", force: true }, 2]);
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
