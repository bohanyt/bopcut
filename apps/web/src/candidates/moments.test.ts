import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectBrief } from "@/agent/brief-server";
import { handleMcp, type McpOptions } from "@/agent/mcp";
import { addWakeTab, resetWake } from "@/agent/wake-server";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { candidatesCommand } from "./candidates-command";
import { handleCandidatesPost } from "./candidates-route";
import { candidatesFile, proposeCandidates, readCandidates } from "./candidates-server";
import { cleanRecordings, isSamePassage, MAX_MOMENTS, MAX_PROPOSED, type Moment, proposeInto, waitingMoments } from "./moments";
import { listMoments, proposeMoments } from "./moments-server";

let root: string, workspace: string, data: string | undefined;
const { signal } = new AbortController();
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "moments-"));
	workspace = path.join(root, "workspace");
	data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const project = path.join(workspace, "projects", "demo");
	const metadata = path.join(project, "media", "_metadata");
	await fs.mkdir(metadata, { recursive: true });
	const [scene] = fixture();
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "demo", name: "Demo", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
		scenes: [scene], currentSceneId: scene.id }));
	await fs.writeFile(path.join(metadata, "talk.json"), JSON.stringify({ name: "Talk.mp4", type: "video", duration: 600 }));
	await fs.writeFile(path.join(metadata, "still.json"), JSON.stringify({ name: "Still.png", type: "image" }));
	await fs.writeFile(path.join(workspace, "found.mp4"), "x");
});
afterEach(() => fs.rm(path.join(workspace, "candidates"), { recursive: true, force: true }));
afterAll(async () => {
	if (data === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = data;
	await fs.rm(root, { recursive: true, force: true });
});

const item = (start: number, end: number, title = `At ${start}`) => ({ start, end, title });
const propose = (items: unknown[], media = "Talk.mp4") => proposeMoments(workspace, "demo", { media, items }, signal);
const decide = (body: object) => handleCandidatesPost(new Request("http://127.0.0.1:3117/api/agent/candidates?projectId=demo", { method: "POST", body: JSON.stringify({ mediaId: "talk", ...body }) }), workspace);
const stored = async () => (await readCandidates(workspace, "demo")).recordings.find(({ mediaId }) => mediaId === "talk")?.moments ?? [];

test("the same passage is one that shares 80% of the longer one", () => {
	expect(isSamePassage(item(10, 40), item(12, 41))).toBe(true);
	expect(isSamePassage(item(10, 40), item(18, 48))).toBe(false);
	// A short part of a long passage is another moment.
	expect(isSamePassage(item(10, 40), item(20, 30))).toBe(false);
});

test("new moments replace those that wait; what the person rejected, kept or added stays and is not shown again", async () => {
	const { media, moments } = await propose([item(30, 60), item(100, 130), item(200, 230)]);
	expect(media).toBe("talk");
	expect(moments.map(({ state }) => state)).toEqual(["waiting", "waiting", "waiting"]);
	await decide({ momentId: moments[0].id, action: "reject" });
	await decide({ momentId: moments[1].id, action: "pick", start: 101, end: 128 });
	expect((await decide({ action: "keep", start: 300, end: 330, title: "  Mine\n " })).status).toBe(200);

	const again = await propose([item(31, 61, "Rejected, a second later"), item(100, 130, "Added"), item(301, 329, "Kept"), item(400, 430), item(402, 431, "Twice"), item(590, 900, "To the end")]);
	expect(again.moments.map(({ state }) => state)).toEqual(["rejected", "added", "kept", "waiting", "repeated", "waiting"]);
	expect((await stored()).map(({ start, end, title, by, state }) => [start, end, title, by, state])).toEqual([
		[30, 60, "At 30", "agent", "rejected"], [100, 130, "At 100", "agent", "added"], [300, 330, "Mine", "person", undefined],
		[400, 430, "At 400", "agent", undefined], [590, 600, "To the end", "agent", undefined],
	]);
	// The agent reads them back short, with the part that was really added.
	const list = await listMoments(workspace, "demo", "talk", signal);
	expect(list).toMatchObject({ media: "talk", name: "Talk.mp4" });
	expect(list.moments.map(({ state }) => state)).toEqual(["rejected", "added", "kept", "waiting", "waiting"]);
	expect(list.moments[1].used).toEqual({ start: 101, end: 128 });
	expect((await projectBrief({ workspace, projectId: "demo", env: {} }))?.keptMoments).toBe(1);
	// Not those of a recording that left the project.
	await decide({ mediaId: "gone", action: "keep", start: 1, end: 9, title: "x" });
	expect((await projectBrief({ workspace, projectId: "demo", env: {} }))?.keptMoments).toBe(1);
});

test("the person restores a rejected moment, and removes only what they kept", async () => {
	const { moments: [first] } = await propose([item(30, 60)]);
	await decide({ momentId: first.id, action: "reject" });
	expect(waitingMoments({ moments: await stored() })).toBe(0);
	await decide({ momentId: first.id, action: "restore" });
	expect(waitingMoments({ moments: await stored() })).toBe(1);
	expect((await decide({ momentId: first.id, action: "remove" })).status).toBe(400);
	const kept = (await (await decide({ action: "keep", start: 70, end: 90, title: "Mine" })).json()).recordings[0].moments[1];
	expect((await decide({ momentId: kept.id, action: "remove" })).status).toBe(200);
	expect(await stored()).toHaveLength(1);
	expect((await readCandidates(workspace, "demo")).decisions.map(({ goalId, action }) => [goalId, action])).toEqual([["moments-talk", "reject"], ["moments-talk", "restore"]]);
	// Not there, or not something that can be done.
	expect((await decide({ momentId: "gone", action: "reject" })).status).toBe(400);
	expect((await decide({ action: "keep", start: 5, end: 5, title: "x" })).status).toBe(400);
	expect((await decide({ mediaId: "../x", action: "keep", start: 1, end: 5, title: "x" })).status).toBe(400);
});

test("a passage kept again with other edges takes the place of the one before; what was added stays", async () => {
	const { moments: [first] } = await propose([item(30, 60), item(100, 130)]);
	await decide({ momentId: first.id, action: "reject" });
	await decide({ action: "keep", start: 31, end: 60, title: "Mine" });
	await decide({ action: "keep", start: 31, end: 62, title: "Mine, longer" });
	expect((await stored()).map(({ title, by, state }) => [title, by, state])).toEqual([["Mine, longer", "person", undefined], ["At 100", "agent", undefined]]);
	const [mine] = await stored();
	await decide({ momentId: mine.id, action: "pick", start: 31, end: 62 });
	await decide({ action: "keep", start: 31, end: 62, title: "Mine, longer" });
	expect((await stored())[0]).toMatchObject({ id: mine.id, state: "added" });
	expect(await stored()).toHaveLength(2);
});

test("a file that cannot be read fails the write instead of losing what is in it; a damaged one is kept beside it", async () => {
	const file = candidatesFile(workspace, "demo");
	// A folder in its place: not missing, and not readable.
	await fs.mkdir(file, { recursive: true });
	await expect(propose([item(30, 60)])).rejects.toThrow();
	expect((await fs.stat(file)).isDirectory()).toBe(true);
	await fs.rm(file, { recursive: true });
	await fs.writeFile(file, "{not json");
	await propose([item(30, 60)]);
	expect(await stored()).toHaveLength(1);
	expect(await fs.readFile(`${file}.damaged`, "utf8")).toBe("{not json");
});

test("what is refused says why", async () => {
	for (const [items, media, message] of [
		[[item(1, 5)], "Gone.mp4", "No project media matches"], [[item(1, 5)], "Still.png", "passages of a video or a sound"],
		[[], "talk", `1 to ${MAX_PROPOSED}`], [Array.from({ length: MAX_PROPOSED + 1 }, (_, i) => item(i, i + 1)), "talk", `1 to ${MAX_PROPOSED}`],
		[[item(1, 5), item(5, 5)], "talk", "items[1]: pass start and end"], [[item(700, 720)], "talk", "the recording ends at 600s"], [[{ start: 1, end: 5 }], "talk", "pass a title"],
	] as [unknown[], string, string][]) await expect(propose(items, media)).rejects.toThrow(message);
	expect(await stored()).toEqual([]);
});

test("over the cap the first rejected ones are forgotten, never what the person kept", () => {
	const many = Array.from({ length: MAX_MOMENTS }, (_, i): Moment => ({ id: `${i}`, ...item(i * 100, i * 100 + 30), ...(i < 3 ? { by: "person" } : { by: "agent", state: "rejected" }) }));
	const { moments } = proposeInto(many, [item(50_000, 50_030), item(60_000, 60_030)], ({ start }) => `new-${start}`);
	expect(moments).toHaveLength(MAX_MOMENTS);
	expect(moments.slice(0, 4).map(({ id }) => id)).toEqual(["0", "1", "2", "5"]);
	expect(moments.slice(-2).map(({ id }) => id)).toEqual(["new-50000", "new-60000"]);
});

test("a file from before has no moments, and malformed ones are left out", async () => {
	await fs.mkdir(path.dirname(candidatesFile(workspace, "demo")), { recursive: true });
	await fs.writeFile(candidatesFile(workspace, "demo"), JSON.stringify({ goals: [], decisions: [] }));
	expect((await readCandidates(workspace, "demo")).recordings).toEqual([]);
	const good = { id: "a", start: 1, end: 5, title: "A", by: "agent" };
	expect(cleanRecordings([{ mediaId: "talk", proposedAt: "x", moments: [good, { ...good, end: 1 }, { ...good, by: "other" }, { ...good, state: "maybe" }, null] }, { mediaId: "../x", moments: [good] }, null]))
		.toEqual([{ mediaId: "talk", proposedAt: "x", moments: [good] }] as never);
	// Footage proposed afterwards keeps the moments.
	await propose([item(30, 60)]);
	await proposeCandidates(workspace, workspace, "demo", { goalId: "A01", label: "Intro", target: { start: 0 }, items: [{ title: "Found", path: "found.mp4", end: 3 }] });
	expect(await stored()).toHaveLength(1);
});

test("an open tab hears of them at once", async () => {
	const heard: unknown[] = [];
	const leave = addWakeTab(workspace, { projectId: "demo", wake: () => {}, send: (event, data) => heard.push([event, data]) });
	await propose([item(30, 60)]);
	await proposeCandidates(workspace, workspace, "demo", { goalId: "A01", label: "Intro", target: { start: 0 }, items: [{ title: "Found", path: "found.mp4", end: 3 }] });
	leave();
	resetWake();
	expect(heard).toEqual([["candidates", { mediaId: "talk" }], ["candidates", {}]]);
});

test("over MCP and from the command line: moments with media, footage with a goal", async () => {
	const options: McpOptions = { editorOpen: async () => false, openHidden: null, waitMs: 0, filesRoot: workspace };
	const call = async (name: string, args: unknown) => (await (await handleMcp(new Request("http://127.0.0.1:3117/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), workspace, options)).json()).result;
	const proposed = await call("propose_candidates", { projectId: "demo", media: "Talk.mp4", items: [item(30, 60, "Scared")] });
	expect(proposed.structuredContent).toEqual({ media: "talk", moments: [{ id: expect.any(String), title: "Scared", state: "waiting" }] });
	expect((await call("propose_candidates", { projectId: "demo", media: "talk", goalId: "A01", items: [item(1, 5)] })).content[0].text).toContain("not both");
	expect((await call("propose_candidates", { projectId: "demo", items: [item(1, 5)] })).isError).toBe(true);
	expect((await call("list_candidates", { projectId: "demo", media: "talk" })).structuredContent).toMatchObject({ media: "talk", moments: [{ start: 30, end: 60, title: "Scared", state: "waiting" }] });
	expect((await call("list_candidates", { projectId: "demo", media: "gone" })).isError).toBe(true);

	const file = path.join(root, "moments.json");
	await fs.writeFile(file, JSON.stringify({ items: [item(100, 130)] }));
	expect(await candidatesCommand({ projectId: "demo", media: "talk", propose: file }, workspace, workspace)).toMatchObject({ goals: [], recordings: [{ media: "talk", moments: [{ state: "waiting" }] }] });
	expect(await candidatesCommand({ projectId: "demo", media: "talk" }, workspace, workspace)).toMatchObject({ moments: [{ start: 100 }] });
});
