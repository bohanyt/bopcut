import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileUrl } from "@/export/editor-timeline";
import type { Runner } from "@/retrieval/server";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { scenesToStored } from "@/sync/stored-scenes";
import type { TextElement, TScene } from "@/timeline";
import { fixture, getHost, t, text } from "@/timeline/__tests__/compound-fixtures";
import { usedMediaIds } from "@/services/storage/server/project-move";
import { handleCli } from "./cli-api";
import { readEditorTimeline, saveEditorTimeline } from "./editor-timeline-server";

let data: string, workspace: string, used: string[];
const saved = process.env.BOPENCUT_DATA;
const media = () => path.join(data, "projects", "p1", "media");
const signal = () => AbortSignal.timeout(10_000);

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "editor-timeline-"));
	process.env.BOPENCUT_DATA = data;
	workspace = path.join(data, "ws");
	await mkdir(path.join(media(), "_metadata"), { recursive: true });
	const scenes: TScene[] = fixture();
	const caption: TextElement = { ...text("c1", 0.5, 1.5), params: { content: "Hello there" }, caption: { words: [], approximate: true } };
	getHost(scenes).tracks.overlay.unshift({ id: "captions", name: "Captions", type: "text", hidden: false, elements: [caption] });
	getHost(scenes).bookmarks = [{ time: t(3), note: "Chapter: Middle" }];
	used = [...usedMediaIds(scenes)];
	for (const id of [...used, "unused"]) {
		await writeFile(path.join(media(), `${id}.mp4`), "x");
		await writeFile(path.join(media(), "_metadata", `${id}.json`), JSON.stringify({ id, name: `${id} name`, type: "video", diskFile: `${id}.mp4`, duration: 60, fps: 29.97, width: 1280, height: 720 }));
	}
	await writeFile(path.join(data, "projects", "p1", "project.json"), JSON.stringify({
		metadata: { id: "p1", name: "My / film", duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
		scenes: scenesToStored(scenes), currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } }, version: CURRENT_PROJECT_VERSION,
	}));
});
afterAll(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(data, { recursive: true, force: true });
});

/** ffprobe's answer: a stereo track and a mono one. */
const probing = (asked: string[] = []): Runner => async (_command, args) => {
	asked.push(args.at(-1)!);
	return { stdout: JSON.stringify({ streams: [{ channels: 2 }, { channels: 1 }] }), stderr: "" };
};

test("the file points at the project's own media where they are, each read once, and only what the timeline uses", async () => {
	expect(used.length).toBeGreaterThan(0);
	const asked: string[] = [];
	const { fileName, xml, srt } = await readEditorTimeline({ projectId: "p1", target: "premiere", signal: signal(), runner: probing(asked), ffprobe: ["ffprobe"] });
	expect(fileName).toBe("My - film premiere");
	expect(asked.sort()).toEqual(used.map((id) => path.join(media(), `${id}.mp4`)).sort());
	expect(xml).toContain(`<pathurl>${fileUrl(path.join(media(), `${used[0]}.mp4`))}</pathurl>`);
	expect(xml).toContain("<channelcount>2</channelcount>");
	expect(xml).toContain("<channelcount>1</channelcount>");
	expect(xml).toContain("<timebase>30</timebase><ntsc>TRUE</ntsc>");
	expect(xml).not.toContain("unused");
	expect(srt).toBe("1\n00:00:00,500 --> 00:00:02,000\nHello there\n");
});

test("without ffprobe the sound is taken as stereo", async () => {
	const { xml } = await readEditorTimeline({ projectId: "p1", target: "resolve", signal: signal(), runner: async () => { throw new Error("ENOENT"); }, ffprobe: ["none"] });
	expect(xml).toContain("<channelcount>2</channelcount>");
	expect(xml).not.toContain("<channelcount>1</channelcount>");
});

test("an agent gets the files in exports/ and what stayed behind in words; again, the same files", async () => {
	const where = { workspace, projectId: "p1", target: "resolve" as const, signal: signal(), runner: probing(), ffprobe: ["ffprobe"] };
	const answer = await saveEditorTimeline(where);
	expect(answer).toMatchObject({ file: "exports/My - film resolve.xml", subtitles: "exports/My - film resolve.srt" });
	expect(answer.left.map(({ what }) => what)).toContain("captions: save them as a subtitle file (.srt) and import that");
	const xml = await readFile(path.join(workspace, "exports", "My - film resolve.xml"), "utf8");
	expect(xml).toStartWith("<?xml");
	await saveEditorTimeline(where);
	expect(await readFile(path.join(workspace, "exports", "My - film resolve.xml"), "utf8")).toBe(xml);
	await expect(saveEditorTimeline({ ...where, sceneId: "nope" })).rejects.toThrow("No Mix");
});

test("the command names what it needs", async () => {
	const ask = (body: unknown, id = "p1") => handleCli(new Request(`http://127.0.0.1/api/cli/editor-timeline?projectId=${id}`, { method: "POST", body: JSON.stringify(body) }), "editor-timeline", workspace);
	expect((await ask({ target: "vegas" })).status).toBe(400);
	expect((await ask({ target: "premiere" }, "gone")).status).toBe(400);
});
