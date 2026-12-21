import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { scenesToStored } from "@/sync/stored-scenes";
import type { TextElement, TScene } from "@/timeline";
import { fixture, getHost, t, text } from "@/timeline/__tests__/compound-fixtures";
import { parseExportRequest } from "./export";
import { exportExtras } from "./export-extras-server";

const ID = "p1";
let data: string;
let workspace: string;
const saved = process.env.BOPENCUT_DATA;
const signal = () => AbortSignal.timeout(10_000);

async function storeProject(scenes: TScene[]) {
	const dir = path.join(data, "projects", ID);
	await rm(dir, { recursive: true, force: true });
	await mkdir(path.join(dir, "media", "_metadata"), { recursive: true });
	await writeFile(path.join(dir, "project.json"), JSON.stringify({
		metadata: { id: ID, name: "Saved", duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
		scenes: scenesToStored(scenes), currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		version: CURRENT_PROJECT_VERSION,
	}));
}

/** The fixture's 10 s timeline with two captions, its title (no caption) and three chapter notes. */
function captioned(): TScene[] {
	const scenes = fixture();
	const host = getHost(scenes);
	const caption = (id: string, start: number, content: string): TextElement => ({ ...text(id, start, 1.5), params: { content }, caption: { words: [], approximate: true } });
	host.tracks.overlay.unshift({ id: "captions", name: "Captions", type: "text", hidden: false, elements: [caption("c1", 0.5, "Hello there"), caption("c2", 3, "Second")] });
	host.bookmarks = [{ time: t(0), note: "Chapter: Start" }, { time: t(3), note: "Chapter: Middle" }, { time: t(6), note: "Chapter: End" }];
	return scenes;
}

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "export-extras-"));
	process.env.BOPENCUT_DATA = data;
});
afterAll(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(data, { recursive: true, force: true });
});
beforeEach(async () => {
	workspace = await mkdtemp(path.join(data, "ws-"));
	await mkdir(path.join(workspace, "exports"));
});

test("an export asks for srt or vtt subtitles, and a GIF none", () => {
	expect(parseExportRequest({ rev: "e1", subtitles: "srt" })).toMatchObject({ subtitles: "srt" });
	expect(parseExportRequest({ rev: "e1", subtitles: "vtt", format: "webm" })).toMatchObject({ subtitles: "vtt" });
	expect(parseExportRequest({ rev: "e1" })).not.toHaveProperty("subtitles");
	expect(parseExportRequest({ rev: "e1", subtitles: "ass" })).toBe("subtitles must be srt or vtt");
	expect(parseExportRequest({ rev: "e1", subtitles: "srt", format: "gif" })).toContain("no subtitles");
});

test("the subtitle file goes beside the video with its name, and the chapter lines come along", async () => {
	await storeProject(captioned());
	const extras = await exportExtras({ workspace, file: "exports/final.mp4", projectId: ID, sceneId: "main", subtitles: "srt", signal: signal() });
	expect(extras).toEqual({ chapters: "0:00 Start\n0:03 Middle\n0:06 End", chapterWarnings: expect.any(Array), subtitles: "exports/final.srt" });
	// Chapters of 3 s each are too short for YouTube.
	expect(extras.chapterWarnings?.join(" ")).toContain("10 s");
	expect(await readFile(path.join(workspace, "exports", "final.srt"), "utf8")).toBe("1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,500\nSecond\n");
});

test("without captions, or for a Mix the project does not have, there is no file and the result says why", async () => {
	await storeProject(fixture());
	expect(await exportExtras({ workspace, file: "exports/a.mp4", projectId: ID, sceneId: "main", subtitles: "vtt", signal: signal() }))
		.toEqual({ subtitlesNote: "No subtitles: the timeline has no captions." });
	expect((await exportExtras({ workspace, file: "exports/a.mp4", projectId: ID, sceneId: "nope", subtitles: "vtt", signal: signal() })).subtitlesNote).toContain("list_mixes");
	// Not asked for, and no chapter notes: nothing at all.
	expect(await exportExtras({ workspace, file: "exports/a.mp4", projectId: ID, sceneId: "main", subtitles: undefined, signal: signal() })).toEqual({});
	expect(await readdir(path.join(workspace, "exports"))).toEqual([]);
});

test("an export of a part has that part's captions and chapters, from its own start (#1987)", async () => {
	await storeProject(captioned());
	const range = { from: 2, to: 5 };
	expect(await exportExtras({ workspace, file: "exports/part.mp4", projectId: ID, sceneId: "main", range, subtitles: "srt", signal: signal() }))
		.toMatchObject({ chapters: "0:00 Start\n0:01 Middle", subtitles: "exports/part.srt" });
	expect(await readFile(path.join(workspace, "exports", "part.srt"), "utf8")).toBe("1\n00:00:01,000 --> 00:00:02,500\nSecond\n");
	expect((await exportExtras({ workspace, file: "exports/late.mp4", projectId: ID, sceneId: "main", range: { from: 7, to: 9 }, subtitles: "srt", signal: signal() })).subtitlesNote)
		.toBe("No subtitles: this part of the timeline has no captions.");
});
