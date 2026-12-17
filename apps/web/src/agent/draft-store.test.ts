import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { consumeAppliedDraft, draftResultFile, noteAppliedDraft, projectResultFile, recordDraftResult } from "./draft-store";

test("an applied draft is noted with the version from before it, with what Reject needs, and anything else sent for that is passed over", async () => {
	const data = await fs.mkdtemp(path.join(os.tmpdir(), "drafts-")), previous = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = data;
	const versions = path.join(data, "projects", "p", "versions"), result = { applied: true, projectId: "p", versionBefore: "1796119200000-draft", appliedAt: "2026-12-01T10:00:05.000Z", results: [{ ok: true }, { ok: false }, { ok: true }] };
	const staged = { notes: ["n1"], changes: "{}" };
	try {
		await fs.mkdir(versions, { recursive: true });
		await fs.writeFile(path.join(versions, "index.json"), JSON.stringify({ versions: [{ id: result.versionBefore, at: new Date(0).toISOString(), kind: "draft" }] }));
		const noted = async () => JSON.parse(await fs.readFile(path.join(versions, "index.json"), "utf8")).versions[0];
		for (const other of [{ ...result, applied: false }, { ...result, projectId: "../p" }, { ...result, versionBefore: "../1796119200000-draft" }, { applied: true, projectId: "p" }]) await noteAppliedDraft(other, staged);
		expect(await noted()).not.toHaveProperty("draft");
		for (const value of [undefined, { notes: "n1", changes: "{}" }, { notes: [1], changes: "{}" }, { notes: ["n1"] }]) await noteAppliedDraft(result, value);
		expect(await fs.readdir(versions)).toEqual(["index.json"]);
		expect(await noted()).toMatchObject({ draft: { at: result.appliedAt, changes: 2 } });
		await noteAppliedDraft(result, staged);
		expect((await fs.readdir(versions)).sort()).toEqual([`${result.versionBefore}.changes.gz`, "index.json"]);
		// Too large to be stored with what each op did: it comes with how many there were.
		await noteAppliedDraft({ ...result, results: [], resultsTooLarge: 9000 }, undefined);
		expect(await noted()).toMatchObject({ draft: { changes: 9000 } });
	} finally {
		if (previous === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = previous;
		await fs.rm(data, { recursive: true, force: true });
	}
});

describe("drafts are applied once", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "drafts-"));
	});
	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	test("the applied draft moves out of draft.json", async () => {
		await fs.writeFile(path.join(dir, "draft.json"), JSON.stringify({ rev: "r1", ops: [] }));
		const moved = await consumeAppliedDraft(dir, "r1");
		expect(moved).not.toBeNull();
		expect(await fs.readdir(dir)).toEqual(["drafts-applied"]);
		expect(JSON.parse(await fs.readFile(moved as string, "utf8")).rev).toBe("r1");
	});

	test("a newer draft written meanwhile stays", async () => {
		await fs.writeFile(path.join(dir, "draft.json"), JSON.stringify({ rev: "r2", ops: [] }));
		expect(await consumeAppliedDraft(dir, "r1")).toBeNull();
		expect(JSON.parse(await fs.readFile(path.join(dir, "draft.json"), "utf8")).rev).toBe("r2");
	});

	test("missing draft, bad JSON or no rev do nothing", async () => {
		expect(await consumeAppliedDraft(dir, "r1")).toBeNull();
		await fs.writeFile(path.join(dir, "draft.json"), "{not json");
		expect(await consumeAppliedDraft(dir, "r1")).toBeNull();
		expect(await consumeAppliedDraft(dir, undefined)).toBeNull();
		expect(await fs.readFile(path.join(dir, "draft.json"), "utf8")).toBe("{not json");
	});

	test("a newer draft written between the check and the move is not moved", async () => {
		const draft = path.join(dir, "draft.json");
		await fs.writeFile(draft, JSON.stringify({ rev: "r1" }));
		const moved = await consumeAppliedDraft(dir, "r1", { beforeClaim: () => fs.writeFile(draft, JSON.stringify({ rev: "r2" })) });
		expect(moved).toBeNull();
		expect(JSON.parse(await fs.readFile(draft, "utf8")).rev).toBe("r2");
		expect((await fs.readdir(path.join(dir, "drafts-applied"))).filter((f) => f.startsWith(".claim"))).toEqual([]);
	});

	test("an even newer draft written while the claimed one was away wins; the claimed one is kept aside", async () => {
		const draft = path.join(dir, "draft.json");
		await fs.writeFile(draft, JSON.stringify({ rev: "r1" }));
		const moved = await consumeAppliedDraft(dir, "r1", {
			beforeClaim: () => fs.writeFile(draft, JSON.stringify({ rev: "r2" })),
			afterClaim: () => fs.writeFile(draft, JSON.stringify({ rev: "r3" })),
		});
		expect(moved).toBeNull();
		expect(JSON.parse(await fs.readFile(draft, "utf8")).rev).toBe("r3");
		const aside = await fs.readdir(path.join(dir, "drafts-applied"));
		expect(aside).toHaveLength(1);
		expect(aside[0]).toMatch(/^superseded-/);
		expect(JSON.parse(await fs.readFile(path.join(dir, "drafts-applied", aside[0]), "utf8")).rev).toBe("r2");
	});

	test("odd revs make a safe file name", async () => {
		await fs.writeFile(path.join(dir, "draft.json"), JSON.stringify({ rev: "../../x y" }));
		const moved = await consumeAppliedDraft(dir, "../../x y");
		expect(path.dirname(moved as string)).toBe(path.join(dir, "drafts-applied"));
		expect(path.basename(moved as string)).toMatch(/^______x_y-\d+\.json$/);
	});
});

describe("draft results", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "results-"));
	});
	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});
	const read = async (name: string) => JSON.parse(await fs.readFile(path.join(dir, name), "utf8"));

	test("a result is the latest one and is kept under its rev", async () => {
		await recordDraftResult(dir, { rev: "r1", startedAt: "2026-01-01T00:00:01.000Z", applied: true });
		expect((await read("draft-result.json")).rev).toBe("r1");
		expect((await read(draftResultFile("r1"))).rev).toBe("r1");
	});

	test("a late result of a draft queued earlier does not replace the later draft's, and stays readable by rev", async () => {
		await recordDraftResult(dir, { rev: "later", startedAt: "2026-01-01T00:00:02.000Z", appliedAt: "2026-01-01T00:00:03.000Z", applied: true });
		// Queued first, in a project that was closed: it reports once its own upload or rollback is done.
		await recordDraftResult(dir, { rev: "earlier", startedAt: "2026-01-01T00:00:01.000Z", appliedAt: "2026-01-01T00:00:09.000Z", applied: false });
		expect((await read("draft-result.json")).rev).toBe("later");
		expect((await read(draftResultFile("earlier"))).applied).toBe(false);
	});

	test("results without a queue time (older editors, the server) are ordered by when they applied", async () => {
		await recordDraftResult(dir, { rev: "b", appliedAt: "2026-01-01T00:00:02.000Z" });
		await recordDraftResult(dir, { rev: "a", appliedAt: "2026-01-01T00:00:01.000Z" });
		expect((await read("draft-result.json")).rev).toBe("b");
		await recordDraftResult(dir, { rev: "c", appliedAt: "2026-01-01T00:00:03.000Z" });
		expect((await read("draft-result.json")).rev).toBe("c");
	});

	test("a result that read the latest one before a later draft's landed does not write over it", async () => {
		let resume!: () => void;
		const paused = new Promise<void>((resolve) => { resume = resolve; });
		let markRead!: () => void;
		const hasRead = new Promise<void>((resolve) => { markRead = resolve; });
		const older = recordDraftResult(dir, { rev: "older", startedAt: "2026-01-01T00:00:01.000Z" }, { afterRead: async () => { markRead(); await paused; } });
		await hasRead;
		const newer = recordDraftResult(dir, { rev: "newer", startedAt: "2026-01-01T00:00:02.000Z" });
		resume();
		await Promise.all([older, newer]);
		expect((await read("draft-result.json")).rev).toBe("newer");
	});

	test("a latest result that cannot be read for a moment is read again, not taken as missing", async () => {
		await recordDraftResult(dir, { rev: "newer", startedAt: "2026-01-01T00:00:02.000Z" });
		const original = fs.readFile;
		let failed = false;
		const busy = spyOn(fs, "readFile").mockImplementation(((...args: Parameters<typeof fs.readFile>) => {
			if (!failed && String(args[0]).endsWith("draft-result.json")) {
				failed = true;
				return Promise.reject(Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }));
			}
			return original(...args);
		}) as typeof fs.readFile);
		try {
			await recordDraftResult(dir, { rev: "older", startedAt: "2026-01-01T00:00:01.000Z" });
		} finally {
			busy.mockRestore();
		}
		expect(failed).toBe(true);
		expect((await read("draft-result.json")).rev).toBe("newer");
	});

	test("each project keeps its own latest result", async () => {
		await recordDraftResult(dir, { rev: "a", projectId: "p1", startedAt: "2026-01-01T00:00:01.000Z" });
		await recordDraftResult(dir, { rev: "b", projectId: "p2", startedAt: "2026-01-01T00:00:02.000Z" });
		await recordDraftResult(dir, { rev: "old", projectId: "p1", startedAt: "2026-01-01T00:00:00.000Z" });
		expect((await read("draft-result.json")).rev).toBe("b");
		expect((await read(projectResultFile("p1"))).rev).toBe("a");
		expect((await read(projectResultFile("p2"))).rev).toBe("b");
	});

	test("every rev gets its own file inside draft-results/, also revs that differ only in case or other characters", () => {
		const names = ["edit_1", "edit.1", "Edit_1", "../../x y", ""].map(draftResultFile);
		expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
		for (const name of names) expect(path.dirname(name)).toBe("draft-results");
		expect(path.basename(names[3])).toMatch(/^______x_y-[0-9a-f]{16}\.json$/);
	});
});
