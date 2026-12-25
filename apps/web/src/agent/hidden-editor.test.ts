import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunningBrowser } from "./hidden-browser";
import { draftResultFile, recordDraftResult } from "./draft-store";
import { closeHiddenEditor, handOverToTab, hiddenEditorProject, openHiddenEditor } from "./hidden-editor";
import { claimDraftRev, resetDraftClaims } from "./draft-claims";

let workspace: string;
let launched: { url: string; profile: string; stopped: boolean; exit: () => void }[];
const launch = (url: string, profile: string): RunningBrowser => {
	let exit!: () => void;
	const exited = new Promise<void>((resolve) => { exit = resolve; });
	const entry = { url, profile, stopped: false, exit };
	launched.push(entry);
	return { exited, stop: async () => { entry.stopped = true; exit(); } };
};
const open = (projectId: string, idleMs = 40) =>
	openHiddenEditor({ projectId, origin: "http://127.0.0.1:3000", workspace, launch, profileRoot: workspace, idleMs, maxMs: 5000 });
const write = (name: string, value: unknown) => fs.writeFile(path.join(workspace, name), JSON.stringify(value));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** It looks every idleMs; a busy machine takes longer than that. */
const closed = async () => { for (let i = 0; i < 100 && !launched[0].stopped; i++) await wait(20); };

beforeEach(async () => {
	workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hidden-editor-"));
	launched = [];
});
afterEach(async () => {
	await closeHiddenEditor();
	resetDraftClaims();
	await fs.rm(workspace, { recursive: true, force: true });
});

test("the project opens once in its own browser profile, and a second draft reuses it", async () => {
	await write("draft.json", { rev: "a", projectId: "p1" });
	expect(await open("p1")).toBe("opened");
	expect(await open("p1")).toBe("running");
	expect(launched).toHaveLength(1);
	expect(launched[0].url).toBe("http://127.0.0.1:3000/editor/p1?as=agent");
	expect(launched[0].profile).toBe(path.join(workspace, ".draft-browser"));
	expect(hiddenEditorProject()).toBe("p1");
});

test("it stays open while a draft waits or its result is not saved, then closes when idle", async () => {
	await write("draft.json", { rev: "a", projectId: "p1" });
	await open("p1");
	await wait(100);
	expect(launched[0].stopped).toBe(false);
	await fs.rm(path.join(workspace, "draft.json"));
	await write("draft-result.json", { rev: "a", projectId: "p1", applied: true, saved: false });
	await wait(100);
	expect(launched[0].stopped).toBe(false);
	await write("draft-result.json", { rev: "a", projectId: "p1", applied: true, saved: true });
	await closed();
	expect(launched[0].stopped).toBe(true);
	expect(hiddenEditorProject()).toBeUndefined();
});

test("another project waits while the open one still has a draft, and replaces it once that is done", async () => {
	await write("draft.json", { rev: "a", projectId: "p1" });
	await open("p1", 5000);
	expect(await open("p2", 5000)).toBe("busy");
	await write("draft.json", { rev: "b", projectId: "p2" });
	expect(await open("p2", 5000)).toBe("opened");
	expect(launched.map(({ url, stopped }) => [new URL(url).pathname.split("/").pop(), stopped])).toEqual([["p1", true], ["p2", false]]);
});

test("two projects that ask at the same moment get one hidden editor, and the second waits its turn", async () => {
	const drafts = path.join(workspace, "drafts");
	await fs.mkdir(drafts);
	for (const project of ["p1", "p2"]) await fs.writeFile(path.join(drafts, `${project}.rev-${project}.json`), JSON.stringify({ rev: `rev-${project}`, projectId: project }));
	expect(await Promise.all([open("p1", 5000), open("p2", 5000)])).toEqual(["opened", "busy"]);
	expect(launched).toHaveLength(1);
	expect(hiddenEditorProject()).toBe("p1");
	await fs.rm(path.join(drafts, "p1.rev-p1.json"));
	expect(await open("p2", 5000)).toBe("opened");
	expect(launched.map(({ stopped }) => stopped)).toEqual([true, false]);
});

test("a new hidden editor starts only once the one before it is gone, as both use one browser profile", async () => {
	let gone!: () => void;
	const slow = new Promise<void>((resolve) => { gone = resolve; });
	await openHiddenEditor({ projectId: "p1", origin: "http://127.0.0.1:3000", workspace, profileRoot: workspace, idleMs: 5000, maxMs: 5000,
		launch: (url, profile) => ({ ...launch(url, profile), stop: () => slow }) });
	const closing = closeHiddenEditor();
	const next = open("p2", 5000);
	await wait(50);
	expect(launched).toHaveLength(1);
	gone();
	await closing;
	expect(await next).toBe("opened");
	expect(launched).toHaveLength(2);
});

test("a browser that exits by itself is forgotten, so the next draft opens a new one", async () => {
	await write("draft.json", { rev: "a", projectId: "p1" });
	await open("p1", 5000);
	launched[0].exit();
	await wait(10);
	expect(hiddenEditorProject()).toBeUndefined();
	expect(await open("p1", 5000)).toBe("opened");
	expect(launched).toHaveLength(2);
});

test("it stays open while its project's result is not saved, also when another project's draft reported after it", async () => {
	await write("draft.json", { rev: "a", projectId: "p1" });
	await open("p1");
	await recordDraftResult(workspace, { rev: "b", projectId: "p2", startedAt: "2026-01-01T00:00:02.000Z", applied: true, saved: true });
	// p1's draft was queued first and reports late: draft-result.json keeps p2's.
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", startedAt: "2026-01-01T00:00:01.000Z", applied: true, saved: false });
	// Put away only once its result is there, as the server does: in between nothing would keep the editor open.
	await fs.rm(path.join(workspace, "draft.json"));
	await wait(100);
	expect(launched[0].stopped).toBe(false);
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", startedAt: "2026-01-01T00:00:01.000Z", applied: true, saved: true });
	await closed();
	expect(launched[0].stopped).toBe(true);
});

test("a tab that opened the project gets it at once when the hidden editor only waits for more", async () => {
	await open("p1", 5000);
	// Another project's tab closes nothing.
	expect(await handOverToTab({ projectId: "p2", workspace, waitMs: 5000 })).toBe(true);
	expect(hiddenEditorProject()).toBe("p1");
	// A draft it did not take is the tab's.
	await write("draft.json", { rev: "a", projectId: "p1" });
	expect(await handOverToTab({ projectId: "p1", workspace, waitMs: 5000 })).toBe(true);
	expect(launched[0].stopped).toBe(true);
	expect(hiddenEditorProject()).toBeUndefined();
});

test("a tab that opened the project waits for the draft the hidden editor took, until it is saved", async () => {
	await open("p1", 5000);
	claimDraftRev({ rev: "a", tab: "hidden", hiddenFor: "p1" });
	expect(await handOverToTab({ projectId: "p1", workspace, waitMs: 20 })).toBe(false);
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", applied: true, saved: false, saveError: "save did not finish; it is retried in the background" });
	expect(await handOverToTab({ projectId: "p1", workspace, waitMs: 20 })).toBe(false);
	expect(launched[0].stopped).toBe(false);
	const waiting = handOverToTab({ projectId: "p1", workspace, waitMs: 5000 });
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", applied: true, saved: true });
	expect(await waiting).toBe(true);
	expect(launched[0].stopped).toBe(true);
});

test.each([
	["failed", { applied: false }],
	["can never be saved, as the saved project changed meanwhile", { applied: true, saved: false, saveError: "Another tab changed the saved project" }],
])("a draft that %s holds no tab up", async (_case, result) => {
	await open("p1", 5000);
	claimDraftRev({ rev: "a", tab: "hidden", hiddenFor: "p1" });
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", ...result });
	expect(await handOverToTab({ projectId: "p1", workspace, waitMs: 200 })).toBe(true);
	expect(launched[0].stopped).toBe(true);
});

const queued = async (projectId: string, rev: string) => {
	await fs.mkdir(path.join(workspace, "drafts"), { recursive: true });
	await fs.writeFile(path.join(workspace, "drafts", `${projectId}.${rev}.json`), JSON.stringify({ rev, projectId }));
	claimDraftRev({ rev, tab: "hidden", hiddenFor: projectId });
};
const resultOf = async (rev: string) => JSON.parse(await fs.readFile(path.join(workspace, draftResultFile(rev)), "utf8").catch(() => "null"));

test("a hidden editor that ends with a draft in hand leaves an answer for it, and holds up no other project (L076)", async () => {
	await queued("p1", "a");
	await open("p1", 5000);
	expect(await open("p2", 5000)).toBe("busy");
	launched[0].exit();
	for (let i = 0; i < 100 && !(await resultOf("a")); i++) await wait(20);
	expect(await resultOf("a")).toMatchObject({ applied: false, lost: true });
	expect(await open("p2", 5000)).toBe("opened");
});

test("at its time limit it finishes the draft in hand first, but not without end", async () => {
	const start = (projectId: string, maxMs: number) => openHiddenEditor({ projectId, origin: "http://127.0.0.1:3000", workspace, launch, profileRoot: workspace, idleMs: 5000, maxMs });
	await queued("p1", "a");
	await start("p1", 200);
	await wait(300);
	expect(launched[0].stopped).toBe(false);
	await recordDraftResult(workspace, { rev: "a", projectId: "p1", applied: true, saved: true });
	await closed();
	expect(launched[0].stopped).toBe(true);
	expect(await resultOf("a")).toMatchObject({ applied: true });
	// This one never answers.
	await queued("p2", "b");
	await start("p2", 50);
	for (let i = 0; i < 100 && !(await resultOf("b")); i++) await wait(20);
	expect(launched[1].stopped).toBe(true);
	expect(await resultOf("b")).toMatchObject({ lost: true });
});
