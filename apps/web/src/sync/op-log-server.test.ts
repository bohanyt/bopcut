import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SerializedProject } from "@/services/storage/types";
import type { Bookmark, TScene } from "@/timeline/types";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import { writeProject } from "@/services/storage/server/projects";
import { diffScenes, encodeSyncJson, sameValue, type TimelineOp } from "./ops";
import { eventsAfter, FILE_WRITER, listen, postOps, resetSyncStates, syncHead, syncSnapshot, syncStateIds, type SyncEvent } from "./op-log-server";
import { scenesFromStored, scenesToStored } from "./stored-scenes";
import { handleSync } from "./sync-route";

let data: string;
const saved = process.env.BOPENCUT_DATA;
const ID = "p1";
const dir = () => path.join(data, "projects", ID);

async function storeProject(scenes: TScene[]) {
	await mkdir(dir(), { recursive: true });
	const project = {
		metadata: { id: ID, name: "p", duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
		scenes: scenesToStored(scenes),
		currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		version: 30,
	} as unknown as SerializedProject;
	await writeFile(path.join(dir(), "project.json"), JSON.stringify(project));
	return project;
}
const storedScenes = async () => scenesFromStored((JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject).scenes);
const bgStart = (scenes: TScene[]) => scenes[0].tracks.main.elements[0].startTime;
const moveBg = (from: number, to: number): TimelineOp => ({ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "startTime", from, to });

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "sync-log-"));
	process.env.BOPENCUT_DATA = data;
});
afterAll(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(data, { recursive: true, force: true });
});
beforeEach(async () => {
	resetSyncStates();
	await rm(dir(), { recursive: true, force: true });
	await storeProject(fixture());
});

/** The box moves from 0 to 100, and the title (an agent's, on which the person changed keyframes) follows it, 5 further. */
async function storeFollower() {
	const { followersUpToDate } = await import("@/timeline/property-follow");
	const [main] = fixture();
	const [title, box] = main.tracks.overlay.map(({ elements }) => elements[0]);
	Object.assign(box, { animations: boxKeys(100) });
	Object.assign(title, {
		agentId: "title", humanFields: ["keyframes.transform.positionX"],
		animations: { "transform.positionX": { keys: [], follow: { to: ["box"], path: "transform.positionX", amount: 1, offset: 5, delay: 0 } } },
	});
	const scenes = [{ ...main, tracks: followersUpToDate(main.tracks) }];
	await storeProject(scenes);
	return scenes;
}
const boxKeys = (to: number) => ({ "transform.positionX": { keys: [0, to].map((value, index) => ({ id: `k${index}`, time: t(index), value, segmentToNext: "linear", tangentMode: "flat" })) } });
const titleEnds = (scenes: TScene[]) => (scenes[0].tracks.overlay[0].elements[0].animations!["transform.positionX"] as { keys: { value: number }[] }).keys.map(({ value }) => value);

describe("the server's op log", () => {
	test("stored scenes read back as the editor holds them", () => {
		const scenes = fixture();
		expect(sameValue(scenesFromStored(scenesToStored(scenes)), scenes)).toBe(true);
	});

	test("accepted ops are numbered, written to the project file and sent to listeners", async () => {
		expect(await syncHead(ID)).toBe(0);
		const heard: SyncEvent[] = [];
		const stop = listen(ID, (event) => heard.push(event));
		const result = await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		stop();
		expect(result).toEqual({ seq: 1, refused: [] });
		expect(bgStart(await storedScenes())).toBe(t(2));
		const project = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		expect(project.metadata.duration).toBe(t(12));
		expect(heard).toHaveLength(1);
		expect(heard[0]).toMatchObject({ seq: 1, tab: "a", ops: [moveBg(0, t(2))] });
		expect(await eventsAfter(ID, 0)).toHaveLength(1);
		expect(await syncHead(ID)).toBe(1);
	});

	test("what follows a property of a changed clip goes along, also on a clip the person changed, and is no refusal", async () => {
		const scenes = await storeFollower();
		expect(titleEnds(await storedScenes())).toEqual([5, 105]);
		const heard: SyncEvent[] = [];
		const stop = listen(ID, (event) => heard.push(event));
		const moves = { op: "element.set", sceneId: "main", trackId: "t-gfx", elementId: "box", field: "animations", from: scenes[0].tracks.overlay[1].elements[0].animations, to: boxKeys(300) } as TimelineOp;
		expect(await postOps(ID, { tab: "agent", actor: "agent", ops: [moves] })).toEqual({ seq: 1, refused: [] });
		expect(titleEnds(await storedScenes())).toEqual([5, 305]);
		expect((heard[0] as { ops: { elementId: string }[] }).ops.map(({ elementId }) => elementId)).toEqual(["box", "title"]);
		// A draft works it out itself, and sends it: that is what the person's clip gets anyway.
		const { followersUpToDate } = await import("@/timeline/property-follow");
		const before = await storedScenes();
		const after = structuredClone(before);
		Object.assign(after[0].tracks.overlay[1].elements[0], { animations: boxKeys(50) });
		const drafted = diffScenes(before, [{ ...after[0], tracks: followersUpToDate(after[0].tracks) }]);
		expect(drafted).toHaveLength(2);
		expect(await postOps(ID, { tab: "draft", actor: "agent", ops: drafted })).toEqual({ seq: 2, refused: [] });
		expect(titleEnds(await storedScenes())).toEqual([5, 55]);
		// Another link is the person's to change.
		const other = { op: "element.set", sceneId: "main", trackId: "t-text", elementId: "title", field: "animations", from: (await storedScenes())[0].tracks.overlay[0].elements[0].animations, to: boxKeys(1) } as TimelineOp;
		expect((await postOps(ID, { tab: "agent", actor: "agent", ops: [other] }))?.refused).toMatchObject([{ reason: expect.stringContaining("the person changed its keyframes") }]);
		stop();
	});

	test("a stale op is refused with the stored value; the rest of its batch applies", async () => {
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		// Tab B still thinks the clip starts at 0, and also renames it.
		const result = await postOps(ID, { tab: "b", ops: [
			moveBg(0, t(5)),
			{ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "name", from: "bg", to: "Intro" },
		] });
		expect(result).toEqual({ seq: 2, refused: [{ index: 0, reason: "element startTime changed", current: t(2) }] });
		const scenes = await storedScenes();
		expect([bgStart(scenes), scenes[0].tracks.main.elements[0].name]).toEqual([t(2), "Intro"]);
		// Nothing left to apply: no new number.
		expect(await postOps(ID, { tab: "b", ops: [moveBg(0, t(7))] })).toMatchObject({ seq: 2, refused: [{ index: 0 }] });
	});

	test("a whole-project save from elsewhere comes to the listeners as the ops it made (#1457)", async () => {
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		const heard: SyncEvent[] = [];
		const stop = listen(ID, (event) => heard.push(event));
		const current = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		const replaced = fixture();
		replaced[0].tracks.main.elements[0] = { ...replaced[0].tracks.main.elements[0], startTime: t(9) } as never;
		await writeProject(ID, { ...current, scenes: scenesToStored(replaced) }, current);
		expect(await syncHead(ID)).toBe(2);
		stop();
		expect(heard).toEqual([{ seq: 2, at: expect.any(String), tab: FILE_WRITER, ops: [moveBg(t(2), t(9))] }]);
		// Ops now apply to the replaced timeline.
		expect(await postOps(ID, { tab: "a", ops: [moveBg(t(9), t(10))] })).toEqual({ seq: 3, refused: [] });
	});

	test("a rename from elsewhere changes no number; a tab's save from before it still merges and hears the name (#1457)", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		const heard: SyncEvent[] = [];
		const stop = listen(ID, (event) => heard.push(event));
		const opened = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		await writeProject(ID, { ...opened, metadata: { ...opened.metadata, name: "Renamed" } }, opened);
		expect(await syncHead(ID)).toBe(1);
		stop();
		expect(heard).toEqual([]);
		// Tab b, based on event 1 and still named "p", moves the clip on.
		const scenes = await storedScenes();
		scenes[0].tracks.main.elements[0] = { ...scenes[0].tracks.main.elements[0], startTime: t(4) } as never;
		const current = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		const answer = await mergeSaveLocked(ID, { base: 1, tab: "b", current, value: { ...opened, scenes: scenesToStored(scenes) } });
		expect(answer).toMatchObject({ seq: 2, refused: [], wrote: true, project: { name: "Renamed", was: "p" } });
		const stored = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		expect([stored.metadata.name, bgStart(await storedScenes())]).toEqual(["Renamed", t(4)]);
	});

	test("a whole-project save from elsewhere that also changes the settings: a tab based on its ops keeps them (#1457)", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		const opened = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		const replaced = fixture();
		replaced[0].tracks.main.elements[0] = { ...replaced[0].tracks.main.elements[0], startTime: t(9) } as never;
		const vertical = { ...opened.settings, canvasSize: { width: 1080, height: 1920 } };
		await writeProject(ID, { ...opened, settings: vertical, metadata: { ...opened.metadata, name: "Replaced" }, scenes: scenesToStored(replaced) }, opened);
		expect(await syncHead(ID)).toBe(2);
		// Tab b never saved: it took in event 2 (the timeline only), and still has the old settings and name.
		const scenes = await storedScenes();
		scenes[0].tracks.main.elements[0] = { ...scenes[0].tracks.main.elements[0], startTime: t(4) } as never;
		const current = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		const answer = await mergeSaveLocked(ID, { base: 2, tab: "b", current, value: { ...opened, scenes: scenesToStored(scenes) } });
		expect(answer).toMatchObject({ seq: 3, refused: [], wrote: true, project: { name: "Replaced", was: "p", settings: vertical } });
		const stored = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
		expect([stored.metadata.name, stored.settings.canvasSize, bgStart(await storedScenes())]).toEqual(["Replaced", vertical.canvasSize, t(4)]);
	});

	test("the numbering survives a restart, and a file changed while the server was down resets it", async () => {
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		resetSyncStates();
		expect(await syncHead(ID)).toBe(1);
		resetSyncStates();
		await storeProject(fixture());
		expect(await syncHead(ID)).toBe(2);
		expect((await eventsAfter(ID, 1))?.[0]).toMatchObject({ seq: 2, reset: true });
	});

	test("a tab behind the oldest kept event is told to reload", async () => {
		await writeFile(path.join(dir(), "ops.jsonl"), [10, 11].map((seq) => encodeSyncJson({ seq, at: "", tab: "x", ops: [] }) + "\n").join(""));
		const project = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8"));
		const { revision } = await import("@/services/storage/server/files");
		await writeFile(path.join(dir(), "ops-head.json"), JSON.stringify({ seq: 11, revision: revision(project) }));
		expect(await syncHead(ID)).toBe(11);
		expect(await eventsAfter(ID, 3)).toBeNull();
		expect(await eventsAfter(ID, 10)).toHaveLength(1);
	});
});

describe("the sync route", () => {
	const req = (pathname: string, init?: RequestInit) => new Request(`http://127.0.0.1:3000${pathname}`, init);

	test("checks the project, the sender and the body", async () => {
		const live = process.env.BOPENCUT_LIVE_SYNC;
		const post = ({ body, headers }: { body: string; headers?: Record<string, string> }) => handleSync(req("/api/sync/p1/ops", { method: "POST", body, headers }), [ID, "ops"]);
		const move = encodeSyncJson({ tab: "a", ops: [moveBg(0, t(1))] });
		try {
			// With live sync off, ops change nothing.
			delete process.env.BOPENCUT_LIVE_SYNC;
			expect((await post({ body: move })).status).toBe(409);
			expect(bgStart(await storedScenes())).toBe(t(0));
			process.env.BOPENCUT_LIVE_SYNC = "1";
			expect((await handleSync(req("/api/sync/p1/head"), [ID, "head"])).status).toBe(200);
			expect((await handleSync(req("/api/sync/nope/head"), ["nope", "head"])).status).toBe(404);
			expect((await post({ body: "{" })).status).toBe(400);
			expect((await post({ body: JSON.stringify({ tab: "a", ops: [{}] }) })).status).toBe(400);
			expect((await post({ body: encodeSyncJson({ tab: "a", ops: [] }), headers: { origin: "http://evil.test" } })).status).toBe(403);
			expect(await (await post({ body: move })).json()).toEqual({ seq: 1, refused: [] });
		} finally {
			if (live === undefined) delete process.env.BOPENCUT_LIVE_SYNC;
			else process.env.BOPENCUT_LIVE_SYNC = live;
		}
	});

	test("with live sync off, opening a project checks it exists and keeps no timeline in memory", async () => {
		const live = process.env.BOPENCUT_LIVE_SYNC;
		try {
			delete process.env.BOPENCUT_LIVE_SYNC;
			const head = await handleSync(req("/api/sync/p1/head"), [ID, "head"]);
			expect(await head.json()).toEqual({ seq: 0, enabled: false });
			expect((await handleSync(req("/api/sync/nope/head"), ["nope", "head"])).status).toBe(404);
			// An agent reading the timeline (read_timeline, list_mixes) gets the file's.
			const snapshot = await syncSnapshot(ID);
			expect(snapshot?.seq).toBe(0);
			expect(snapshot?.scenes.map(({ id }) => id)).toEqual(fixture().map(({ id }) => id));
			expect(await syncSnapshot("nope")).toBeNull();
			expect(syncStateIds()).toEqual([]);
			// Each whole-project save is numbered, so read_changes tells the agent the timeline changed.
			const rename = async (name: string) => {
				const stored = JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
				await writeFile(path.join(dir(), "project.json"), JSON.stringify({ ...stored, metadata: { ...stored.metadata, name } }));
			};
			await rename("one");
			expect((await syncSnapshot(ID))?.seq).toBe(1);
			expect((await eventsAfter(ID, 0))?.map(({ seq, ...event }) => ({ seq, reset: "reset" in event }))).toEqual([{ seq: 1, reset: true }]);
			// A name of another length: rewritten in place within one timestamp tick, a file of the same size looks unchanged.
			await rename("second");
			expect((await eventsAfter(ID, 1))?.map(({ seq }) => seq)).toEqual([2]);
			expect((await syncSnapshot(ID))?.seq).toBe(2);
			expect(syncStateIds()).toEqual([]);
			// Its timeline is read when something needs it (here ops), numbered on from there.
			await rename("three");
			expect(await syncHead(ID)).toBe(3);
			expect(syncStateIds()).toEqual([ID]);
			expect((await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] }))?.seq).toBe(4);
			expect(bgStart(await storedScenes())).toBe(t(2));
			// Logged ops then a whole-project save, read after a restart: numbered as the reset loading it gives.
			resetSyncStates();
			await storeProject(fixture());
			expect((await syncSnapshot(ID))?.seq).toBe(5);
			expect(syncStateIds()).toEqual([]);
			expect(await syncHead(ID)).toBe(5);
			// Read in full with the file unchanged: ops apply to its timeline.
			expect(await postOps(ID, { tab: "a", ops: [moveBg(0, t(3))] })).toEqual({ seq: 6, refused: [] });
			expect(bgStart(await storedScenes())).toBe(t(3));
		} finally {
			if (live === undefined) delete process.env.BOPENCUT_LIVE_SYNC;
			else process.env.BOPENCUT_LIVE_SYNC = live;
		}
	});

	test("a listener's stop takes away only its own", async () => {
		const stopOld = listen(ID, () => {});
		resetSyncStates();
		const heard: number[] = [];
		const stop = listen(ID, (event) => heard.push(event.seq));
		stopOld();
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(1))] });
		stop();
		expect(heard).toEqual([1]);
	});

	test("events: the backlog after N, then each new event, with no gap", async () => {
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(1))] });
		const abort = new AbortController();
		const response = await handleSync(req("/api/sync/p1/events?after=0", { signal: abort.signal }), [ID, "events"]);
		expect(response.headers.get("content-type")).toBe("text/event-stream");
		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let text = "";
		const until = async (needle: string) => {
			while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
		};
		await until("id: 1");
		await postOps(ID, { tab: "b", ops: [moveBg(t(1), t(3))] });
		await until("id: 2");
		abort.abort();
		const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
		expect(ids).toEqual([1, 2]);
		expect(text).toContain('"tab":"b"');
		await reader.cancel().catch(() => {});
	});
});

describe("a tab's save merged with other tabs' changes", () => {
	const project = async () => JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")) as SerializedProject;
	/** A tab's whole-project save: the stored project with its own timeline. */
	const saveFrom = async (edit: (scenes: TScene[]) => void, base = fixture()) => {
		const current = await project();
		const scenes = structuredClone(base);
		edit(scenes);
		return { current, value: { ...current, scenes: scenesToStored(scenes) } as SerializedProject };
	};
	const bg = (scenes: TScene[]) => scenes[0].tracks.main.elements[0] as unknown as { startTime: number; name: string };

	test("changes from the same base by two tabs both stay; the second tab gets the first one's change back", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const a = await saveFrom((scenes) => { bg(scenes).startTime = t(2); });
		const first = await mergeSaveLocked(ID, { base: 0, tab: "a", ...a });
		expect(first).toMatchObject({ seq: 1, refused: [], missed: [], wrote: true });
		const b = await saveFrom((scenes) => { bg(scenes).name = "Intro"; });
		const second = await mergeSaveLocked(ID, { base: 0, tab: "b", ...b });
		expect(second).toMatchObject({ seq: 2, refused: [], wrote: true });
		expect("missed" in second && second.missed.map((event) => event.seq)).toEqual([1]);
		const stored = await storedScenes();
		expect([bgStart(stored), stored[0].tracks.main.elements[0].name]).toEqual([t(2), "Intro"]);
	});

	test("the revision read with the file is used, not hashed again (#1461)", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const known = () => (globalThis as { __bopcutProjectRevisions?: Map<string, { stamp: string; revision: string }> }).__bopcutProjectRevisions?.get(ID);
		await postOps(ID, { tab: "a", ops: [moveBg(0, t(2))] });
		// After a restart, the log is checked against the revision remembered for the file this server wrote.
		resetSyncStates();
		known()!.revision = "remembered";
		expect((await eventsAfter(ID, 1))?.[0]).toMatchObject({ seq: 2, reset: true });
		// A merged save is checked against the revision the save route read with the file.
		resetSyncStates();
		const save = await saveFrom((scenes) => { bg(scenes).name = "Intro"; }, await storedScenes());
		expect(await mergeSaveLocked(ID, { base: 2, tab: "b", ...save, currentRevision: "remembered" })).toMatchObject({ seq: 3, refused: [], wrote: true });
	});

	test("a tab's Keep on one note and an agent's reply on another both stay (#1427)", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const note = (id: string, extra: Partial<Bookmark> = {}) => ({ id, time: t(1), note: `note ${id}`, author: "agent", ...extra }) as Bookmark;
		const a = note("a", { review: "open" }), b = note("b", { time: t(2) });
		const base = fixture();
		base[0] = { ...base[0], bookmarks: [a, b] };
		await storeProject(base);
		const replied = { ...b, replies: [{ id: "r1", author: "agent", text: "done", createdAt: "2026-01-01T00:00:00.000Z" }] } as Bookmark;
		await postOps(ID, { tab: "agent", ops: [{ op: "scene.set", sceneId: base[0].id, field: "bookmarks", from: [a, b], to: [a, replied] }] });
		// The tab Kept a from event 0, before it saw the reply.
		const kept = { ...a, review: "kept", resolved: true } as Bookmark;
		const keep = await mergeSaveLocked(ID, { base: 0, tab: "tab", ...(await saveFrom((scenes) => { scenes[0].bookmarks = [kept, b]; }, base)) });
		// The answer gives the tab the stored list with what it sent.
		expect(keep).toMatchObject({ seq: 2, refused: [], wrote: true, notes: [{ sceneId: base[0].id, sent: [kept, b], stored: [kept, replied] }] });
		expect("notesLost" in keep).toBe(false);
		expect((await storedScenes())[0].bookmarks).toEqual([kept, replied]);
		// Logged as what was stored and what it became, so other tabs apply it as is.
		expect((await eventsAfter(ID, 1))?.[0]).toMatchObject({ seq: 2, ops: [{ field: "bookmarks", from: [a, replied], to: [kept, replied] }] });
		// Another tab changed the replied note's text from event 0: a different field, so both stay.
		const edited = await mergeSaveLocked(ID, { base: 0, tab: "edit", ...(await saveFrom((scenes) => { scenes[0].bookmarks = [a, { ...b, note: "mine" } as Bookmark]; }, base)) });
		expect(edited).toMatchObject({ seq: 3, refused: [], wrote: true });
		expect((await storedScenes())[0].bookmarks).toEqual([kept, { ...replied, note: "mine" }]);
		// A third tab changed the same text from event 0: the stored note stays, nothing is written, and
		// the answer says the tab's change lost, with the stored list.
		const late = await mergeSaveLocked(ID, { base: 0, tab: "late", ...(await saveFrom((scenes) => { scenes[0].bookmarks = [a, { ...b, note: "other" } as Bookmark]; }, base)) });
		expect(late).toMatchObject({ seq: 3, refused: [], wrote: false, notesLost: 1, notes: [{ stored: [kept, { ...replied, note: "mine" }] }] });
		expect("missed" in late && late.missed.map((event) => event.seq)).toEqual([1, 2, 3]);
		// An agent's stale notes list is still refused, as before (postOps does not merge).
		const agent = await postOps(ID, { tab: "agent", actor: "agent", ops: [{ op: "scene.set", sceneId: base[0].id, field: "bookmarks", from: [a, b], to: [a] }] });
		expect(agent?.refused.map(({ reason }) => reason)).toEqual(["scene bookmarks changed"]);
	});

	test("a save that did not touch the notes gets another writer's notes change back, and its next save keeps it (#1427)", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const a = { id: "a", time: t(1), note: "a" } as Bookmark, b = { id: "b", time: t(2), note: "b" } as Bookmark;
		const edited = { ...a, note: "a by the agent" } as Bookmark, c = { id: "c", time: t(3), note: "c" } as Bookmark;
		const base = fixture();
		base[0] = { ...base[0], bookmarks: [a, b] };
		await storeProject(base);
		await postOps(ID, { tab: "agent", ops: [{ op: "scene.set", sceneId: base[0].id, field: "bookmarks", from: [a, b], to: [edited, b] }] });
		// The tab moved a clip from event 0, with the notes as it had them.
		const moved = await mergeSaveLocked(ID, { base: 0, tab: "tab", ...(await saveFrom((scenes) => { bg(scenes).startTime = t(2); }, base)) });
		expect(moved).toMatchObject({ seq: 2, refused: [], wrote: true, notes: [{ sceneId: base[0].id, sent: [a, b], stored: [edited, b] }] });
		// Its next save, from event 2, holds the stored list with the note it added: nothing goes back.
		const next = await mergeSaveLocked(ID, { base: 2, tab: "tab", ...(await saveFrom((scenes) => { bg(scenes).startTime = t(2); scenes[0].bookmarks = [edited, b, c]; }, base)) });
		expect(next).toMatchObject({ seq: 3, refused: [], wrote: true });
		expect("notes" in next).toBe(false);
		expect((await storedScenes())[0].bookmarks).toEqual([edited, b, c]);
		// A save whose notes are what is stored gets none back.
		expect("notes" in (await mergeSaveLocked(ID, { base: 3, tab: "tab", ...(await saveFrom((scenes) => { bg(scenes).startTime = t(4); scenes[0].bookmarks = [edited, b, c]; }, base)) }))).toBe(false);
	});

	test("a notes list that cannot be merged is refused, and the answer gives the tab the stored list (#1427)", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		// An old note without an id, moved by the agent and by the tab to different frames: not matched up.
		const old = { time: t(5), note: "old" } as Bookmark;
		const base = fixture();
		base[0] = { ...base[0], bookmarks: [old] };
		await storeProject(base);
		await postOps(ID, { tab: "agent", ops: [{ op: "scene.set", sceneId: base[0].id, field: "bookmarks", from: [old], to: [{ ...old, time: t(6) }] }] });
		const save = await mergeSaveLocked(ID, { base: 0, tab: "tab", ...(await saveFrom((scenes) => { scenes[0].bookmarks = [{ ...old, time: t(7) }]; }, base)) });
		expect(save).toMatchObject({
			seq: 1, wrote: false,
			refused: [{ reason: "scene bookmarks changed", op: { field: "bookmarks" } }],
			notes: [{ sceneId: base[0].id, sent: [{ ...old, time: t(7) }], stored: [{ ...old, time: t(6) }] }],
		});
		expect((await storedScenes())[0].bookmarks).toEqual([{ ...old, time: t(6) }]);
	});

	test("the same field from an old base is refused with the stored value", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		await mergeSaveLocked(ID, { base: 0, tab: "a", ...(await saveFrom((scenes) => { bg(scenes).startTime = t(2); })) });
		const late = await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await saveFrom((scenes) => { bg(scenes).startTime = t(5); })) });
		expect(late).toMatchObject({ seq: 1, wrote: false, refused: [{ reason: "element startTime changed", current: t(2), op: { field: "startTime", to: t(5) } }] });
		expect(bgStart(await storedScenes())).toBe(t(2));
	});

	test("a save with nothing new writes nothing; a settings change writes without a reset", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const same = await saveFrom(() => {});
		expect(await mergeSaveLocked(ID, { base: 0, tab: "a", ...same })).toMatchObject({ seq: 0, wrote: false });
		const current = await project();
		const settings = { ...current, settings: { ...current.settings, fps: { numerator: 25, denominator: 1 } } } as SerializedProject;
		expect(await mergeSaveLocked(ID, { base: 0, tab: "a", value: settings, current })).toMatchObject({ seq: 0, wrote: true });
		expect((await project()).settings.fps.numerator).toBe(25);
		const heard: SyncEvent[] = [];
		const stop = listen(ID, (event) => heard.push(event));
		expect(await syncHead(ID)).toBe(0);
		stop();
		expect(heard).toEqual([]);
	});

	test("a tab that has not seen another tab's rename or settings change does not put the old values back", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		// Both tabs opened the project at event 0, named "p" at 30 fps.
		const opened = await project();
		const tabSave = async (fields: Partial<SerializedProject>, edit: (scenes: TScene[]) => void = () => {}) => {
			const scenes = structuredClone(fixture());
			edit(scenes);
			return { current: await project(), value: { ...opened, ...fields, scenes: scenesToStored(scenes) } as SerializedProject };
		};
		// Tab a renames the project and sets 25 fps.
		const renamed = { metadata: { ...opened.metadata, name: "AAA" }, settings: { ...opened.settings, fps: { numerator: 25, denominator: 1 } } };
		expect(await mergeSaveLocked(ID, { base: 0, tab: "a", ...(await tabSave(renamed)) })).toMatchObject({ wrote: true });
		// Tab b, still holding "p" and 30 fps, moves a clip and changes the canvas: both tabs' changes stay.
		const canvas = { settings: { ...opened.settings, canvasSize: { width: 1080, height: 1920 } } };
		expect(await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await tabSave(canvas, (scenes) => { bg(scenes).startTime = t(2); })) })).toMatchObject({ seq: 1, wrote: true });
		let stored = await project();
		expect([stored.metadata.name, stored.settings.fps.numerator, stored.settings.canvasSize.width, bgStart(await storedScenes())]).toEqual(["AAA", 25, 1080, t(2)]);
		// Its next save, from event 1 (whose fields it never had), still keeps them.
		expect(await mergeSaveLocked(ID, { base: 1, tab: "b", ...(await tabSave(canvas, (scenes) => { bg(scenes).startTime = t(3); })) })).toMatchObject({ seq: 2, wrote: true });
		stored = await project();
		expect([stored.metadata.name, stored.settings.fps.numerator, bgStart(await storedScenes())]).toEqual(["AAA", 25, t(3)]);
		// A rename it makes itself is the later change, and wins.
		const named = { ...canvas, metadata: { ...opened.metadata, name: "BBB" } };
		expect(await mergeSaveLocked(ID, { base: 2, tab: "b", ...(await tabSave(named, (scenes) => { bg(scenes).startTime = t(3); })) })).toMatchObject({ wrote: true });
		stored = await project();
		expect([stored.metadata.name, stored.settings.fps.numerator]).toEqual(["BBB", 25]);
	});

	test("the answer tells a tab that missed a rename the stored name, and the name it saved", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const opened = await project();
		const save = async (name: string) => ({ current: await project(), value: { ...opened, metadata: { ...opened.metadata, name } } as SerializedProject });
		expect(await mergeSaveLocked(ID, { base: 0, tab: "a", ...(await save("AAA")) })).not.toHaveProperty("project");
		expect(await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await save("p")) })).toMatchObject({ project: { name: "AAA", was: "p" } });
	});

	test("the answer tells a tab that missed a settings change the stored settings, and the ones it saved", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const opened = await project();
		const save = async (settings: SerializedProject["settings"]) => ({ current: await project(), value: { ...opened, settings } as SerializedProject });
		const fps25 = { ...opened.settings, fps: { numerator: 25, denominator: 1 } };
		expect(await mergeSaveLocked(ID, { base: 0, tab: "a", ...(await save(fps25)) })).not.toHaveProperty("project");
		// Tab b still has 30 fps and changes the canvas: both changes are kept, and b hears the merged settings.
		const portrait = { ...opened.settings, canvasSize: { width: 1080, height: 1920 } };
		const answer = await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await save(portrait)) });
		expect(answer).toMatchObject({ project: { settings: { fps: { numerator: 25 }, canvasSize: { width: 1080 } }, settingsWas: portrait } });
		expect(answer).not.toHaveProperty("project.name");
		// Once b has them, its next save carries nothing to follow.
		const merged = (answer as unknown as { project: { settings: SerializedProject["settings"] } }).project.settings;
		expect(await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await save(merged)) })).not.toHaveProperty("project");
	});

	test("a name and settings the answer gave a tab are no change of its own in its next save", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		const opened = await project();
		const save = async (name: string, width: number) => ({ current: await project(), value: { ...opened, metadata: { ...opened.metadata, name }, settings: { ...opened.settings, canvasSize: { width, height: 1080 } } } as SerializedProject });
		await mergeSaveLocked(ID, { base: 0, tab: "a", ...(await save("AAA", 1000)) });
		// Tab b hears both, tab a changes them again, and b saves what it was told.
		expect(await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await save("p", 1920)) })).toMatchObject({ project: { name: "AAA", settings: { canvasSize: { width: 1000 } } } });
		await mergeSaveLocked(ID, { base: 0, tab: "a", ...(await save("BBB", 1200)) });
		expect(await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await save("AAA", 1000)) })).toMatchObject({ project: { name: "BBB", was: "AAA", settings: { canvasSize: { width: 1200 } } } });
		const stored = await project();
		expect([stored.metadata.name, stored.settings.canvasSize.width]).toEqual(["BBB", 1200]);
		// What it changes itself still counts.
		await mergeSaveLocked(ID, { base: 0, tab: "b", ...(await save("CCC", 1200)) });
		expect((await project()).metadata.name).toBe("CCC");
	});

	test("a base the server no longer knows asks the tab to reload", async () => {
		const { mergeSaveLocked } = await import("./op-log-server");
		expect(await mergeSaveLocked(ID, { base: 7, tab: "a", ...(await saveFrom(() => {})) })).toMatchObject({ reload: true });
	});
});
