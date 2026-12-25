import { afterAll, beforeEach, expect, test } from "bun:test";
import { claimDraftRev, hiddenDraftDone, hiddenDraftsOf, resetDraftClaims, SERVER, takenByTab } from "./draft-claims";

beforeEach(resetDraftClaims);
afterAll(resetDraftClaims);

test("one tab takes a draft: the tab that has it may ask again, another tab may not", () => {
	expect(claimDraftRev({ rev: "mcp-1", tab: "person" })).toBe(true);
	expect(claimDraftRev({ rev: "mcp-1", tab: "person" })).toBe(true);
	expect(claimDraftRev({ rev: "mcp-1", tab: "hidden" })).toBe(false);
	// Another draft is free again.
	expect(claimDraftRev({ rev: "mcp-2", tab: "hidden" })).toBe(true);
	expect(claimDraftRev({ rev: "mcp-2", tab: "person" })).toBe(false);
});

test("the drafts the hidden editor took are known by project until they are done", () => {
	claimDraftRev({ rev: "a", tab: "hidden", hiddenFor: "p1" });
	claimDraftRev({ rev: "b", tab: "person" });
	claimDraftRev({ rev: "c", tab: "hidden", hiddenFor: "p2" });
	// Taken by a person's tab: not the hidden editor's.
	claimDraftRev({ rev: "b", tab: "hidden", hiddenFor: "p1" });
	expect([hiddenDraftsOf("p1"), hiddenDraftsOf("p2")]).toEqual([["a"], ["c"]]);
	hiddenDraftDone("a");
	expect(hiddenDraftsOf("p1")).toEqual([]);
	expect(claimDraftRev({ rev: "a", tab: "person" })).toBe(false);
});

test("only the recent drafts are remembered", () => {
	for (let i = 0; i < 70; i++) claimDraftRev({ rev: `r${i}`, tab: "a" });
	// The oldest ones were forgotten, the latest are still held.
	expect(claimDraftRev({ rev: "r0", tab: "b" })).toBe(true);
	expect(claimDraftRev({ rev: "r69", tab: "b" })).toBe(false);
});

test("how long a person's tab has had a draft is known, and of the hidden editor and the server it is not asked", () => {
	claimDraftRev({ rev: "a", tab: "person" });
	claimDraftRev({ rev: "b", tab: "hidden", hiddenFor: "p1" });
	claimDraftRev({ rev: "c", tab: SERVER });
	const later = Date.now() + 5000;
	expect(takenByTab("a", later)).toBeGreaterThanOrEqual(4900);
	expect(["b", "c", "nobody"].map((rev) => takenByTab(rev, later))).toEqual([undefined, undefined, undefined]);
});
