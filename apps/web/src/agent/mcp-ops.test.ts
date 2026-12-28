import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SerializedProject } from "@/services/storage/types";
import type { TScene, TimelineElement } from "@/timeline/types";
import { fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { resetSyncStates } from "@/sync/op-log-server";
import { scenesToStored } from "@/sync/stored-scenes";
import { heldFrom, heldShort, heldText } from "@/rendering/held";
import { applyTimelineOps, readChanges, readTimeline } from "./mcp-ops";

let data: string;
const saved = { data: process.env.BOPENCUT_DATA, sync: process.env.BOPENCUT_LIVE_SYNC };
const ID = "p1";

async function store(scenes: TScene[]) {
	const dir = path.join(data, "projects", ID);
	await rm(dir, { recursive: true, force: true });
	await mkdir(dir, { recursive: true });
	await writeFile(path.join(dir, "project.json"), JSON.stringify({
		metadata: { id: ID, name: "p", duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
		scenes: scenesToStored(scenes), currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } }, version: 30,
	} as unknown as SerializedProject));
}

/** The fixture with an agent-made title the person moved (its start is theirs). */
function withAgentTitle(): TScene[] {
	const scenes = fixture();
	const host = getHost(scenes);
	const title = host.tracks.overlay[0].elements[0] as TimelineElement;
	host.tracks.overlay[0].elements[0] = { ...title, agentId: "title-1", humanFields: ["start"] } as never;
	return scenes;
}

const setTitle = (field: string, from: unknown, to: unknown) => ({ op: "element.set", sceneId: "main", trackId: "t-text", elementId: "title", field, from, to });

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "mcp-ops-"));
	process.env.BOPENCUT_DATA = data;
});
afterAll(async () => {
	for (const [key, value] of [["BOPENCUT_DATA", saved.data], ["BOPENCUT_LIVE_SYNC", saved.sync]] as const) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	await rm(data, { recursive: true, force: true });
});
beforeEach(async () => {
	resetSyncStates();
	process.env.BOPENCUT_LIVE_SYNC = "1";
	await store(withAgentTitle());
});

describe("MCP tools on timeline ops", () => {
	test("read_timeline gives the seq and the elements asked for, with their track's group", async () => {
		const { value } = await readTimeline({ elementIds: ["title"] }, ID);
		expect(value).toMatchObject({ seq: 0, liveSync: true });
		const tracks = (value.scenes as { tracks: { id: string; group: string; elements: { id: string; startTime: number }[] }[] }[])[0].tracks;
		expect(tracks).toEqual([expect.objectContaining({ id: "t-text", group: "overlay", elements: [expect.objectContaining({ id: "title", startTime: t(2) })] })]);
	});

	test("a kept hand-held movement is read by its short name, and the name sent back is the movement", async () => {
		const curve = heldText({ ...heldFrom(20, Array.from({ length: 120 }, (_, i) => ({ turn: Math.sin((Math.PI * i) / 60), up: 0, roll: 0, near: 0 }))), from: { name: "walk.mp4", at: 0 } }), short = heldShort(curve);
		expect((await applyTimelineOps({ ops: [setTitle("params.held.curve", undefined, curve)] }, ID)).value).toMatchObject({ applied: 1 });
		const read = async () => JSON.stringify((await readTimeline({ elementIds: ["title"] }, ID)).value);
		expect(await read()).toContain(`"held.curve":"${short}"`);
		expect(await read()).not.toContain("h1:20:");
		const changes = JSON.stringify((await readChanges({ after: 0 }, ID)).value);
		expect(changes).toContain(short);
		expect(changes).not.toContain("h1:20:");
		// Taken off by the name it is read by, and given back by nothing but a name some clip has.
		expect((await applyTimelineOps({ ops: [setTitle("params.held.curve", short, short)] }, ID)).value).toMatchObject({ applied: 1, refused: [] });
		expect(await read()).toContain(short);
		expect((await applyTimelineOps({ ops: [setTitle("params.held.curve", short, "")] }, ID)).value).toMatchObject({ applied: 1, refused: [] });
		expect(await read()).not.toContain(short);
		expect(JSON.stringify(await applyTimelineOps({ ops: [setTitle("params.held.curve", "", short)] }, ID))).toContain("no clip here has the movement");
	});

	test("apply_ops changes the stored timeline; read_changes reports it", async () => {
		const answer = await applyTimelineOps({ ops: [setTitle("params.content", "title", "Hello")] }, ID);
		expect(answer).toEqual({ value: { seq: 1, applied: 1, refused: [] } });
		const { value } = await readTimeline({ elementIds: ["title"] }, ID);
		expect(JSON.stringify(value)).toContain('"content":"Hello"');
		const changes = await readChanges({ after: 0 }, ID);
		expect(changes.value.events).toEqual([expect.objectContaining({ seq: 1, tab: "agent" })]);
		expect((await readChanges({ after: 1 }, ID)).value.events).toEqual([]);
	});

	test("a field the person changed on an agent's clip stays theirs, unless forced", async () => {
		const refused = await applyTimelineOps({ ops: [setTitle("startTime", t(2), t(4)), setTitle("params.content", "title", "New")] }, ID);
		expect(refused.value).toMatchObject({ seq: 1, applied: 1, refused: [{ index: 0, reason: "the person changed start; force:true when they agreed", current: t(2) }] });
		const forced = await applyTimelineOps({ ops: [setTitle("startTime", t(2), t(4))], force: true }, ID);
		expect(forced.value).toMatchObject({ seq: 2, applied: 1, refused: [] });
		// A stale value is refused as for a tab.
		const stale = await applyTimelineOps({ ops: [setTitle("params.content", "title", "Again")] }, ID);
		expect(stale.value).toMatchObject({ refused: [{ reason: "element params.content changed", current: "New" }] });
	});

	test("a clip staged for the person's review is refused even when forced, until they answer it", async () => {
		const scenes = withAgentTitle();
		getHost(scenes).bookmarks = [{ id: "review-1", time: t(2), note: "Needs review", author: "agent", review: "open", resolved: false, elementIds: ["title"] }];
		await store(scenes);
		const refused = await applyTimelineOps({ ops: [setTitle("params.content", "title", "New")], force: true }, ID);
		expect(refused.value).toMatchObject({ applied: 0, refused: [{ index: 0, reason: "it is staged for the person's review (note review-1) until they Keep or Reject it" }] });
		getHost(scenes).bookmarks = [{ ...getHost(scenes).bookmarks[0], review: "kept", resolved: true }];
		await store(scenes);
		resetSyncStates();
		expect((await applyTimelineOps({ ops: [setTitle("params.content", "title", "New")] }, ID)).value).toMatchObject({ applied: 1, refused: [] });
	});

	test("without live sync, apply_ops points to submit_draft; bad input is explained", async () => {
		process.env.BOPENCUT_LIVE_SYNC = "0";
		expect(await applyTimelineOps({ ops: [setTitle("name", "title", "x")] }, ID)).toMatchObject({ isError: true, value: { error: expect.stringContaining("submit_draft") } });
		process.env.BOPENCUT_LIVE_SYNC = "1";
		expect(await applyTimelineOps({ ops: [] }, ID)).toMatchObject({ isError: true });
		expect(await readChanges({}, ID)).toMatchObject({ isError: true });
		expect(await readTimeline({}, "missing")).toMatchObject({ isError: true });
	});
});

describe("the same ops from the agent CLI", () => {
	test("read-timeline, apply-ops and read-changes answer as the MCP tools do", async () => {
		const { handleCli } = await import("./cli-api");
		const call = (action: string, query: Record<string, string>, body?: unknown) => handleCli(new Request(
			`http://127.0.0.1:3100/api/agent/cli/${action}?${new URLSearchParams({ projectId: ID, ...query })}`,
			body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), action, data);
		const read = await (await call("read-timeline", { elementIds: "title" })).json();
		expect(read).toMatchObject({ seq: 0, liveSync: true });
		expect(JSON.stringify(read.scenes)).toContain('"id":"title"');
		const applied = await (await call("apply-ops", {}, { ops: [setTitle("params.content", "title", "From the CLI")] })).json();
		expect(applied).toEqual({ seq: 1, applied: 1, refused: [] });
		const changes = await (await call("read-changes", { after: "0" })).json();
		expect(changes.events).toEqual([expect.objectContaining({ seq: 1, tab: "agent" })]);
		// Errors come back as errors; the wrong method is refused.
		expect((await call("read-changes", {})).status).toBe(400);
		expect((await call("apply-ops", {}, { ops: [] })).status).toBe(400);
		expect((await call("apply-ops", {})).status).toBe(405);
	});
});
