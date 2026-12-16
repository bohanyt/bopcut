import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isProjectOpen } from "./render-server";
import { currentTabStream, onTabStream, onTabStreamMessage, type TabStream } from "./tab-stream";
import { POLL_MS, SAFETY_MS, startAgentWake, SYNC_GRACE_MS, type WakeKind } from "./wake-client";
import { handleWake, hasWakeStream, resetWake, tabChannel, wakeTabs, workspaceFileChanged } from "./wake-server";

afterEach(() => resetWake());

/** Opens a tab's wake stream and collects the kinds it is woken for. */
function openStream(projectId: string, workspace: string) {
	const controller = new AbortController();
	const response = handleWake(new Request(`http://127.0.0.1:3000/api/agent/wake?projectId=${projectId}`, { signal: controller.signal }), workspace);
	const woken: string[] = [];
	const tabs: number[] = [];
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	const reading = (async () => {
		let text = "";
		for (;;) {
			const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
			if (done) return;
			text += decoder.decode(value);
			for (const match of text.matchAll(/event: (wake|tabs)\ndata: (.+)\n\n/g)) {
				if (match[1] === "wake") woken.push(JSON.parse(match[2]).kind);
				else tabs.push(JSON.parse(match[2]).count);
			}
			text = text.slice(text.lastIndexOf("\n\n") + 2);
		}
	})();
	return { response, woken, tabs, close: () => { controller.abort(); return reading; } };
}
const until = async (check: () => boolean, ms = 2000) => {
	const end = Date.now() + ms;
	while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
	return check();
};
/**
 * A workspace folder that is not there: the server cannot watch it. Only the test of the real watch
 * starts a watcher; the stream tests stalled CI runs at times on the Linux runner, where Bun's watcher is
 * unreliable (the server itself runs on Node).
 */
const UNWATCHED = path.join(os.tmpdir(), `bopcut-wake-unwatched-${process.pid}`);

describe("the server's wake stream", () => {
	test("a tab's open stream wakes it for its project's work and says the project is open", async () => {
		const tab = openStream("p1", UNWATCHED);
		expect(tab.response.headers.get("content-type")).toBe("text/event-stream");
		expect(hasWakeStream("p1")).toBe(true);
		expect(isProjectOpen("p1")).toBe(true);
		expect(isProjectOpen("p2")).toBe(false);
		wakeTabs("export", "p1");
		wakeTabs("frames", "p2");
		wakeTabs("draft");
		expect(await until(() => tab.woken.length >= 2)).toBe(true);
		expect(tab.woken).toEqual(["export", "draft"]);
		await tab.close();
		expect(hasWakeStream("p1")).toBe(false);
		expect(isProjectOpen("p1")).toBe(false);
	});

	test("a request file wakes the tabs once per kind and burst; other files do not", async () => {
		const tab = openStream("p1", UNWATCHED);
		for (const name of ["selection.json", "draft.json", "draft.json", "sub/changes-request.json", "export-request.json.tmp", null]) workspaceFileChanged(name);
		expect(await until(() => tab.woken.length >= 2)).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(tab.woken.sort()).toEqual(["changes", "draft"]);
		await tab.close();
	});

	// The server runs on Node; Bun's watcher on the Linux CI runner did not report the write. A missed
	// event costs at most the tabs' 15 s safety read.
	test.skipIf(process.platform === "linux")("an agent writing a request file in the workspace wakes the tabs (a real watch)", async () => {
		const workspace = await mkdtemp(path.join(os.tmpdir(), "wake-"));
		try {
			const tab = openStream("p1", workspace);
			await new Promise((resolve) => setTimeout(resolve, 50));
			await writeFile(path.join(workspace, "selection.json"), "{}");
			await writeFile(path.join(workspace, "draft.json"), JSON.stringify({ rev: "r1", projectId: "p1", ops: [] }));
			await writeFile(path.join(workspace, "draft.json"), JSON.stringify({ rev: "r1", projectId: "p1", ops: [{}] }));
			expect(await until(() => tab.woken.includes("draft"))).toBe(true);
			await writeFile(path.join(workspace, "changes-request.json"), JSON.stringify({ rev: "c1" }));
			expect(await until(() => tab.woken.includes("changes"))).toBe(true);
			await new Promise((resolve) => setTimeout(resolve, 150));
			expect(tab.woken.filter((kind) => kind === "draft")).toHaveLength(1);
			expect(tab.woken.every((kind) => kind === "draft" || kind === "changes")).toBe(true);
			await tab.close();
		} finally {
			await rm(workspace, { recursive: true, force: true });
		}
	});

	test("the live-sync stream of a tab also wakes it, and counts as its presence", async () => {
		const { handleSync } = await import("@/sync/sync-route");
		const controller = new AbortController();
		const response = await handleSync(new Request("http://127.0.0.1:3000/api/sync/p9/events?after=0", { signal: controller.signal }), ["p9", "events"], UNWATCHED);
		const reader = response.body!.getReader();
		let text = "";
		const reading = (async () => {
			for (;;) {
				const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
				if (done) return;
				text += new TextDecoder().decode(value);
			}
		})();
		expect(await until(() => hasWakeStream("p9"))).toBe(true);
		wakeTabs("frames", "p9");
		expect(await until(() => text.includes("event: wake"))).toBe(true);
		expect(text).toContain('data: {"kind":"frames"}');
		expect(text).toContain('event: tabs\ndata: {"count":1}');
		controller.abort();
		await reading;
		expect(await until(() => !hasWakeStream("p9"))).toBe(true);
	});

	test("each tab hears how many tabs have its project open, as tabs come and go", async () => {
		const first = openStream("p1", UNWATCHED);
		expect(await until(() => first.tabs.length >= 1)).toBe(true);
		expect(first.tabs).toEqual([1]);
		const second = openStream("p1", UNWATCHED);
		const other = openStream("p2", UNWATCHED);
		expect(await until(() => first.tabs.at(-1) === 2 && second.tabs.at(-1) === 2)).toBe(true);
		expect(other.tabs).toEqual([1]);
		await second.close();
		expect(await until(() => first.tabs.at(-1) === 1)).toBe(true);
		await first.close();
		await other.close();
	});

	test("refuses another site and a bad project id", () => {
		expect(handleWake(new Request("http://127.0.0.1:3000/api/agent/wake?projectId=p1", { headers: { "sec-fetch-site": "cross-site" } }), UNWATCHED).status).toBe(403);
		expect(handleWake(new Request("http://127.0.0.1:3000/api/agent/wake?projectId=../x"), UNWATCHED).status).toBe(400);
		expect(handleWake(new Request("http://127.0.0.1:3000/api/agent/wake?projectId=p1&tab=../x"), UNWATCHED).status).toBe(400);
	});

	test("other features send a tab events on the stream it holds, and hear when that stream goes", async () => {
		const controller = new AbortController();
		const { text, close } = readAll(handleWake(new Request("http://127.0.0.1:3000/api/agent/wake?projectId=p1&tab=t1", { signal: controller.signal }), UNWATCHED), controller);
		expect(await until(() => hasWakeStream("p1"))).toBe(true);
		// Found by the tab's id and project only.
		expect(tabChannel("t1", "p2")).toBeNull();
		expect(tabChannel("t2", "p1")).toBeNull();
		const channel = tabChannel("t1", "p1")!;
		channel.send("proxies", { id: "s1", update: { state: "empty" } });
		expect(await until(() => text().includes("event: proxies"))).toBe(true);
		expect(text()).toContain('event: proxies\ndata: {"id":"s1","update":{"state":"empty"}}\n\n');
		const closed: string[] = [];
		channel.onClose(() => closed.push("a"));
		const off = channel.onClose(() => closed.push("b"));
		off();
		await close();
		expect(closed).toEqual(["a"]);
		// Gone already: told at once, and nothing more is sent.
		channel.onClose(() => closed.push("late"));
		expect(closed).toEqual(["a", "late"]);
		expect(tabChannel("t1", "p1")).toBeNull();
	});

	test("a tab whose stream opens for a project deleted meanwhile hears that it is gone", async () => {
		const data = await mkdtemp(path.join(os.tmpdir(), "bopcut-wake-deleted-"));
		const previous = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = data;
		try {
			await mkdir(path.join(data, "migrated"), { recursive: true });
			await writeFile(path.join(data, "migrated", "gone.json"), JSON.stringify({ deleted: true }));
			await writeFile(path.join(data, "migrated", "kept.json"), JSON.stringify({ migrated: true }));
			const open = (projectId: string) => {
				const controller = new AbortController();
				return readAll(handleWake(new Request(`http://127.0.0.1:3000/api/agent/wake?projectId=${projectId}`, { signal: controller.signal }), UNWATCHED), controller);
			};
			const gone = open("gone");
			const kept = open("kept");
			expect(await until(() => gone.text().includes("event: project"))).toBe(true);
			expect(gone.text()).toContain('event: project\ndata: {"deleted":true}\n\n');
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(kept.text()).not.toContain("event: project");
			await gone.close();
			await kept.close();
		} finally {
			if (previous === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = previous;
			await rm(data, { recursive: true, force: true });
		}
	});

	test("a tab's live-sync stream carries other features' events too", async () => {
		const { handleSync } = await import("@/sync/sync-route");
		const controller = new AbortController();
		const { text, close } = readAll(await handleSync(new Request("http://127.0.0.1:3000/api/sync/p9/events?after=0&tab=t9", { signal: controller.signal }), ["p9", "events"], UNWATCHED), controller);
		expect(await until(() => tabChannel("t9", "p9") !== null)).toBe(true);
		const closed: boolean[] = [];
		tabChannel("t9", "p9")!.onClose(() => closed.push(true));
		tabChannel("t9", "p9")!.send("proxies", { id: "s9" });
		expect(await until(() => text().includes('event: proxies\ndata: {"id":"s9"}'))).toBe(true);
		await close();
		expect(closed).toEqual([true]);
	});
});

/** Reads a stream's text as it comes; `close` aborts its request and waits for the end. */
function readAll(response: Response, controller: AbortController) {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let text = "";
	const reading = (async () => {
		for (;;) {
			const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
			if (done) return;
			text += decoder.decode(value);
		}
	})();
	return {
		text: () => text,
		close: async () => {
			controller.abort();
			await reading;
		},
	};
}

/** A stand-in EventSource the test opens, wakes and breaks by hand. */
class FakeSource {
	static last: FakeSource | null = null;
	static opened: string[] = [];
	onopen: ((event: Event) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	readyState = 0;
	closed = false;
	listeners: ((event: MessageEvent) => void)[] = [];
	listenersByType = new Map<string, ((event: MessageEvent) => void)[]>();
	constructor(readonly url: string) {
		FakeSource.last = this;
		FakeSource.opened.push(url);
	}
	addEventListener(type: string, listener: (event: MessageEvent) => void) {
		this.listeners.push(listener);
		this.listenersByType.set(type, [...(this.listenersByType.get(type) ?? []), listener]);
	}
	close() { this.closed = true; this.readyState = 2; }
	open() { this.readyState = 1; this.onopen?.(new Event("open")); }
	fail() { this.readyState = 0; this.onerror?.(new Event("error")); }
	wake(kind: string) { for (const listener of this.listenersByType.get("wake") ?? []) listener(new MessageEvent("wake", { data: JSON.stringify({ kind }) })); }
	tab(count: number) { for (const listener of this.listenersByType.get("tabs") ?? []) listener(new MessageEvent("tabs", { data: JSON.stringify({ count }) })); }
	emit(type: string, data: string) { for (const listener of this.listenersByType.get(type) ?? []) listener(new MessageEvent(type, { data })); }
}

function harness({ busy = (): boolean => false, held, liveSync = "off", onTabs }: { busy?: () => boolean; held?: () => boolean; liveSync?: "off" | "unknown"; onTabs?: (count: number) => void } = {}) {
	FakeSource.last = null;
	FakeSource.opened = [];
	const reads: WakeKind[] = [];
	const timers: { fn: () => void; ms: number }[] = [];
	let clock = 0;
	let project: string | null = "p1";
	let projectListener = () => {};
	const target = new EventTarget();
	const stop = startAgentWake({
		read: { draft: () => reads.push("draft"), frames: () => reads.push("frames"), changes: () => reads.push("changes"), export: () => reads.push("export") },
		projectId: () => project,
		onProjectChange: (listener) => { projectListener = listener; return () => {}; },
		busy,
		held,
		onTabs,
		now: () => clock,
		streamTab: "t1",
		EventSourceImpl: FakeSource as never,
		setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
		clearTimer: (timer) => { const at = timers.indexOf(timer as never); if (at >= 0) timers.splice(at, 1); },
		target: target as never,
		doc: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible" } as never,
	});
	/** What the sync client says once it knows the project does not sync. */
	const syncOff = (id: string) => target.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId: id, open: false, synced: false } }));
	if (liveSync === "off") syncOff("p1");
	/** Lets `ms` pass, firing each 2 s tick on the way; returns how many full reads happened. */
	const pass = (ms: number) => {
		const before = reads.filter((kind) => kind === "draft").length;
		for (let left = ms; left >= POLL_MS; left -= POLL_MS) {
			const at = timers.findIndex((timer) => timer.ms === POLL_MS);
			const [timer] = timers.splice(at, 1);
			clock += POLL_MS;
			timer.fn();
		}
		return reads.filter((kind) => kind === "draft").length - before;
	};
	return {
		reads, timers, stop, target, pass, syncOff,
		setProject: (id: string | null) => { project = id; projectListener(); if (id && liveSync === "off") syncOff(id); },
	};
}

const ALL: WakeKind[] = ["draft", "frames", "changes", "export"];

describe("when the editor reads for agent work", () => {
	test("every 2 s until the stream is up, then only when woken and every 15 s", () => {
		const h = harness();
		expect(FakeSource.last!.url).toBe("/api/agent/wake?projectId=p1&tab=t1");
		expect(h.pass(6000)).toBe(3);
		h.reads.length = 0;
		// Up: anything written meanwhile is read once, then only the safety read.
		FakeSource.last!.open();
		expect(h.reads).toEqual(ALL);
		h.reads.length = 0;
		expect(h.pass(14_000)).toBe(0);
		expect(h.pass(2000)).toBe(1);
		h.reads.length = 0;
		FakeSource.last!.wake("draft");
		FakeSource.last!.wake("nonsense");
		expect(h.reads).toEqual(["draft"]);
		// Down: back to every 2 s until it is up again.
		FakeSource.last!.fail();
		expect(h.pass(4000)).toBe(2);
		h.stop();
		expect(FakeSource.last!.closed).toBe(true);
		expect(h.timers).toEqual([]);
	});

	test("work in flight or an editor that is not ready keeps the 2 s pace", () => {
		let busy = true;
		const h = harness({ busy: () => busy });
		FakeSource.last!.open();
		expect(h.pass(6000)).toBe(3);
		busy = false;
		// Once more for what came meanwhile, then only when woken.
		expect(h.pass(2000)).toBe(1);
		expect(h.pass(8000)).toBe(0);
		h.stop();
	});

	test("what came while the editor could not take it is read on the first tick after, not at the safety read", () => {
		let held = false;
		const h = harness({ held: () => held });
		FakeSource.last!.open();
		expect(h.pass(2000)).toBe(0);
		// A save under way (over before the next tick) or a drag: the read leaves the draft where it is.
		held = true;
		FakeSource.last!.wake("draft");
		h.reads.length = 0;
		expect(h.pass(4000)).toBe(0);
		held = false;
		expect(h.pass(2000)).toBe(1);
		// Once: then the safety read only.
		expect(h.pass(12_000)).toBe(0);
		// A wake-up it could take is not read twice.
		FakeSource.last!.wake("draft");
		h.reads.length = 0;
		expect(h.pass(2000)).toBe(0);
		h.stop();
	});

	test("a stream that came up while the project was loading is read again once it is ready", () => {
		let held = true;
		const h = harness({ held: () => held });
		FakeSource.last!.open();
		held = false;
		h.reads.length = 0;
		expect(h.pass(2000)).toBe(1);
		expect(h.pass(12_000)).toBe(0);
		h.stop();
	});

	test("another project gets its own stream; the same project's notifications change nothing; focus reads", () => {
		const h = harness();
		FakeSource.last!.open();
		const first = FakeSource.last!;
		h.setProject("p1");
		expect(FakeSource.opened).toHaveLength(1);
		h.setProject("p2");
		expect(first.closed).toBe(true);
		expect(FakeSource.last!.url).toBe("/api/agent/wake?projectId=p2&tab=t1");
		h.setProject(null);
		expect(FakeSource.last!.closed).toBe(true);
		h.reads.length = 0;
		h.target.dispatchEvent(new Event("focus"));
		expect(h.reads).toEqual(ALL);
		h.stop();
	});

	test("while the project's live-sync stream is open, its wake-ups come on it and no own stream is held", () => {
		const h = harness();
		const own = FakeSource.last!;
		own.open();
		h.reads.length = 0;
		h.target.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId: "p1", open: true } }));
		// One long-lived stream per tab: the own one closes, and anything written meanwhile is read once.
		expect(own.closed).toBe(true);
		expect(h.reads).toEqual(ALL);
		h.reads.length = 0;
		h.target.dispatchEvent(new CustomEvent("bopcut:wake", { detail: { projectId: "p1", kind: "draft" } }));
		h.target.dispatchEvent(new CustomEvent("bopcut:wake", { detail: { projectId: "p2", kind: "export" } }));
		expect(h.reads).toEqual(["draft"]);
		// It counts as connected: only the safety read.
		expect(h.pass(14_000)).toBe(0);
		// The sync stream breaks: it may come back, so a grace first, then the own stream.
		h.target.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId: "p1", open: false } }));
		expect(FakeSource.opened).toHaveLength(1);
		h.timers.find((timer) => timer.ms === SYNC_GRACE_MS)!.fn();
		expect(FakeSource.opened).toHaveLength(2);
		expect(FakeSource.last!.closed).toBe(false);
		h.stop();
	});

	test("a newly open project waits a moment for its live-sync stream before holding a stream of its own", () => {
		const h = harness({ liveSync: "unknown" });
		expect(FakeSource.opened).toEqual([]);
		expect(h.timers.map(({ ms }) => ms).sort((a, b) => a - b)).toEqual([POLL_MS, SYNC_GRACE_MS]);
		// The 2 s reads go on meanwhile.
		expect(h.pass(2000)).toBe(1);
		// No live sync came: after the grace, its own stream.
		h.timers.find((timer) => timer.ms === SYNC_GRACE_MS)!.fn();
		expect(FakeSource.last!.url).toBe("/api/agent/wake?projectId=p1&tab=t1");
		h.stop();

		const synced = harness({ liveSync: "unknown" });
		synced.target.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId: "p1", open: true } }));
		// The sync stream came within the grace: no own stream, ever.
		expect(synced.timers.some((timer) => timer.ms === SYNC_GRACE_MS)).toBe(false);
		expect(FakeSource.opened).toEqual([]);
		synced.stop();
	});

	test("the server's tab count reaches the editor on either stream; a new project starts from this tab alone", () => {
		const counts: number[] = [];
		const h = harness({ onTabs: (count) => counts.push(count) });
		FakeSource.last!.open();
		FakeSource.last!.tab(3);
		FakeSource.last!.tab(0);
		expect(counts).toEqual([1, 3]);
		// On the live-sync stream.
		h.target.dispatchEvent(new CustomEvent("bopcut:sync-stream", { detail: { projectId: "p1", open: true } }));
		h.target.dispatchEvent(new CustomEvent("bopcut:tabs", { detail: { projectId: "p1", count: 2 } }));
		h.target.dispatchEvent(new CustomEvent("bopcut:tabs", { detail: { projectId: "p2", count: 5 } }));
		expect(counts).toEqual([1, 3, 2]);
		h.setProject("p2");
		expect(counts.at(-1)).toBe(1);
		h.stop();
	});

	test("its open stream is the tab's stream for other features: told each open, its events, and when it goes", () => {
		const streams: (TabStream | null)[] = [];
		const messages: unknown[][] = [];
		const offStream = onTabStream((stream) => streams.push(stream));
		const offMessages = onTabStreamMessage((...message) => messages.push(message));
		try {
			const h = harness();
			expect(currentTabStream()).toBeNull();
			FakeSource.last!.open();
			expect(currentTabStream()).toEqual({ projectId: "p1", tab: "t1" });
			FakeSource.last!.emit("proxies", JSON.stringify({ id: "s1" }));
			FakeSource.last!.emit("proxies", "{broken");
			expect(messages).toEqual([["p1", "proxies", { id: "s1" }]]);
			// A break, then the reconnect: told again, so what rode on it is set up again.
			FakeSource.last!.fail();
			expect(currentTabStream()).toBeNull();
			FakeSource.last!.open();
			expect(streams).toEqual([{ projectId: "p1", tab: "t1" }, null, { projectId: "p1", tab: "t1" }]);
			// Another project: the old stream is gone before the new one opens.
			h.setProject("p2");
			expect(currentTabStream()).toBeNull();
			FakeSource.last!.open();
			expect(currentTabStream()).toEqual({ projectId: "p2", tab: "t1" });
			h.stop();
			expect(currentTabStream()).toBeNull();
		} finally {
			offStream();
			offMessages();
		}
	});

	test("the bridge reads through it instead of its own timers", async () => {
		const bridge = await Bun.file(new URL("./bridge.ts", import.meta.url)).text();
		expect(bridge).toContain("startAgentWake({");
		expect(bridge).not.toContain("setInterval(pollDraft, 2000)");
	});
});
