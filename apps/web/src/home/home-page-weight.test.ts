import { expect, test } from "bun:test";
import { importChain } from "@/__tests__/import-chain";

/** What the home page and /agent must not load before a project is opened or changed: the editor's core and its wasm. */
const EDITOR = ["opencut-wasm", "core/index.ts", "wasm/media-time.ts"];
const editorChain = (entry: string) => importChain(entry, EDITOR);

test("the home page, /agent and the layout around them do not load the editor or its wasm up front", () => {
	// Static imports only: an `import()` loads on use. The production build was measured as well (#108).
	expect([editorChain("app/layout.tsx"), editorChain("app/page.tsx"), editorChain("app/agent/page.tsx")]).toEqual([null, null, null]);
});

test("the check finds the editor where a page does load it", () => {
	expect(editorChain("app/editor/[project_id]/page.tsx")).toContain("core/index.ts");
});
