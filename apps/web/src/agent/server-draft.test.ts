import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { eventsAfter, postOps, resetSyncStates } from "@/sync/op-log-server";
import { scenesFromStored, scenesToStored } from "@/sync/stored-scenes";
import type { CompoundElement, TScene, TimelineElement, VideoElement } from "@/timeline";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import { poseAt } from "@/attach/follow";
import { makePatchVideo } from "@/reframe/__tests__/patch-video";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import { buildTemplate } from "@/templates/build";
import { buildOwnTemplate } from "@/templates/build-own";
import { checkTemplateFile } from "@/templates/file";
import { toPictureData } from "@/templates/picture-data";
import { fieldChoices, toTemplateFile } from "@/templates/save";
import { applyPendingDraftOnServer, serverDraftable } from "./server-draft";
import { claimDraftRev, resetDraftClaims } from "./draft-claims";
import { queueDraft, queuedDrafts } from "./draft-queue";
import { checkProject } from "./check-server";
import { localizeErrorDetail } from "@/i18n/error-details";
import { createTranslator } from "@/i18n/translate";
import { listVersions, openStagedDraft, openVersion } from "@/services/storage/server/versions";
import { reviewableDraft } from "./staged-draft";

const ID = "p1";
let data: string;
let workspace: string;
const env = { data: process.env.BOPENCUT_DATA, sync: process.env.BOPENCUT_LIVE_SYNC };
const dir = () => path.join(data, "projects", ID);

async function storeProject(scenes: TScene[]) {
	await mkdir(path.join(dir(), "media", "_metadata"), { recursive: true });
	await writeFile(path.join(dir(), "project.json"), JSON.stringify({
		metadata: { id: ID, name: "Saved", duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
		scenes: scenesToStored(scenes), currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		version: CURRENT_PROJECT_VERSION,
	}));
	await writeFile(path.join(dir(), "media", "_metadata", "media-voice.json"), JSON.stringify({ name: "Voice 1", type: "audio", duration: 8, diskFile: "media-voice.m4a" }));
	await writeFile(path.join(dir(), "media", "_metadata", "media-bg.json"), JSON.stringify({ name: "Stream", type: "video", duration: 10, width: 1920, height: 1080, diskFile: "media-bg.mp4" }));
	// The files themselves: a draft places only media whose file is in the project folder.
	await writeFile(path.join(dir(), "media", "media-voice.m4a"), "voice");
	await writeFile(path.join(dir(), "media", "media-bg.mp4"), "stream");
}
const stored = async () => scenesFromStored(JSON.parse(await readFile(path.join(dir(), "project.json"), "utf8")).scenes);
const bg = (scenes: TScene[]) => scenes[0].tracks.main.elements[0];
const readJson = async (...parts: string[]) => JSON.parse(await readFile(path.join(workspace, ...parts), "utf8"));
let revs = 0;
async function submit(ops: unknown[], extra: Record<string, unknown> = {}) {
	const rev = `mcp-test-${++revs}`;
	await writeFile(path.join(workspace, "draft.json"), JSON.stringify({ schema: "opencut-agent-draft-1", rev, projectId: ID, ...extra, ops }));
	return applyPendingDraftOnServer(workspace, ID, rev, AbortSignal.timeout(10_000));
}

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "server-draft-"));
	process.env.BOPENCUT_DATA = data;
});
afterAll(async () => {
	for (const [key, value] of [["BOPENCUT_DATA", env.data], ["BOPENCUT_LIVE_SYNC", env.sync]] as const) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	await rm(data, { recursive: true, force: true });
});
beforeEach(async () => {
	process.env.BOPENCUT_LIVE_SYNC = "1";
	resetSyncStates();
	await rm(dir(), { recursive: true, force: true });
	await storeProject(fixture());
	workspace = await mkdtemp(path.join(data, "ws-"));
});

describe("drafts the server applies when no tab has the project open", () => {
	test("only drafts a timeline takes without a browser", () => {
		expect(serverDraftable([{ op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }, { op: "note", text: "check", start: 1 }])).toBe(true);
		expect(serverDraftable([{ op: "add", track: { name: "Voice" }, element: { name: "v", mediaId: "media-voice", start: 0, duration: 2 } }])).toBe(true);
		expect(serverDraftable([{ op: "add", track: { name: "B-roll" }, element: { name: "a", asset: { path: "shots/a.mp4", type: "video" }, start: 0 } }])).toBe(false);
		expect(serverDraftable([{ op: "multicam", media: ["media-a", "media-b"] }])).toBe(true);
		expect(serverDraftable([{ op: "rules", match: ["bg"], rules: { opacity: null } }])).toBe(true);
		expect(serverDraftable([{ op: "multicam", media: ["media-a", { path: "shots/b.mp4", type: "video", name: "b" }] }])).toBe(false);
		expect(serverDraftable([{ op: "add", track: { name: "Icons" }, element: { name: "i", icon: { name: "star" }, start: 0, duration: 1 } }])).toBe(false);
		expect(serverDraftable([{ op: "add", track: { name: "Captions" }, element: { name: "c", caption: { text: "hi", preset: "bold" }, start: 0, duration: 1 } }])).toBe(false);
		expect(serverDraftable([{ op: "freeze", match: { id: "bg" }, at: 1, duration: 1 }])).toBe(false);
		expect(serverDraftable([{ op: "words", mediaId: "media-voice", words: [] }])).toBe(false);
		expect(serverDraftable([{ op: "face-follow", match: { id: "bg" }, point: { x: 0.5, y: 0.5 } }])).toBe(true);
		expect(serverDraftable([{ op: "follow-point", match: { id: "title" }, video: { id: "bg" }, point: { x: 0.5, y: 0.5 } }])).toBe(true);
		expect(serverDraftable([{ op: "split-shots", match: { id: "bg" } }])).toBe(true);
		expect(serverDraftable(["roll", "slip", "slide"].map((op) => ({ op, match: { id: "bg" }, by: 0.5 })))).toBe(true);
		expect(serverDraftable([{ op: "split-layout", match: { id: "bg" }, facecam: { x: 0.7, y: 0.6, width: 0.25, height: 0.35 } }])).toBe(true);
		const title = { name: "Title", text: "Hi", start: 0, duration: 2, track: { name: "Text" } };
		expect(serverDraftable([{ op: "compound", name: "Intro", start: 0, elements: [title] }])).toBe(true);
		expect(serverDraftable([{ op: "compound", name: "Intro", start: 0, elements: [title, { name: "a", asset: { path: "shots/a.mp4", type: "video" }, start: 0, track: { name: "B-roll" } }] }])).toBe(false);
		expect(serverDraftable([{ op: "compound", name: "Intro", start: 0, overlay: [{ name: "Icons", elements: [{ name: "i", icon: { name: "star" }, start: 0, duration: 1 }] }] }])).toBe(false);
		const look = { type: "lut", asset: { path: "luts/film.cube", type: "lut", name: "Film" } };
		expect(serverDraftable([{ op: "set", match: { id: "bg" }, effects: [look] }])).toBe(false);
		expect(serverDraftable([{ op: "add", track: { name: "Voice" }, element: { name: "v", mediaId: "media-bg", start: 0, duration: 2, effects: [look] } }])).toBe(false);
		expect(serverDraftable([{ op: "set", match: { id: "bg" }, effects: [{ type: "lut", params: { mediaId: "media-lut" } }] }])).toBe(true);
		const name = { op: "template", template: "my-host", agent_id: "guest", start: 0 };
		expect([{ title: "Budi" }, { logo: "media-logo" }, { logo: { path: "logo.png" } }].map((fields) => serverDraftable([{ ...name, fields }]))).toEqual([true, true, false]);
		expect(serverDraftable([{ op: "set", match: { agentId: "guest" }, fields: { logo: { path: "logo.png" } } }])).toBe(false);
		expect(serverDraftable([])).toBe(false);
	});

	test("a text is put on a point, and a clip on a point of a text", async () => {
		const { results } = await submit([
			{ op: "add", track: { name: "Words", type: "text" }, element: { agent_id: "words", name: "Words", text: "Hello there", start: 0, duration: 4, place: { on: "bg", point: [0.25, 0.3], width: 0.4 } } },
			{ op: "add", track: { name: "Small", type: "video", index: 0 }, element: { agent_id: "small", name: "Small", mediaId: "media-bg", start: 0, duration: 4, place: { on: "words", point: [1, 0.5], width: 100 } } },
		]) as { results: object[] };
		expect(results).toMatchObject([
			{ ok: true, placed: { on: "bg", x: 0.25, y: 0.3, width: 768 } }, { ok: true, placed: { on: "words", x: 0.45, y: 0.3, width: 100 } },
		]);
	});

	test("two agents' drafts sent together both apply, one after the other, each once", async () => {
		resetDraftClaims();
		const send = async (rev: string, params: Record<string, number>) => {
			await queueDraft(workspace, { schema: "opencut-agent-draft-1", rev, projectId: ID, ops: [{ op: "set", match: { id: "bg" }, params }] });
			return applyPendingDraftOnServer(workspace, ID, rev, AbortSignal.timeout(10_000));
		};
		const [one, two] = await Promise.all([send("one", { opacity: 0.5 }), send("two", { "transform.positionX": 40 })]);
		expect([one, two]).toMatchObject([{ rev: "one", applied: true }, { rev: "two", applied: true }]);
		expect(bg(await stored()).params).toMatchObject({ opacity: 0.5, "transform.positionX": 40 });
		expect(await queuedDrafts(workspace)).toEqual([]);
		// Asked for again: the same result, and nothing is applied twice.
		const events = (await eventsAfter(ID, 0))!.length;
		expect(await applyPendingDraftOnServer(workspace, ID, "one", AbortSignal.timeout(10_000))).toEqual(one);
		expect((await eventsAfter(ID, 0))!).toHaveLength(events);
	});

	test("a draft a tab took is left to that tab, and one the server cannot apply is free for an editor again", async () => {
		resetDraftClaims();
		await queueDraft(workspace, { rev: "taken", projectId: ID, ops: [{ op: "set", match: { id: "bg" }, params: { opacity: 0.2 } }] });
		expect(claimDraftRev({ rev: "taken", tab: "tab-1" })).toBe(true);
		expect(await applyPendingDraftOnServer(workspace, ID, "taken", AbortSignal.timeout(10_000))).toBeNull();
		await queueDraft(workspace, { rev: "still", projectId: ID, ops: [{ op: "freeze", match: { id: "bg" }, at: 1, duration: 1 }] });
		expect(await applyPendingDraftOnServer(workspace, ID, "still", AbortSignal.timeout(10_000))).toBeNull();
		expect(claimDraftRev({ rev: "still", tab: "tab-1" })).toBe(true);
		expect((await queuedDrafts(workspace)).map(({ rev }) => rev).sort()).toEqual(["still", "taken"]);
	});

	test("applies on the stored timeline as the agent's ops, writes the result and a new snapshot, and moves the draft away", async () => {
		const result = await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }], { label: "Fade the background" });
		expect(result).toMatchObject({ ok: true, applied: true, saved: true, appliedOn: "server", label: "Fade the background", sceneId: "main", results: [{ op: "set", ok: true }] });
		expect(bg(await stored()).params.opacity).toBe(0.5);
		expect(await readJson("draft-result.json")).toMatchObject({ rev: result!.rev, applied: true });
		expect(await readFile(path.join(workspace, "draft.json"), "utf8").catch(() => null)).toBeNull();
		expect((await readdir(path.join(workspace, "drafts-applied"))).length).toBe(1);
		const events = (await eventsAfter(ID, 0))!;
		expect(events.at(-1)).toMatchObject({ seq: result!.seq, tab: `draft-${result!.rev}` });
		// The new snapshot: what status reads, with the event it is.
		const snapshot = await readJson("sync", `${ID}.json`);
		expect(snapshot).toMatchObject({ projectId: ID, editor: "server", seq: result!.seq, pendingSave: false, sceneId: "main" });
		expect(await readJson("project.json")).toEqual(snapshot);
	});

	test("a text the draft puts outside the frame comes back with a line that names the fix; a good draft with none (#1981)", async () => {
		const good = await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }]);
		expect(good).not.toHaveProperty("checks");
		const result = await submit([{ op: "set", match: { id: "title" }, params: { "transform.positionY": 5000 } }]);
		expect(result).toMatchObject({ ok: true, applied: true });
		expect(result!.checks).toEqual([`Text "title" {id: "title"} at 2 s goes outside the frame: set params.transform.positionX/Y nearer 0.`]);
	});

	test("check answers the same lines for a part of the saved timeline, any part, and says what it cannot take", async () => {
		await submit([{ op: "set", match: { id: "title" }, params: { "transform.positionY": 5000 } }]);
		const signal = AbortSignal.timeout(10_000);
		const line = `Text "title" {id: "title"} at 2 s goes outside the frame: set params.transform.positionX/Y nearer 0.`;
		expect(await checkProject(ID, {}, signal)).toEqual({ sceneId: "main", from: 0, to: 10, checks: [line] });
		expect(await checkProject(ID, { from: 6, to: 8 }, signal)).toEqual({ sceneId: "main", from: 6, to: 8, checks: [] });
		await expect(checkProject(ID, { from: 6, to: 2 }, signal)).rejects.toThrow("to must be after from");
		await expect(checkProject(ID, { sceneId: "nope" }, signal)).rejects.toThrow("list_mixes");
	});

	test("keeps the project as it was before a draft, and nothing for one that changes nothing", async () => {
		await submit([{ op: "set", match: { id: "nope" }, params: { opacity: 0.5 } }], { label: "Wrong clip" });
		expect(await listVersions(ID)).toEqual([]);
		const result = await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }], { label: "Fade the background" });
		const versions = await listVersions(ID);
		expect(versions).toMatchObject([{ id: result!.versionBefore, kind: "draft", label: "Fade the background", draft: { at: result!.appliedAt, changes: 1 } }]);
		const before = await openVersion(ID, versions[0].id);
		expect(bg(scenesFromStored(before!.scenes)).params.opacity).not.toBe(0.5);
		expect(bg(await stored()).params.opacity).toBe(0.5);
	});

	test("keeps what Reject needs of a draft that staged an edit for review", async () => {
		const fade = { op: "set", match: { id: "bg" }, params: { opacity: 0.5 } };
		await submit([fade, { op: "note", text: "Faded", start: 4 }]);
		expect((await listVersions(ID))[0]).not.toHaveProperty("staged");
		const result = await submit([{ op: "cut", start: 1, end: 2 }, { op: "note", text: "Cut here?", start: 1, review: true }]) as { versionBefore: string; results: { id?: string }[] };
		const noteId = result.results[1].id!;
		expect((await listVersions(ID))[0]).toMatchObject({ id: result.versionBefore, staged: [noteId] });
		expect(await openStagedDraft(ID, "another")).toBeNull();
		const { project, changes } = (await openStagedDraft(ID, noteId))!;
		const draft = reviewableDraft({ scenes: scenesFromStored(project.scenes), changes })!;
		expect(scenesToStored(draft.after)).toEqual(scenesToStored(await stored()));
		expect(draft).toMatchObject({ rootSceneId: "main", applied: 2, cuts: [{ start: t(1), end: t(2) }] });
	});

	test("going back to a version is left to an editor", () => {
		expect(serverDraftable([{ op: "restore-version", id: "1" }])).toBe(false);
	});

	test("a clip staged for review moves with its note under an earlier cut, but is not changed", async () => {
		const scenes = fixture();
		scenes[0].bookmarks = [{ id: "review-1", time: t(2), duration: t(1), note: "Needs review", author: "agent", review: "open", resolved: false, elementIds: ["title"] }];
		await storeProject(scenes);
		const cut = await submit([{ op: "cut", start: 0.5, end: 1 }]);
		expect(cut).toMatchObject({ ok: true, applied: true, results: [{ op: "cut", ok: true }] });
		expect(cut).not.toHaveProperty("refused");
		const after = await stored();
		const title = after[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements).find((element) => element.id === "title");
		expect(title?.startTime).toBe(t(1.5));
		expect(after[0].bookmarks[0]).toMatchObject({ id: "review-1", time: t(1.5), review: "open" });
		const changed = await submit([{ op: "set", match: { id: "title" }, params: { opacity: 0.5 } }]);
		expect(changed).toMatchObject({ ok: false, applied: false, results: [{ ok: false, error: expect.stringContaining("staged for the person's review") }] });
	});

	test("a clip of project media comes from its stored details; media not in the project applies nothing", async () => {
		const added = await submit([{ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "vo-1", name: "vo", mediaId: "media-voice", start: 1, duration: 2 } }]);
		expect(added).toMatchObject({ applied: true });
		const voice = (await stored())[0].tracks.audio.flatMap((track) => track.elements).find((element) => element.agentId === "vo-1");
		expect(voice).toMatchObject({ type: "audio", mediaId: "media-voice", startTime: t(1), duration: t(2) });
		const missing = await submit([{ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "vo-2", name: "vo", mediaId: "media-gone", start: 4, duration: 1 } }]);
		expect(missing).toMatchObject({ ok: false, applied: false, error: expect.stringContaining("Media not in project: media-gone") });
	});

	test("a LUT the project has goes on a clip by its id; other media as a LUT applies nothing (#1809)", async () => {
		await writeFile(path.join(dir(), "media", "_metadata", "media-lut.json"), JSON.stringify({ name: "Film", type: "lut", diskFile: "media-lut.cube" }));
		await writeFile(path.join(dir(), "media", "media-lut.cube"), "LUT_1D_SIZE 2");
		const look = (mediaId: string) => submit([{ op: "set", match: { id: "bg" }, effects: [{ type: "lut", params: { mediaId, strength: 60 } }] }]);
		expect(await look("media-lut")).toMatchObject({ ok: true, applied: true });
		expect((bg(await stored()) as VideoElement).effects).toMatchObject([{ type: "lut", params: { mediaId: "media-lut", strength: 60 } }]);
		expect(await look("media-voice")).toMatchObject({ ok: false, applied: false, error: expect.stringContaining("mediaId media-voice is audio media, not a LUT") });
		expect(await look("media-gone")).toMatchObject({ ok: false, applied: false });
		await rm(path.join(dir(), "media", "media-lut.cube"));
		expect(await look("media-lut")).toMatchObject({ ok: false, applied: false, error: "Media Film (media-lut) has no file in the project folder; nothing was applied" });
		expect((bg(await stored()) as VideoElement).effects).toMatchObject([{ params: { mediaId: "media-lut" } }]);
	});

	test("media whose file is gone from the project folder applies nothing (#157)", async () => {
		await rm(path.join(dir(), "media", "media-voice.m4a"));
		const before = await stored();
		const answer = await submit([
			{ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "vo-1", name: "vo", mediaId: "media-voice", start: 1, duration: 2 } },
			{ op: "add", track: { name: "Voice", type: "audio" }, element: { agent_id: "vo-2", name: "vo", mediaId: "media-voice", start: 4, duration: 1 } },
		]);
		expect(answer).toMatchObject({ ok: false, applied: false, error: "Media Voice 1 (media-voice) has no file in the project folder; nothing was applied" });
		expect(await stored()).toEqual(before);
	});

	test("based on the server's snapshot it keeps the person's later edits; another basedOn is refused and the snapshot made new", async () => {
		await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }]);
		const { syncedAt } = await readJson("sync", `${ID}.json`);
		// The person moves the background afterwards (from another place than this draft knows).
		const start = bg(await stored()).startTime;
		await postOps(ID, { tab: "person", ops: [{ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "startTime", from: start, to: t(3) }] });
		const stale = await submit([{ op: "set", match: { id: "bg" }, start: 1 }], { basedOn: syncedAt });
		expect(stale).toMatchObject({ ok: false, applied: false, stale: true });
		expect(bg(await stored()).startTime).toBe(t(3));
		// An unknown basedOn: refused, and the snapshot is written again so the agent can read it.
		const unknown = await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.2 } }], { basedOn: "2000-01-01T00:00:00.000Z" });
		expect(unknown).toMatchObject({ ok: false, applied: false, stale: true });
		const fresh = await readJson("sync", `${ID}.json`);
		expect(fresh.syncedAt).not.toBe(syncedAt);
		const again = await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.2 } }], { basedOn: fresh.syncedAt });
		expect(again).toMatchObject({ ok: true, applied: true });
		expect(bg(await stored()).params.opacity).toBe(0.2);
	});

	test("without live sync, or for a draft the hidden editor needs, the server leaves it waiting", async () => {
		process.env.BOPENCUT_LIVE_SYNC = "0";
		expect(await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }])).toBeNull();
		process.env.BOPENCUT_LIVE_SYNC = "1";
		expect(await submit([{ op: "freeze", match: { id: "bg" }, at: 1, duration: 1 }])).toBeNull();
		expect(await readFile(path.join(workspace, "draft.json"), "utf8")).toContain("freeze");
		expect(bg(await stored()).params.opacity).toBeUndefined();
	});
});

describe("Mixes on the server (#1240)", () => {
	test("a draft makes a 9:16 Mix, a draft with its sceneId edits only it, and list_mixes lists both", async () => {
		const { listMixes } = await import("./mixes-server");
		const made = await submit([{ op: "mix", name: "Short", width: 1080, height: 1920 }]);
		expect(made).toMatchObject({ ok: true, applied: true, sceneId: "main", results: [{ op: "mix", ok: true, name: "Short", canvas: { width: 1080, height: 1920 } }] });
		const shortId = (made!.results as { sceneId: string }[])[0].sceneId;
		const short = (await stored()).find((scene) => scene.id === shortId)!;
		expect(short).toMatchObject({ name: "Short", isMain: false, canvasSize: { width: 1080, height: 1920 } });
		const copy = short.tracks.main.elements[0];
		expect(copy.id).not.toBe("bg");

		const edited = await submit([{ op: "set", match: { id: copy.id }, params: { opacity: 0.4 } }], { sceneId: shortId });
		expect(edited).toMatchObject({ ok: true, applied: true, sceneId: shortId });
		const after = await stored();
		expect(after.find((scene) => scene.id === shortId)!.tracks.main.elements[0].params.opacity).toBe(0.4);
		expect(bg(after).params.opacity).toBeUndefined();

		const missing = await submit([{ op: "set", match: { id: "bg" }, params: { opacity: 0.1 } }], { sceneId: "gone" });
		expect(missing).toMatchObject({ ok: false, applied: false, error: "no scene gone in this project (list_mixes lists them); nothing was applied" });
		// The person sees it in plain words (home page agent tab).
		expect(localizeErrorDetail(String(missing?.error), createTranslator("en"))).toStartWith("The scene this draft is for is not in this project");
		expect(bg(await stored()).params.opacity).toBeUndefined();

		expect(await listMixes(ID, AbortSignal.timeout(10_000))).toEqual({
			projectId: ID,
			mixes: [
				{ sceneId: "main", name: "main", main: true, canvas: { width: 1920, height: 1080 }, aspect: "16:9", ownFrame: false, seconds: 10, open: true },
				{ sceneId: shortId, name: "Short", main: false, canvas: { width: 1080, height: 1920 }, aspect: "9:16", ownFrame: true, seconds: 10, open: false },
			],
		});
		expect(await listMixes("nope", AbortSignal.timeout(10_000))).toBeNull();
	});
});

describe("split layouts and compound clips on the server (#799)", () => {
	test("a 9:16 Mix gets the game and facecam split without the editor; the landscape cut is refused it", async () => {
		const made = await submit([{ op: "mix", name: "Short", width: 1080, height: 1920 }]);
		const shortId = (made!.results as { sceneId: string }[])[0].sceneId;
		const copy = (await stored()).find((scene) => scene.id === shortId)!.tracks.main.elements[0];
		const facecam = { x: 0.73, y: 0.62, width: 0.25, height: 0.34 };
		const split = await submit([{ op: "split-layout", match: { id: copy.id }, facecam }], { sceneId: shortId });
		expect(split).toMatchObject({ ok: true, applied: true, appliedOn: "server", sceneId: shortId, results: [{ op: "split-layout", ok: true, facecam: { trackId: expect.any(String) } }] });
		const after = await stored();
		const short = after.find((scene) => scene.id === shortId)!;
		const cam = short.tracks.overlay[0].elements[0] as VideoElement;
		expect(short.tracks.overlay[0].name).toBe("Facecam");
		expect(cam).toMatchObject({ type: "video", mediaId: "media-bg", reframe: { facecam } });
		expect(cam.masks?.[0].params.canvasLocked).toBe(true);
		expect((short.tracks.main.elements[0] as VideoElement).masks?.[0].params.canvasLocked).toBe(true);
		// The snapshot the next draft (a face follow in the editor) is based on has both clips.
		const snapshot = await readJson("sync", `${ID}.json`);
		expect(snapshot.seq).toBe(split!.seq);
		expect((bg(after) as VideoElement).masks).toBeUndefined();

		const landscape = await submit([{ op: "split-layout", match: { id: "bg" }, facecam }]);
		expect(landscape).toMatchObject({ ok: false, applied: false, results: [{ ok: false, error: expect.stringContaining("needs a vertical canvas") }] });
	});

	test("a compound clip of text and project media is built on the stored timeline", async () => {
		const result = await submit([{
			op: "compound", agent_id: "intro", name: "Intro", start: 1, track: { name: "Intros" },
			elements: [
				{ agent_id: "intro-bg", name: "Stream", mediaId: "media-bg", start: 0, duration: 3, track: { name: "Picture" } },
				{ agent_id: "intro-title", name: "Title", text: "Hi", start: 0.5, duration: 2, track: { name: "Text" } },
			],
		}]);
		expect(result).toMatchObject({ ok: true, applied: true, appliedOn: "server", results: [{ op: "compound", ok: true, agentId: "intro" }] });
		const after = await stored();
		const intro = after[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements).find((element) => element.agentId === "intro") as CompoundElement;
		expect(intro).toMatchObject({ type: "compound", startTime: t(1), duration: t(3) });
		const content = after.find((scene) => scene.id === intro.sceneId)!;
		expect(content.kind).toBe("compound");
		const inside = [content.tracks.main, ...content.tracks.overlay].flatMap((track): TimelineElement[] => track.elements);
		expect(inside.map((element) => [element.agentId, element.type])).toEqual(expect.arrayContaining([["intro-bg", "video"], ["intro-title", "text"]]));
		expect(inside.find((element) => element.agentId === "intro-bg")).toMatchObject({ mediaId: "media-bg", duration: t(3) });
	});

	test("a template is placed and changed on the stored timeline, and the new snapshot has its fields", async () => {
		expect(await submit([{ op: "template", template: "margin-name", agent_id: "guest", start: 1, duration: 4, fields: { title: "Budi Santoso" } }]))
			.toMatchObject({ ok: true, applied: true, appliedOn: "server", results: [{ op: "template", ok: true, agentId: "guest" }] });
		expect(await submit([{ op: "set", match: { agentId: "guest" }, duration: 8, fields: { subtitle: "Chef" } }])).toMatchObject({ ok: true, appliedOn: "server" });
		const after = await stored();
		const guest = after[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements).find((element) => element.agentId === "guest") as CompoundElement;
		expect(guest).toMatchObject({ startTime: t(1), duration: t(8), sourceDuration: t(8), trimEnd: 0 });
		expect(after.find((scene) => scene.id === guest.sceneId)!.template).toMatchObject({ from: { id: "margin-name" }, name: "Margin name" });
		const { compounds } = await readJson("project.json");
		expect(compounds.find((entry: { sceneId: string }) => entry.sceneId === guest.sceneId)).toMatchObject({ duration: 8, template: { id: "margin-name", fields: { title: "Budi Santoso", subtitle: "Chef" } } });
	});

	test("one of the person's own templates is read from the draft's workspace", async () => {
		const frame = { width: 1920, height: 1080 };
		const { scene } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame, locale: "en" });
		const file = toTemplateFile({ content: scene, id: "my-host", name: "My host", group: "names", frame, timing: { in: 0.7, out: 0.4 }, fields: fieldChoices(scene).filter(({ on }) => on).map(({ id, name = id, set }) => ({ id, name, set })) });
		await mkdir(path.join(workspace, "templates"));
		await writeFile(path.join(workspace, "templates", "my-host.bopcut-template.json"), JSON.stringify(file));
		await writeFile(path.join(workspace, "templates", "broken.bopcut-template.json"), "{}");
		const op = { op: "template", template: "my-host", agent_id: "guest", start: 1, duration: 4, fields: { title: "Budi Santoso", subtitle: "Chef" } };
		expect(await submit([op])).toMatchObject({ ok: true, appliedOn: "server", results: [{ ok: true, agentId: "guest", track: "Templates" }] });
		const placed = (await stored()).find(({ template }) => template?.from?.id === "my-host")!;
		expect(placed.template).toMatchObject({ name: "My host", from: { hash: expect.stringMatching(/^[0-9a-f]{16}$/) } });
		expect(JSON.stringify(placed.tracks)).toContain("Budi Santoso");
		const refused = await submit([{ ...op, template: "broken" }, { ...op, template: "gone" }]) as { ok: boolean; results: { error: string }[] };
		expect([refused.ok, refused.results.map(({ error }) => error.split(/[:;]/)[0])]).toEqual([false, ["template broken cannot be used", 'no template "gone"']]);
	});

	test("a template that brings pictures is left to the editor; its picture field is then changed here", async () => {
		const frame = { width: 1920, height: 1080 };
		const span = { startTime: 0, duration: t(4), trimStart: 0, trimEnd: 0 };
		const file = checkTemplateFile({
			format: "bopcut-template", v: 1, project: CURRENT_PROJECT_VERSION, id: "opener", name: "Opener", group: "titles", frame, duration: 4, in: 0.5, out: 0.5, fonts: [],
			fields: [{ id: "logo", name: "Logo", set: [{ element: "logo", param: "mediaId" }] }],
			tracks: {
				overlay: [{ id: "a", name: "", type: "video", hidden: false, muted: false, elements: [{ ...span, id: "logo", type: "image", name: "logo", mediaId: "a", params: { "box.shape": 2 } }] }],
				main: { id: "main", name: "Main", type: "video", hidden: false, muted: false, elements: [] }, audio: [],
			},
			pictures: { a: { type: "image/png", data: toPictureData(new Uint8Array(createCanvas(8, 4).toBuffer("image/png"))) } },
		});
		await mkdir(path.join(workspace, "templates"));
		await writeFile(path.join(workspace, "templates", "opener.bopcut-template.json"), JSON.stringify(file));
		expect(await submit([{ op: "template", template: "opener", agent_id: "intro", start: 0 }])).toBeNull();
		expect(await readJson("draft.json")).toMatchObject({ ops: [{ template: "opener" }] });

		const { scene, element } = buildOwnTemplate({ file, hash: "h", media: { a: "media-logo" }, frame, agentId: "intro" });
		const scenes = fixture();
		scenes[0].tracks.overlay.unshift({ id: "t-intro", name: "Templates", type: "video", muted: false, hidden: false, elements: [{ ...element, agentId: "intro" }] } as never);
		await storeProject([...scenes, scene]);
		await writeFile(path.join(dir(), "media", "_metadata", "media-face.json"), JSON.stringify({ name: "Face", type: "image", width: 400, height: 400, diskFile: "media-face.png" }));
		await writeFile(path.join(dir(), "media", "media-face.png"), "face");
		const shown = async () => Object.values((await stored()).find(({ template }) => template)!.tracks.overlay[0].elements)[0] as { mediaId?: string };
		expect(await submit([{ op: "set", match: { agentId: "intro" }, fields: { logo: "media-face" } }])).toMatchObject({ ok: true, appliedOn: "server" });
		expect((await shown()).mediaId).toBe("media-face");
		const refused = await submit([{ op: "set", match: { agentId: "intro" }, fields: { logo: "media-bg" } }]) as { ok: boolean; results: { error: string }[] };
		expect([refused.ok, refused.results[0].error]).toMatchObject([false, expect.stringContaining("media-bg is video media")]);
		expect((await shown()).mediaId).toBe("media-face");
	});
});

const ffmpeg = Bun.which("ffmpeg");
describe.skipIf(!ffmpeg)("face follows on the server, frames read with ffmpeg (#799)", () => {
	const env = process.env.BOPENCUT_FFMPEG;
	afterAll(() => {
		if (env === undefined) delete process.env.BOPENCUT_FFMPEG;
		else process.env.BOPENCUT_FFMPEG = env;
	});

	test("a landscape talking head in a 9:16 Mix fills the frame and keeps the nose centred, without the editor", async () => {
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
		// The stored clip: a 320 × 180 picture whose "face" (a 40 × 40 patch) sways from side to side.
		makePatchVideo(ffmpeg!, path.join(dir(), "media", "media-bg.mp4"), 10, "100+60*sin(t)");
		await writeFile(path.join(dir(), "media", "_metadata", "media-bg.json"), JSON.stringify({
			name: "Talk", type: "video", duration: 10, width: 320, height: 180, diskFile: "media-bg.mp4", fileType: "video/mp4",
		}));
		const nose = (time: number) => ({ x: (100 + 60 * Math.sin(time) + 20) / 320, y: 0.5 });

		const made = await submit([{ op: "mix", name: "Short", width: 1080, height: 1920 }]);
		const shortId = (made!.results as { sceneId: string }[])[0].sceneId;
		const copy = (await stored()).find((scene) => scene.id === shortId)!.tracks.main.elements[0];
		const followed = await submit([{ op: "face-follow", match: { id: copy.id }, point: nose(0) }], { sceneId: shortId });
		expect(followed).toMatchObject({ ok: true, applied: true, appliedOn: "server", results: [{ op: "face-follow", ok: true, follow: { zoom: 1, lost: 0, fills: true } }] });

		const short = (await stored()).find((scene) => scene.id === shortId)!;
		const clip = short.tracks.main.elements[0] as VideoElement;
		expect(Number(clip.params["transform.scaleX"])).toBeCloseTo(1920 / 607.5, 6);
		for (const seconds of [0.5, 2, 4.7, 8]) {
			const [entry] = getVisibleElementsWithBounds({
				tracks: short.tracks, currentTime: t(seconds), canvasSize: { width: 1080, height: 1920 },
				mediaAssets: [{ id: "media-bg", type: "video", width: 320, height: 180 }] as never,
				onlyElements: [{ trackId: short.tracks.main.id, elementId: clip.id }],
			});
			const { cx, width } = entry.bounds;
			const left = cx - Math.abs(width) / 2;
			expect(left).toBeLessThanOrEqual(0.5);
			expect(left + Math.abs(width)).toBeGreaterThanOrEqual(1079.5);
			// Within one and a half pixels of the frames read (1/160 of the picture is 21 canvas pixels here): the
			// video moves the patch in whole pixels, and the tracker matches in whole pixels of the frames.
			expect(Math.abs(left + nose(seconds).x * Math.abs(width) - 540)).toBeLessThan(32);
		}
		expect((bg(await stored()) as VideoElement).animations).toBeUndefined();

		// A flat spot fails that op alone, and says why.
		const flat = await submit([{ op: "face-follow", match: { id: copy.id }, point: { x: 0.05, y: 0.1 } }], { sceneId: shortId });
		expect(flat).toMatchObject({ ok: false, applied: false, results: [{ ok: false, error: "face-follow: too little detail at point to follow; point at the nose or an eye" }] });
	});

	test("a label made in the draft stays above a thing in the stored video, without the editor (#1709)", async () => {
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
		makePatchVideo(ffmpeg!, path.join(dir(), "media", "media-bg.mp4"), 10, "100+60*sin(t)");
		await writeFile(path.join(dir(), "media", "_metadata", "media-bg.json"), JSON.stringify({
			name: "Street", type: "video", duration: 10, width: 320, height: 180, diskFile: "media-bg.mp4", fileType: "video/mp4",
		}));
		const thing = (time: number) => ({ x: (100 + 60 * Math.sin(time) + 20) / 320, y: 0.5 });
		const made = await submit([
			{ op: "add", track: { name: "Labels", type: "text" }, element: { agent_id: "label", name: "Label", text: "This one", start: 1, duration: 3 } },
			{ op: "follow-point", match: { agentId: "label" }, video: { id: "bg" }, point: thing(2), at: 2, offset: { x: 0, y: -200 } },
		]);
		expect(made).toMatchObject({ ok: true, appliedOn: "server", results: [{ ok: true }, { ok: true, follow: { range: [1, 4], lost: [], lostShare: 0 } }] });
		const { tracks } = (await stored())[0];
		const label = tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find(({ agentId }) => agentId === "label")!;
		for (const seconds of [1, 2, 3.5]) {
			const { x, y } = poseAt(label, tracks, t(seconds), false);
			// The video moves it in steps of 2 pixels, 12 on the canvas.
			expect(Math.abs(x - (thing(seconds).x - 0.5) * 1920)).toBeLessThan(16);
			expect(Math.abs(y + 200)).toBeLessThan(4);
		}
	});
});

describe.skipIf(!ffmpeg)("shot splits on the server, frames read with ffmpeg (#1711)", () => {
	const env = process.env.BOPENCUT_FFMPEG;
	afterAll(() => {
		if (env === undefined) delete process.env.BOPENCUT_FFMPEG;
		else process.env.BOPENCUT_FFMPEG = env;
	});

	test("the stored clip is split where its picture changes shot, without the editor", async () => {
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
		// The stored clip: 4 s of test pattern, then 6 s of colour bars, at 30 fps.
		const made = spawnSync(ffmpeg!, [
			"-hide_banner", "-loglevel", "error", "-y",
			"-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=4", "-f", "lavfi", "-i", "smptebars=s=160x90:r=30:d=6",
			"-filter_complex", "[0:v]format=yuv420p,setsar=1[a];[1:v]format=yuv420p,setsar=1[b];[a][b]concat=n=2:v=1:a=0",
			"-c:v", "libx264", "-g", "15", path.join(dir(), "media", "media-bg.mp4"),
		], { windowsHide: true });
		expect(made.status).toBe(0);
		await writeFile(path.join(dir(), "media", "_metadata", "media-bg.json"), JSON.stringify({
			name: "Stream", type: "video", duration: 10, width: 160, height: 90, diskFile: "media-bg.mp4", fileType: "video/mp4",
		}));
		const split = await submit([{ op: "split-shots", match: { id: "bg" } }]);
		expect(split).toMatchObject({ ok: true, applied: true, appliedOn: "server", results: [{ op: "split-shots", ok: true, found: 1, cuts: [4] }] });
		const parts = (await stored())[0].tracks.main.elements;
		expect(parts.map(({ startTime, duration, trimStart }) => [startTime / t(1), duration / t(1), trimStart / t(1)])).toEqual([[0, 4, 0], [4, 6, 4]]);
	});
});
