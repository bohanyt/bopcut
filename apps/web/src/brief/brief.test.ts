import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BriefSource, MAX_SOURCES, MAX_SOURCE_VALUE, afterSave, cleanSource, mergeGoal, mergePersonSave, newSourceId } from "./brief";
import { addAgentSources, BriefFullError, BriefSourcesError, briefFile, readBrief, savePersonBrief } from "./brief-store-server";
import { handleBriefGet, handleBriefPost, MAX_BRIEF_BYTES } from "./brief-route";

const source = (id: string, addedAt: string, by: "person" | "agent" = "person"): BriefSource => ({ id, kind: "note", value: `note ${id}`, by, addedAt });

describe("a person's save and the agent's additions", () => {
	const stored = { goal: "old goal", sources: [source("a", "T1"), source("b", "T2", "agent"), source("c", "T4", "agent")], updatedAt: "T4" };

	test("the goal and list are the person's; what the agent added after the tab's copy stays", () => {
		// The tab read the Brief at T3: it saw a and b, removed b, and added d. The agent added c at T4.
		const merged = mergePersonSave(stored, { goal: "new goal", sources: [source("a", "T1"), source("d", "T5")], base: "T3" }, "T5");
		expect(merged).toEqual({ goal: "new goal", sources: [source("a", "T1"), source("d", "T5"), source("c", "T4", "agent")], updatedAt: "T5" });
	});

	test("the goal: a change made elsewhere since the tab's copy is not overwritten", () => {
		// Only the person changed it, or the tab is older and sends no base goal: theirs.
		expect(mergeGoal("old goal", "mine", "old goal")).toEqual({ goal: "mine", conflict: false });
		expect(mergeGoal("other", "mine", undefined)).toEqual({ goal: "mine", conflict: false });
		// Only the other side changed it (the person edited sources): the stored goal stays.
		expect(mergeGoal("other", "old goal", "old goal")).toEqual({ goal: "other", conflict: false });
		// Both changed it the same way: nothing to pick.
		expect(mergeGoal("same", "same", "old goal")).toEqual({ goal: "same", conflict: false });
		// Both changed it differently: the stored goal stays and the tab is told.
		expect(mergeGoal("Agent goal", "Human goal typing", "")).toEqual({ goal: "Agent goal", conflict: true });
		expect(mergePersonSave(stored, { goal: "mine", sources: [], base: "T4", baseGoal: "older goal" }, "T5").goal).toBe("old goal");
	});

	test("a tab that read no Brief keeps everything stored", () => {
		expect(mergePersonSave(stored, { goal: "", sources: [], base: null }, "T5").sources.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
	});

	test("after a save, the tab keeps what changed meanwhile and shows the agent's sources", () => {
		const sent = [source("a", ""), source("x", "")];
		// While the save was on its way, the person removed x and added y.
		const current = [source("a", ""), source("y", "")];
		const merged = [source("a", "T1"), source("x", "T5"), source("c", "T4", "agent")];
		expect(afterSave(current, sent, merged)).toEqual([source("a", "T1"), source("y", ""), source("c", "T4", "agent")]);
	});

	test("sources from outside are checked", () => {
		const fallback = { by: "person" as const, addedAt: "T9", id: () => "fresh" };
		expect(cleanSource({ kind: "bogus", value: "x" }, fallback)).toBeNull();
		expect(cleanSource({ kind: "link", value: "  " }, fallback)).toBeNull();
		expect(cleanSource(null, fallback)).toBeNull();
		expect(cleanSource({ kind: "link", value: "https://example.com", id: "../x", addedAt: "", note: " " }, fallback))
			.toEqual({ id: "fresh", kind: "link", value: "https://example.com", by: "person", addedAt: "T9" });
		expect(cleanSource({ kind: "document", value: "x".repeat(MAX_SOURCE_VALUE + 10), id: "ok-1" }, fallback)?.value).toHaveLength(MAX_SOURCE_VALUE);
		expect(newSourceId()).toMatch(/^[\w-]{1,64}$/);
	});
});

describe("the Brief on disk", () => {
	let workspace: string;
	beforeAll(async () => {
		workspace = await fs.mkdtemp(path.join(os.tmpdir(), "brief-store-"));
	});
	afterAll(async () => {
		await fs.rm(workspace, { recursive: true, force: true });
	});

	test("an empty Brief before anything is written", async () => {
		expect(await readBrief(workspace, "none")).toEqual({ goal: "", sources: [], updatedAt: null });
	});

	test("the person's save, then the agent's sources, then a save from a stale copy keeps them", async () => {
		const first = await savePersonBrief(workspace, "p1", { goal: "Part 3, one minute", sources: [{ id: "s1", kind: "link", value: "https://example.com/v", by: "agent" }], base: null });
		// A tab cannot mark its own source as the agent's.
		expect(first.sources).toMatchObject([{ id: "s1", by: "person", addedAt: first.updatedAt }]);
		const withAgent = await addAgentSources(workspace, "p1", [{ kind: "note", value: "Which part is the hook?", by: "person", id: "s1" }, { kind: "bogus", value: "x" }]);
		expect(withAgent.sources).toHaveLength(2);
		const agentSource = withAgent.sources[1];
		expect(agentSource).toMatchObject({ kind: "note", by: "agent" });
		expect(agentSource.id).not.toBe("s1");

		// The tab still has the copy from the first save.
		const stale = await savePersonBrief(workspace, "p1", { goal: "Part 3, ninety seconds", sources: first.sources, base: first.updatedAt });
		expect(stale.goal).toBe("Part 3, ninety seconds");
		expect(stale.sources.map((entry) => entry.id)).toEqual(["s1", agentSource.id]);
		expect(stale.sources[0].addedAt).toBe(first.updatedAt as string);

		// Once the tab has seen it, removing it removes it; the agent's badge stays on what is kept.
		const removed = await savePersonBrief(workspace, "p1", { goal: stale.goal, sources: [stale.sources[1]], base: stale.updatedAt });
		expect(removed.sources).toEqual([{ ...agentSource }]);
		expect(await readBrief(workspace, "p1")).toEqual(removed);
	});

	test("a goal saved elsewhere while the person typed stays stored, and the answer says so", async () => {
		await savePersonBrief(workspace, "g1", { goal: "", sources: [], base: null });
		await savePersonBrief(workspace, "g1", { goal: "Agent goal", sources: [], base: null });
		const typed = await savePersonBrief(workspace, "g1", { goal: "Human goal typing", sources: [], base: null, baseGoal: "" });
		expect(typed).toMatchObject({ goal: "Agent goal", goalConflict: true });
		// The flag is only in the answer, not in the file.
		expect(await readBrief(workspace, "g1")).toEqual({ goal: "Agent goal", sources: [], updatedAt: typed.updatedAt });
		// Keep mine: saved on top of the goal now seen.
		const kept = await savePersonBrief(workspace, "g1", { goal: "Human goal typing", sources: [], base: typed.updatedAt, baseGoal: "Agent goal" });
		expect(kept.goal).toBe("Human goal typing");
		expect(kept).not.toHaveProperty("goalConflict");
	});

	test("a save and an addition at the same moment both land", async () => {
		await Promise.all([
			savePersonBrief(workspace, "p2", { goal: "both", sources: [{ id: "mine", kind: "note", value: "mine" }], base: null }),
			addAgentSources(workspace, "p2", [{ kind: "link", value: "https://example.com/found" }]),
		]);
		expect((await readBrief(workspace, "p2")).sources.map((entry) => entry.value).sort()).toEqual(["https://example.com/found", "mine"]);
	});

	test("an addition past the cap is refused whole, and says so; one that fits lands", async () => {
		const notes = (count: number, from = 0) => Array.from({ length: count }, (_, index) => ({ kind: "note", value: `n${from + index}` }));
		for (let from = 0; from < MAX_SOURCES - 2; from += 50) await addAgentSources(workspace, "cap", notes(Math.min(50, MAX_SOURCES - 2 - from), from));
		expect((await readBrief(workspace, "cap")).sources).toHaveLength(MAX_SOURCES - 2);
		await expect(addAgentSources(workspace, "cap", notes(3, 900))).rejects.toBeInstanceOf(BriefFullError);
		expect((await readBrief(workspace, "cap")).sources).toHaveLength(MAX_SOURCES - 2);
		expect((await addAgentSources(workspace, "cap", notes(2, 900))).sources).toHaveLength(MAX_SOURCES);
	});

	test("a person's save racing an agent's addition keeps every source, also past the cap", async () => {
		const mine = Array.from({ length: 150 }, (_, index) => ({ id: `m${index}`, kind: "note", value: `m${index}` }));
		const saved = await savePersonBrief(workspace, "race", { goal: "", sources: mine, base: null });
		const notes = Array.from({ length: 50 }, (_, index) => ({ kind: "note", value: `a${index}` }));
		await addAgentSources(workspace, "race", notes);
		// The tab still has the copy from before the agent's addition, and adds one more.
		const after = await savePersonBrief(workspace, "race", { goal: "", sources: [...saved.sources, { id: "m150", kind: "note", value: "m150" }], base: saved.updatedAt });
		expect(after.sources).toHaveLength(201);
		expect((await readBrief(workspace, "race")).sources).toHaveLength(201);
		await expect(addAgentSources(workspace, "race", notes.slice(0, 1))).rejects.toBeInstanceOf(BriefFullError);
	});

	test("a save adding far more sources than the tab can is refused; removing still works on a full Brief", async () => {
		const many = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, kind: "note", value: `${prefix}${index}` }));
		await expect(savePersonBrief(workspace, "flood", { goal: "", sources: many(401, "f"), base: null })).rejects.toBeInstanceOf(BriefFullError);
		expect((await readBrief(workspace, "flood")).sources).toHaveLength(0);
		const full = await savePersonBrief(workspace, "flood", { goal: "", sources: many(400, "f"), base: null });
		expect(full.sources).toHaveLength(400);
		// Over the cap already: a save that only removes, or changes the goal, goes through.
		expect((await savePersonBrief(workspace, "flood", { goal: "new goal", sources: full.sources.slice(1), base: full.updatedAt })).sources).toHaveLength(399);
	});

	test("an addition with no usable source is refused and writes nothing", async () => {
		const before = await addAgentSources(workspace, "bad-only", [{ kind: "note", value: "keep" }]);
		await expect(addAgentSources(workspace, "bad-only", [{ kind: "image", value: "x" }, { kind: "note", value: "" }])).rejects.toBeInstanceOf(BriefSourcesError);
		expect((await readBrief(workspace, "bad-only")).updatedAt).toBe(before.updatedAt);
		expect((await addAgentSources(workspace, "bad-only", [{ kind: "note", value: "ok" }, { kind: "image", value: "x" }]))).toMatchObject({ added: 1, skipped: 1 });
	});

	test("a file that is not a Brief reads as empty, and bad sources in it are left out", async () => {
		await fs.mkdir(path.dirname(briefFile(workspace, "bad")), { recursive: true });
		await fs.writeFile(briefFile(workspace, "bad"), "not json");
		expect(await readBrief(workspace, "bad")).toEqual({ goal: "", sources: [], updatedAt: null });
		await fs.writeFile(briefFile(workspace, "mixed"), JSON.stringify({ goal: 3, sources: [{ kind: "note", value: "ok" }, "x"], updatedAt: "T1" }));
		expect(await readBrief(workspace, "mixed")).toEqual({ goal: "", sources: [{ id: "s0", kind: "note", value: "ok", by: "person", addedAt: "T1" }], updatedAt: "T1" });
	});

	test("the editor's GET and POST", async () => {
		const url = (projectId: string) => `http://127.0.0.1:3000/api/agent/brief?projectId=${projectId}`;
		const saved = await handleBriefPost(new Request(url("p3"), { method: "POST", body: JSON.stringify({ goal: "From the tab", sources: [], base: null }) }), workspace);
		expect(saved.status).toBe(200);
		expect(saved.headers.get("Cache-Control")).toBe("no-store");
		expect(await (await handleBriefGet(new Request(url("p3")), workspace)).json()).toMatchObject({ goal: "From the tab", sources: [] });
		expect((await handleBriefGet(new Request(url("../etc")), workspace)).status).toBe(400);
		expect((await handleBriefPost(new Request(url("p3"), { method: "POST", body: "[1]" }), workspace)).status).toBe(400);
		expect((await handleBriefPost(new Request(url("p3"), { method: "POST", body: "{" }), workspace)).status).toBe(400);
		expect((await handleBriefPost(new Request(url("p3"), { method: "POST", body: "x".repeat(MAX_BRIEF_BYTES + 1) }), workspace)).status).toBe(413);
	});

	test("the agent route sends the Brief to these handlers", async () => {
		const route = await Bun.file(new URL("../app/api/agent/[...slug]/route.ts", import.meta.url)).text();
		const post = route.slice(route.indexOf("export async function POST"));
		expect(route.slice(0, route.indexOf("export async function POST"))).toContain('if (slug[0] === "brief" && slug.length === 1) return handleBriefGet(req, WORKSPACE);');
		// Saving needs the editor's own origin, like every other write.
		expect(post.indexOf("foreignOrigin(req)")).toBeLessThan(post.indexOf("handleBriefPost(req, WORKSPACE)"));
	});
});
