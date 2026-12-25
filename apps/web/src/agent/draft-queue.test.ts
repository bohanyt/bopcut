import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { claimDraftRev, resetDraftClaims } from "./draft-claims";
import { hasDraftForEditor, loseDraft, nextDraftResponse, projectOfDraft, putAwayDraft, queueDraft, queuedDrafts, supersedeDraft, waitingDraft, withdrawDraft } from "./draft-queue";
import { draftResultFile, recordDraftResult } from "./draft-store";
import { MORE_DRAFTS_HEADER } from "./inbox-types";

let workspace: string;
beforeEach(async () => { workspace = await fs.mkdtemp(path.join(os.tmpdir(), "draft-queue-")); });
afterEach(async () => {
	resetDraftClaims();
	await fs.rm(workspace, { recursive: true, force: true });
});

/** A waiting draft that came `at` seconds after the first. */
async function queue(projectId: string, rev: string, at: number, extra: Record<string, unknown> = {}) {
	await queueDraft(workspace, { projectId, rev, ops: [{ op: "cut", start: 0, end: 1 }], ...extra });
	await fs.utimes(path.join(workspace, "drafts", `${projectId}.${rev}.json`), 1_800_000_000 + at, 1_800_000_000 + at);
}
async function script(draft: unknown, at: number) {
	const file = path.join(workspace, "draft.json");
	await fs.writeFile(file, typeof draft === "string" ? draft : JSON.stringify(draft));
	await fs.utimes(file, 1_800_000_000 + at, 1_800_000_000 + at);
}
async function next(projectId?: string, { tab = "tab-1", skip = [] as string[] } = {}) {
	const query = new URLSearchParams(projectId ? { projectId, tab } : {});
	for (const rev of skip) query.append("skip", rev);
	const response = await nextDraftResponse(workspace, query);
	return { rev: (await response.json())?.rev ?? null, more: response.headers.has(MORE_DRAFTS_HEADER) };
}

test("each project's drafts come out in the order they came, one at a time", async () => {
	expect(await next("p1")).toEqual({ rev: null, more: false });
	await queue("p1", "b", 2);
	await queue("p1", "a", 3);
	await queue("p2", "c", 1);
	expect((await queuedDrafts(workspace)).map(({ rev }) => rev)).toEqual(["c", "b", "a"]);
	expect(await next("p1")).toEqual({ rev: "b", more: true });
	expect(await putAwayDraft(workspace, "b")).toBe(true);
	expect(await next("p1")).toEqual({ rev: "a", more: false });
	expect(await next("p2")).toEqual({ rev: "c", more: false });
	expect(await next("p3")).toEqual({ rev: null, more: false });
	expect(await fs.readdir(path.join(workspace, "drafts-applied"))).toEqual([expect.stringMatching(/^b-\d+\.json$/)]);
	// Put away once.
	expect(await putAwayDraft(workspace, "b")).toBe(false);
});

test("draft.json is one more of them: of its project, or of any project when it names none", async () => {
	await queue("p1", "a", 2);
	await script({ rev: "s", projectId: "p1", ops: [] }, 1);
	expect(await next("p1")).toEqual({ rev: "s", more: true });
	expect(await next("p2")).toEqual({ rev: null, more: false });
	await script({ rev: "s", ops: [] }, 3);
	expect(await next("p1")).toEqual({ rev: "a", more: true });
	expect(await next("p2")).toEqual({ rev: "s", more: false });
	expect(await next()).toEqual({ rev: "s", more: false });
	expect(await putAwayDraft(workspace, "s")).toBe(true);
	expect(await next()).toEqual({ rev: null, more: false });
	// Half written: it is read again later.
	await script("{", 4);
	expect(await next("p1")).toEqual({ rev: "a", more: false });
});

test("a draft another editor took, or this tab answered, does not hold up the ones behind it", async () => {
	await queue("p1", "a", 1);
	await queue("p1", "b", 2);
	expect(claimDraftRev({ rev: "a", tab: "closed-tab" })).toBe(true);
	expect(await next("p1")).toEqual({ rev: "b", more: false });
	expect(await next("p1", { tab: "closed-tab" })).toEqual({ rev: "a", more: true });
	expect(await next("p1", { skip: ["b"] })).toEqual({ rev: null, more: false });
	// The hidden editor is needed for the one nobody took, not for the one that was lost.
	expect(await hasDraftForEditor(workspace, "p1")).toBe(true);
	await putAwayDraft(workspace, "b");
	expect(await hasDraftForEditor(workspace, "p1")).toBe(false);
	await queue("p1", "c", 3);
	claimDraftRev({ rev: "c", tab: "hidden", hiddenFor: "p1" });
	expect(await hasDraftForEditor(workspace, "p1")).toBe(true);
});

test("a draft that has its result already is put away instead of applied again after a restart", async () => {
	await queue("p1", "a", 1);
	await queue("p1", "b", 2);
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", applied: true, saved: true });
	expect(await next("p1")).toEqual({ rev: "b", more: false });
	expect((await queuedDrafts(workspace)).map(({ rev }) => rev)).toEqual(["b"]);
});

test("a new draft replaces only the same agent's waiting draft of that project", async () => {
	await queue("p1", "a", 1, { client: "one" });
	await queue("p1", "b", 2, { client: "two" });
	await queue("p1", "c", 3);
	await queue("p2", "d", 4, { client: "one" });
	expect(await supersedeDraft(workspace, "p1", "one")).toEqual({ rev: "a", projectId: "p1" });
	expect(await supersedeDraft(workspace, "p1", "one")).toBeUndefined();
	// An agent that gives no session counts as one of its own.
	expect(await supersedeDraft(workspace, "p1", undefined)).toEqual({ rev: "c", projectId: "p1" });
	expect((await queuedDrafts(workspace)).map(({ rev }) => rev)).toEqual(["b", "d"]);
	expect((await fs.readdir(path.join(workspace, "drafts-applied"))).every((name) => name.startsWith("superseded-"))).toBe(true);
});

test("a waiting draft is found by its rev, and whose it is", async () => {
	await queue("p1", "a", 1);
	await script({ rev: "s", ops: [] }, 2);
	expect(await waitingDraft(workspace, "p1", "a")).toMatchObject({ rev: "a", projectId: "p1" });
	expect(await waitingDraft(workspace, "p2", "a")).toBeNull();
	// Never a file outside the queue, whatever the rev says.
	expect(await waitingDraft(workspace, "p1", "../../draft")).toBeNull();
	expect(await Promise.all(["a", "s", "gone"].map((rev) => projectOfDraft(workspace, rev)))).toEqual(["p1", null, undefined]);
});

test("a draft whose editor went away is answered and put away; one that was answered keeps its answer", async () => {
	await queue("p1", "a", 1);
	claimDraftRev({ rev: "a", tab: "closed-tab" });
	await loseDraft(workspace, "p1", "a");
	const answer = async (rev: string) => JSON.parse(await fs.readFile(path.join(workspace, draftResultFile(rev)), "utf8"));
	expect(await answer("a")).toMatchObject({ rev: "a", projectId: "p1", applied: false, lost: true, error: expect.stringContaining("send the draft again if it is not there") });
	expect(await queuedDrafts(workspace)).toEqual([]);
	await recordDraftResult(workspace, { rev: "b", projectId: "p1", applied: true, saved: true });
	await loseDraft(workspace, "p1", "b");
	expect(await answer("b")).toMatchObject({ applied: true, saved: true });
});

test("a draft can be taken back only while no editor has it", async () => {
	await queue("p1", "a", 1);
	await queue("p1", "b", 2);
	claimDraftRev({ rev: "b", tab: "tab" });
	expect([await withdrawDraft(workspace, "p1", "a"), await withdrawDraft(workspace, "p1", "b"), await withdrawDraft(workspace, "p1", "gone")]).toEqual([true, false, false]);
	expect((await queuedDrafts(workspace)).map(({ rev }) => rev)).toEqual(["b"]);
	expect(claimDraftRev({ rev: "a", tab: "tab" })).toBe(false);
});
