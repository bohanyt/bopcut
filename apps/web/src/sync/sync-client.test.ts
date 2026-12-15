import { afterEach, describe, expect, test } from "bun:test";
import type { Bookmark, TScene } from "@/timeline/types";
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
	let unsaved = false;
	let stored: TScene[] | null = null;
	const reloads: number[] = [];
	const shown: { stored: TScene[]; kept: TScene[] }[] = [];
	const names: [string, unknown][] = [];
	const settings: [Record<string, unknown>, unknown][] = [];
	const editor: SyncEditor = {
		getScenes: () => scenes,
		setScenes: (next) => { scenes = next; },
		isBusy: () => busy,
		hasUnsaved: () => unsaved,
		readStored: async () => { reloads.push(1); return stored ?? scenes; },
		showReloaded: (read, kept) => { shown.push({ stored: read, kept }); scenes = kept; },
		followName: (name, was) => { names.push([name, was]); },
		followSettings: (stored, was) => { settings.push([stored, was]); },
	};
	const listeners = new Map<string, () => void>();
	const source = { onmessage: null as ((event: { data: string }) => void) | null, closed: false, addEventListener: (type: string, listener: (event: { data?: string }) => void) => { listeners.set(type, () => listener({})); }, close() { this.closed = true; } };
	let opened = "";
	const fetchImpl = (async () => Response.json({ seq, enabled })) as unknown as typeof fetch;
	const push = (event: unknown) => source.onmessage?.({ data: encodeSyncJson(event) });
	return {
		editor, source, listeners, reloads, push, names, settings, shown,
		scenes: () => scenes,
		/** What reading the stored timeline gives (else the tab's own). */
		setStored: (next: TScene[]) => { stored = next; },
		setUnsaved: (value: boolean) => { unsaved = value; },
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

	test("notes merge note by note with other writers; a note both changed shows theirs and says so (#1427)", async () => {
		const h = harness();
		let told = 0;
		h.editor.notesOverridden = () => { told++; };
		const note = (id: string, extra: Partial<Bookmark> = {}) => ({ id, time: t(1), note: `note ${id}`, author: "agent", ...extra }) as Bookmark;
		const a = note("a", { review: "open" }), b = note("b", { time: t(2) });
		const kept = { ...a, review: "kept", resolved: true } as Bookmark;
		const replied = { ...b, replies: [{ id: "r1", author: "agent", text: "done", createdAt: "2026-01-01T00:00:00.000Z" }] } as Bookmark;
		const withNotes = (bookmarks: Bookmark[]) => h.scenes().with(0, { ...h.scenes()[0], bookmarks });
		const notes = () => h.scenes()[0].bookmarks;
		const reply: TimelineOp = { op: "scene.set", sceneId: h.scenes()[0].id, field: "bookmarks", from: [a, b], to: [a, replied] };
		session = await h.start();
		// An unsaved Keep stays next to the agent's reply.
		h.editor.setScenes(withNotes([kept, b]));
		h.push({ seq: 5, tab: "agent", ops: [reply] });
		expect(notes()).toEqual([kept, replied]);
		expect(told).toBe(0);
		// Another writer's change to a note this tab also changed, unsaved: the stored one shows, and it says so.
		h.editor.setScenes(withNotes([kept, { ...replied, note: "mine" } as Bookmark]));
		h.push({ seq: 6, tab: "agent", ops: [{ ...reply, from: [kept, replied], to: [kept, { ...replied, note: "theirs" }] }] });
		expect(notes()).toEqual([kept, { ...replied, note: "theirs" }]);
		expect(told).toBe(1);
		// A list it cannot merge (two notes with one id) takes the stored one too, so its next save removes nothing.
		h.editor.setScenes(withNotes([a, { ...a }]));
		h.push({ seq: 7, tab: "agent", ops: [{ ...reply, from: [b], to: [b, replied] }] });
		expect(notes()).toEqual([b, replied]);
		expect(told).toBe(2);
		told = 0;
		// A save the server merged with the agent's reply: the answer's list shows, with the tab's later change on top.
		const later = note("c", { time: t(3) });
		h.editor.setScenes(withNotes([kept, b, later]));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 9, missed: [{ seq: 8, tab: "agent", ops: [reply] }], refused: [],
			notes: [{ sceneId: h.scenes()[0].id, sent: [kept, b], stored: [kept, replied] }],
		} }));
		expect(notes()).toEqual([kept, replied, later]);
		expect(told).toBe(0);
		// The tab's change lost to the stored one: the server says so.
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 10, missed: [], refused: [], notesLost: 1,
			notes: [{ sceneId: h.scenes()[0].id, sent: [kept, replied, later], stored: [kept, replied, later] }],
		} }));
		expect(told).toBe(1);
		// A refused notes list (one that cannot be merged) puts the stored one back and says so too.
		h.editor.setScenes(withNotes([a, replied]));
		const refused = { index: 0, reason: "scene bookmarks changed", current: [b], op: { ...reply, from: [a, b], to: [a, replied] } };
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 11, missed: [], refused: [refused],
			notes: [{ sceneId: h.scenes()[0].id, sent: [a, replied], stored: [b] }] } }));
		expect(notes()).toEqual([b]);
		expect(told).toBe(2);
		// The same, with a note this tab added after the save: it stays on top of the stored list.
		h.editor.setScenes(withNotes([a, replied, later]));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 12, missed: [], refused: [refused],
			notes: [{ sceneId: h.scenes()[0].id, sent: [a, replied], stored: [b] }] } }));
		expect(notes()).toEqual([b, later]);
		expect(told).toBe(3);
	});

	test("old notes without an id: an unsaved change to one stays beside another writer's change to another (#1427)", async () => {
		const h = harness();
		let told = 0;
		h.editor.notesOverridden = () => { told++; };
		const old = { time: t(5), note: "old" } as Bookmark, older = { time: t(6), note: "older" } as Bookmark;
		const withNotes = (bookmarks: Bookmark[]) => h.scenes().with(0, { ...h.scenes()[0], bookmarks });
		session = await h.start();
		h.editor.setScenes(withNotes([{ ...old, note: "mine" }, older]));
		h.push({ seq: 5, tab: "other", ops: [{ op: "scene.set", sceneId: h.scenes()[0].id, field: "bookmarks", from: [old, older], to: [old, { ...older, note: "theirs" }] }] });
		expect(h.scenes()[0].bookmarks).toEqual([{ ...old, note: "mine" }, { ...older, note: "theirs" }]);
		expect(told).toBe(0);
	});

	test("a save refused in a way that reads the timeline again still says a note change of its was lost (#1427)", async () => {
		const h = harness();
		let told = 0;
		h.editor.notesOverridden = () => { told++; };
		const a = { id: "a", time: t(1), note: "a" } as Bookmark;
		session = await h.start();
		const notes = { index: 0, reason: "scene bookmarks changed", current: [], op: { op: "scene.set", sceneId: h.scenes()[0].id, field: "bookmarks", from: [], to: [a] } };
		const gone = { index: 1, reason: "no such element", current: undefined, op: moveBg(0, 1) };
		// Listed after the refusal that reads the timeline again, the notes are still counted.
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 6, missed: [], refused: [gone, notes] } }));
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(h.reloads.length).toBe(1);
		expect(told).toBe(1);
		// Without a notes change of its own, reading again says nothing about notes.
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: { seq: 7, missed: [], refused: [gone] } }));
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(told).toBe(1);
	});

	test("another writer's note change that a save did not touch is taken with this tab's later notes, so its next save keeps it (#1427)", async () => {
		const h = harness();
		let told = 0;
		h.editor.notesOverridden = () => { told++; };
		const a = { id: "a", time: t(1), note: "a" } as Bookmark, b = { id: "b", time: t(2), note: "b" } as Bookmark;
		const c = { id: "c", time: t(3), note: "c" } as Bookmark, edited = { ...a, note: "a by the agent" } as Bookmark;
		const sceneId = h.scenes()[0].id;
		h.editor.setScenes(h.scenes().with(0, { ...h.scenes()[0], bookmarks: [a, b] }));
		session = await h.start();
		// The save moved a clip and carried [a, b]; note c was added while it was on its way, and the agent
		// changed note a just before the server merged the save.
		h.editor.setScenes(h.scenes().with(0, { ...h.scenes()[0], bookmarks: [a, b, c] }));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 7, refused: [],
			missed: [{ seq: 6, tab: "agent", ops: [{ op: "scene.set", sceneId, field: "bookmarks", from: [a, b], to: [edited, b] }] }],
			notes: [{ sceneId, sent: [a, b], stored: [edited, b] }],
		} }));
		expect(h.scenes()[0].bookmarks).toEqual([edited, b, c]);
		expect(told).toBe(0);
		expect(session!.seq).toBe(7);
		// Note b changed here after the next save while the agent changed it too: theirs shows, and it says so.
		h.editor.setScenes(h.scenes().with(0, { ...h.scenes()[0], bookmarks: [edited, { ...b, note: "mine" } as Bookmark, c] }));
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 9, refused: [],
			missed: [{ seq: 8, tab: "agent", ops: [{ op: "scene.set", sceneId, field: "bookmarks", from: [edited, b, c], to: [edited, { ...b, note: "theirs" }, c] }] }],
			notes: [{ sceneId, sent: [edited, b, c], stored: [edited, { ...b, note: "theirs" }, c] }],
		} }));
		expect(h.scenes()[0].bookmarks).toEqual([edited, { ...b, note: "theirs" }, c]);
		expect(told).toBe(1);
	});

	test("a note change made on top of another writer's change taken in while the save was on its way stays (#1427)", async () => {
		const h = harness();
		let told = 0;
		h.editor.notesOverridden = () => { told++; };
		const a = { id: "a", time: t(1), note: "a" } as Bookmark;
		const sceneId = h.scenes()[0].id;
		const notes = (bookmarks: Bookmark[]) => h.editor.setScenes(h.scenes().with(0, { ...h.scenes()[0], bookmarks }));
		notes([a]);
		session = await h.start();
		// The save carried [a]; the agent's change to a came in on the stream before the answer, and the
		// person then changed a again.
		const theirs = { ...a, note: "a2" } as Bookmark;
		const event = { seq: 5, tab: "agent", ops: [{ op: "scene.set", sceneId, field: "bookmarks", from: [a], to: [theirs] } as TimelineOp] };
		h.push(event);
		expect(h.scenes()[0].bookmarks).toEqual([theirs]);
		const mine = { ...a, note: "a3" } as Bookmark;
		notes([mine]);
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 6, refused: [], missed: [event],
			notes: [{ sceneId, sent: [a], stored: [theirs] }],
		} }));
		expect(h.scenes()[0].bookmarks).toEqual([mine]);
		expect(told).toBe(0);
	});

	test("another writer changing a note and back, before this tab's save, leaves the tab with what the server stored (#1427)", async () => {
		const h = harness();
		let told = 0;
		h.editor.notesOverridden = () => { told++; };
		const x = { id: "x", time: t(1), note: "x" } as Bookmark;
		const sceneId = h.scenes()[0].id;
		const set = (from: Bookmark[], to: Bookmark[]): TimelineOp => ({ op: "scene.set", sceneId, field: "bookmarks", from, to });
		session = await h.start();
		const mine = [{ ...x, note: "mine" } as Bookmark];
		h.editor.setScenes(h.scenes().with(0, { ...h.scenes()[0], bookmarks: mine }));
		// The server had x again by the time this save came, so it stored the save as it was: no merge.
		syncSaveHook()!.saved("p1", encodeSyncJson({ skipped: false, sync: {
			seq: 7, refused: [],
			missed: [{ seq: 5, tab: "other", ops: [set([x], [{ ...x, note: "x1" } as Bookmark])] }, { seq: 6, tab: "other", ops: [set([{ ...x, note: "x1" } as Bookmark], [x])] }],
		} }));
		expect(h.scenes()[0].bookmarks).toEqual(mine);
		expect(told).toBe(0);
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
		h.editor.readStored = async () => {
			order.push("timeline");
			await new Promise<void>((resolve) => { reading = resolve; });
			return h.scenes();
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

	test("reading the timeline again puts this tab's unsaved edits back on top; a value changed there too keeps the stored one (#1457)", async () => {
		const h = harness();
		session = await h.start();
		const rename = (from: string, to: string): TimelineOp => ({ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "name", from, to });
		// Another tab renames the clip; this tab moves it to 2 s, saved (its own event comes back).
		h.push({ seq: 5, tab: "other", ops: [rename("bg", "Theirs")] });
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, startTime: t(2) })));
		h.push({ seq: 6, tab: session!.tab, ops: [moveBg(0, t(2))] });
		// Unsaved: on to 5 s, and its own name.
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, startTime: t(5), name: "Mine" })));
		h.setUnsaved(true);
		// The stored timeline was replaced: the clip renamed again, where this tab saved it.
		const stored = getHostScenes(fixture(), (bg) => ({ ...bg, startTime: t(2), name: "Restored" }));
		h.setStored(stored);
		h.push({ seq: 7, at: "", reset: true });
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(h.shown).toHaveLength(1);
		expect(h.shown[0].stored).toBe(stored);
		const bg = getHost(h.scenes()).tracks.main.elements[0];
		expect([bg.startTime, bg.name]).toEqual([t(5), "Restored"]);
		// Nothing unsaved: the stored timeline as it is.
		h.setUnsaved(false);
		h.listeners.get("reload")?.();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(h.shown[1].kept).toBe(h.shown[1].stored);
	});

	test("unsaved edits are counted from the timeline read again, and from the events after it (#1457)", async () => {
		const h = harness();
		session = await h.start();
		h.setStored(getHostScenes(fixture(), (bg) => ({ ...bg, startTime: t(1) })));
		h.listeners.get("reload")?.();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(bgStart(h.scenes())).toBe(t(1));
		h.push({ seq: 5, tab: "other", ops: [moveBg(t(1), t(3))] });
		// Unsaved: from 3 s on to 4 s.
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, startTime: t(4) })));
		h.setUnsaved(true);
		h.setStored(getHostScenes(fixture(), (bg) => ({ ...bg, startTime: t(3), name: "Stored" })));
		syncSaveHook()!.reload("p1");
		await new Promise((resolve) => setTimeout(resolve, 5));
		const bg = getHost(h.scenes()).tracks.main.elements[0];
		expect([bg.startTime, bg.name]).toEqual([t(4), "Stored"]);
	});

	test("an event that does not fit the copy unsaved edits are counted from: a reload shows the stored timeline as it is (#1457)", async () => {
		const h = harness();
		session = await h.start();
		// Committed before this tab started, after its timeline was read: the clip was at 2 s, not at 0.
		h.push({ seq: 5, tab: "other", ops: [moveBg(t(2), t(3))] });
		h.editor.setScenes(getHostScenes(h.scenes(), (bg) => ({ ...bg, name: "Mine" })));
		h.setUnsaved(true);
		const stored = getHostScenes(fixture(), (bg) => ({ ...bg, startTime: t(3) }));
		h.setStored(stored);
		h.push({ seq: 6, at: "", reset: true });
		await new Promise((resolve) => setTimeout(resolve, 5));
		// Never "back to 0": that difference came from a wrong copy.
		expect(h.shown).toHaveLength(1);
		expect(h.shown[0].kept).toBe(stored);
		expect(bgStart(h.scenes())).toBe(t(3));
	});

	test("saves wait while the timeline is read again (#1457)", async () => {
		const h = harness();
		session = await h.start();
		let reading: () => void = () => {};
		const read = h.editor.readStored;
		h.editor.readStored = async () => {
			await new Promise<void>((resolve) => { reading = resolve; });
			return read();
		};
		expect(syncSaveHook()?.reloading?.("p1")).toBe(false);
		syncSaveHook()!.reload("p1");
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(syncSaveHook()?.reloading?.("p1")).toBe(true);
		expect(syncSaveHook()?.reloading?.("other")).toBe(false);
		reading();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(syncSaveHook()?.reloading?.("p1")).toBe(false);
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
