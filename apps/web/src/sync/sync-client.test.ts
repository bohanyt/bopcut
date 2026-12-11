import { afterEach, describe, expect, test } from "bun:test";
import type { TScene } from "@/timeline/types";
import { fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { encodeSyncJson, type TimelineOp } from "./ops";
import { syncSaveHook } from "./save-hook";
import { startProjectSync, type SyncEditor, type SyncSession } from "./sync-client";
import { currentTabStream } from "@/agent/tab-stream";

const moveBg = (from: number, to: number): TimelineOp => ({ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "startTime", from, to });
const bgStart = (scenes: TScene[]): number => getHost(scenes).tracks.main.elements[0].startTime;

function harness({ enabled = true, seq = 4 } = {}) {
	let scenes = fixture();
	let busy = false;
	const reloads: number[] = [];
	const names: [string, unknown][] = [];
	const settings: [Record<string, unknown>, unknown][] = [];
	const editor: SyncEditor = {
		getScenes: () => scenes,
		setScenes: (next) => { scenes = next; },
		isBusy: () => busy,
		reload: async () => { reloads.push(1); },
		followName: (name, was) => { names.push([name, was]); },
		followSettings: (stored, was) => { settings.push([stored, was]); },
	};
	const listeners = new Map<string, () => void>();
	const source = { onmessage: null as ((event: { data: string }) => void) | null, closed: false, addEventListener: (type: string, listener: (event: { data?: string }) => void) => { listeners.set(type, () => listener({})); }, close() { this.closed = true; } };
	let opened = "";
	const fetchImpl = (async () => Response.json({ seq, enabled })) as unknown as typeof fetch;
	const push = (event: unknown) => source.onmessage?.({ data: encodeSyncJson(event) });
	return {
		editor, source, listeners, reloads, push, names, settings,
		scenes: () => scenes,
		setBusy: (value: boolean) => { busy = value; },
		opened: () => opened,
		start: () => startProjectSync("p1", editor, { fetchImpl, openEvents: (url) => { opened = url; return source; }, retryMs: 5 }),
	};
}

let session: SyncSession | null = null;
afterEach(() => { session?.stop(); session = null; });

describe("live sync in a tab", () => {
	test("does nothing when the server does not sync", async () => {
		const h = harness({ enabled: false });
		expect(await h.start()).toBeNull();
		expect(syncSaveHook()).toBeNull();
	});

	test("listens after the head and applies other tabs' changes, counting its own without applying them", async () => {
		const h = harness();
		session = await h.start();
		expect(h.opened()).toMatch(/^\/api\/sync\/p1\/events\?after=4&tab=\w{24}$/);
		h.push({ seq: 5, tab: "other", ops: [moveBg(0, t(2))] });
		expect(bgStart(h.scenes())).toBe(t(2));
		h.push({ seq: 6, tab: session!.tab, ops: [moveBg(t(2), t(3))] });
		expect(bgStart(h.scenes())).toBe(t(2));
		expect(session!.seq).toBe(6);
		// An event it already has (sent again after a reconnect) changes nothing.
		h.push({ seq: 5, tab: "other", ops: [moveBg(t(2), t(9))] });
		expect(bgStart(h.scenes())).toBe(t(2));
	});

	test("waits while a clip is dragged, then applies in order", async () => {
		const h = harness();
		session = await h.start();
		h.setBusy(true);
		h.push({ seq: 5, tab: "other", ops: [moveBg(0, t(2))] });
		expect(bgStart(h.scenes())).toBe(0);
		h.setBusy(false);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(bgStart(h.scenes())).toBe(t(2));
		expect(session!.seq).toBe(5);
	});

	test("its saves are based on the last applied event; the answer brings missed changes and refusals", async () => {
		const h = harness();
		session = await h.start();
		expect(syncSaveHook()?.headers("p1")).toEqual({ "x-sync-base": "4", "x-sync-tab": session!.tab });
		expect(syncSaveHook()?.headers("other-project")).toBeNull();
		// The tab moved the clip to 5 s and renamed it; the server took another tab's rename (event 5) first.
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, startTime: t(5), name: "Mine" })));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 6,
			missed: [{ seq: 5, tab: "other", ops: [{ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "name", from: "bg", to: "Theirs" }] }],
			refused: [{ index: 1, reason: "element name changed", current: "Theirs", op: { op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "name", from: "bg", to: "Mine" } }],
		} }));
		const bg = getHost(h.scenes()).tracks.main.elements[0];
		expect([bg.startTime, bg.name]).toEqual([t(5), "Theirs"]);
		expect(session!.seq).toBe(6);
		expect(syncSaveHook()?.headers("p1")?.["x-sync-base"]).toBe("6");
	});

	test("a refused change this tab made again since its save keeps the newer value; its own save decides", async () => {
		const h = harness();
		session = await h.start();
		// Saved with the clip at 2 s; moved again to 5 s before the answer; another tab had it at 3 s first.
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, startTime: t(5) })));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 5,
			missed: [],
			refused: [{ index: 0, reason: "element startTime changed", current: t(3), op: moveBg(0, t(2)) }],
		} }));
		expect(bgStart(h.scenes())).toBe(t(5));
		// Unchanged since the save: the value someone set first shows.
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, startTime: t(2) })));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 6,
			missed: [],
			refused: [{ index: 0, reason: "element startTime changed", current: t(3), op: moveBg(0, t(2)) }],
		} }));
		expect(bgStart(h.scenes())).toBe(t(3));
	});

	test("reading the timeline again reads the head first, then applies the events that came meanwhile", async () => {
		const h = harness();
		const order: string[] = [];
		let reading: () => void = () => {};
		h.editor.reload = async () => {
			order.push("timeline");
			await new Promise<void>((resolve) => { reading = resolve; });
		};
		let heads = 0;
		const fetchImpl = (async () => {
			order.push("head");
			heads++;
			return Response.json({ seq: heads === 1 ? 4 : 5, enabled: true });
		}) as unknown as typeof fetch;
		session = await startProjectSync("p1", h.editor, { fetchImpl, openEvents: () => h.source, retryMs: 5 });
		h.listeners.get("reload")?.();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(order).toEqual(["head", "head", "timeline"]);
		// Committed after the head was read: it may or may not be in the timeline, so it is applied after.
		h.push({ seq: 6, at: "", tab: "other", ops: [moveBg(0, t(7))] });
		expect(bgStart(h.scenes())).toBe(0);
		reading();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(bgStart(h.scenes())).toBe(t(7));
		expect(session!.seq).toBe(6);
	});

	test("a head that answers with no number still reads the timeline again", async () => {
		const h = harness();
		let heads = 0;
		const fetchImpl = (async () => {
			heads++;
			return heads === 1 ? Response.json({ seq: 4, enabled: true }) : new Response("<html>bad gateway</html>", { status: 502 });
		}) as unknown as typeof fetch;
		session = await startProjectSync("p1", h.editor, { fetchImpl, openEvents: () => h.source, retryMs: 5 });
		h.listeners.get("reload")?.();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(h.reloads).toHaveLength(1);
		expect(session!.seq).toBe(4);
	});

	test("an answer with the stored name of a project another tab renamed shows that name", async () => {
		const h = harness();
		session = await h.start();
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 4, missed: [], refused: [] } }));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 4, missed: [], refused: [], project: { name: "AAA", was: "p" } } }));
		expect(h.names).toEqual([["AAA", "p"]]);
	});

	test("an answer with the stored settings another tab changed shows them", async () => {
		const h = harness();
		session = await h.start();
		const stored = { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } };
		const sent = { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } };
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 4, missed: [], refused: [], project: { settings: stored, settingsWas: sent } } }));
		// Not settings an object: nothing to show.
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 4, missed: [], refused: [], project: { settings: [1], settingsWas: sent } } }));
		expect(h.settings).toEqual([[stored, sent]]);
		expect(h.names).toEqual([]);
	});

	test("a reset, a lost base, or a refused structural change reads the timeline again", async () => {
		const h = harness();
		session = await h.start();
		h.push({ seq: 5, at: "", reset: true });
		await new Promise((resolve) => setTimeout(resolve, 5));
		h.listeners.get("reload")?.();
		await new Promise((resolve) => setTimeout(resolve, 5));
		syncSaveHook()!.reload("p1");
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(h.reloads.length).toBeGreaterThanOrEqual(2);
		session!.stop();
		expect(h.source.closed).toBe(true);
		expect(syncSaveHook()).toBeNull();
	});

	test("its open stream is the tab's stream for other features, under the session's tab id", async () => {
		const h = harness();
		session = await h.start();
		const stream = { projectId: "p1", tab: session!.tab };
		expect(currentTabStream()).toBeNull();
		h.listeners.get("open")?.();
		expect(currentTabStream()).toEqual(stream);
		h.listeners.get("error")?.();
		expect(currentTabStream()).toBeNull();
		h.listeners.get("open")?.();
		expect(currentTabStream()).toEqual(stream);
		session!.stop();
		session = null;
		expect(currentTabStream()).toBeNull();
	});
});

function getHostScenes(scenes: TScene[], change: (bg: TScene["tracks"]["main"]["elements"][number]) => TScene["tracks"]["main"]["elements"][number]): TScene[] {
	return scenes.map((scene) => scene.isMain
		? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: scene.tracks.main.elements.map((element, i) => (i === 0 ? change(element) : element)) } } }
		: scene) as TScene[];
}
