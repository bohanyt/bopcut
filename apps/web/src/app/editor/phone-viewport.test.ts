import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("the editor uses the visible phone height (dvh) and turns off overscroll on the page while it is open", () => {
	const page = readFileSync(new URL("./[project_id]/page.tsx", import.meta.url), "utf8");
	// dvh follows the browser bars on a phone; vh is the height with them hidden, so the bottom sat under them.
	expect(page).toContain("editor-chrome bg-background flex h-dvh");
	expect(page).toContain("h-[60dvh]");
	expect(page).not.toContain("h-screen");
	const css = readFileSync(new URL("../globals.css", import.meta.url), "utf8");
	expect(css).toMatch(/html:has\(\.editor-chrome\),\s*html:has\(\.editor-chrome\) body \{\s*overscroll-behavior: none;/);
});
