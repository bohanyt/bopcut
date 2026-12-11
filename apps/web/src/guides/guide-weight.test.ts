import { expect, test } from "bun:test";
import { importChain } from "@/__tests__/import-chain";

/** Loaded on use, not with every editor: the TikTok guide's drawing (about 90 KB) and the animation library. */
const HEAVY = ["guides/definitions/tiktok-layout.tsx", "motion"];

test("the editor does not load the TikTok guide's drawing or the animation library up front", () => {
	expect(importChain("app/editor/[project_id]/page.tsx", HEAVY)).toBeNull();
});

test("the check finds them where a page does load them", () => {
	expect(importChain("app/base-page.tsx", HEAVY)).toContain("motion");
	expect(importChain("guides/registry.tsx", ["guides/definitions/platforms.tsx"])).toContain("platforms.tsx");
});
