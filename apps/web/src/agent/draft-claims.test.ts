import { beforeEach, expect, test } from "bun:test";
import { claimDraftRev, resetDraftClaims } from "./draft-claims";

beforeEach(() => resetDraftClaims());

test("one tab takes a draft: the tab that has it may ask again, another tab may not", () => {
	expect(claimDraftRev({ rev: "mcp-1", tab: "person" })).toBe(true);
	expect(claimDraftRev({ rev: "mcp-1", tab: "person" })).toBe(true);
	expect(claimDraftRev({ rev: "mcp-1", tab: "hidden" })).toBe(false);
	// Another draft is free again.
	expect(claimDraftRev({ rev: "mcp-2", tab: "hidden" })).toBe(true);
	expect(claimDraftRev({ rev: "mcp-2", tab: "person" })).toBe(false);
});

test("only the recent drafts are remembered", () => {
	for (let i = 0; i < 70; i++) claimDraftRev({ rev: `r${i}`, tab: "a" });
	// The oldest ones were forgotten, the latest are still held.
	expect(claimDraftRev({ rev: "r0", tab: "b" })).toBe(true);
	expect(claimDraftRev({ rev: "r69", tab: "b" })).toBe(false);
});
