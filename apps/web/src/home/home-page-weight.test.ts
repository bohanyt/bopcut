import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const src = path.resolve(import.meta.dir, "..");
/** What the home page and /agent must not load before a project is opened or changed: the editor's core and its wasm. */
const EDITOR = ["opencut-wasm", "core/index.ts", "wasm/media-time.ts"];

const IMPORT = /(?:^|\n)[ \t]*(?:import|export)[ \t]+(type[ \t]+)?([^;]*?)[ \t\n]+from[ \t]+["']([^"']+)["']/g;
const BARE_IMPORT = /(?:^|\n)[ \t]*import[ \t]+["']([^"']+)["']/g;

/** Modules a file loads when it runs; type-only imports and `import()` (loaded on use) are left out. */
function runtimeImports(file: string): string[] {
	const code = readFileSync(file, "utf8");
	const specs: string[] = [];
	for (const [, typeOnly, clause, spec] of code.matchAll(IMPORT)) {
		const named = /^\{([^}]*)\}$/.exec(clause.trim());
		const allTypes = named && named[1].split(",").map((part) => part.trim()).filter(Boolean).every((part) => part.startsWith("type "));
		if (!typeOnly && !allTypes) specs.push(spec);
	}
	for (const [, spec] of code.matchAll(BARE_IMPORT)) specs.push(spec);
	return specs;
}

function resolve(spec: string, from: string): string | null {
	const base = spec.startsWith("@/") ? path.join(src, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
	if (!base) return spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
	for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx"), base]) {
		if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
	}
	return null;
}

/** The import chain from `entry` to the first editor module it loads, or null. */
function editorChain(entry: string): string | null {
	const start = path.join(src, entry);
	const from = new Map<string, string | null>([[start, null]]);
	const queue = [start];
	for (const file of queue) {
		const name = path.isAbsolute(file) ? path.relative(src, file).replaceAll("\\", "/") : file;
		if (EDITOR.includes(name)) {
			const chain: string[] = [];
			for (let at: string | null = file; at; at = from.get(at) ?? null) {
				chain.push(path.isAbsolute(at) ? path.relative(src, at).replaceAll("\\", "/") : at);
			}
			return chain.reverse().join(" -> ");
		}
		if (!path.isAbsolute(file)) continue;
		for (const spec of runtimeImports(file)) {
			const next = resolve(spec, file);
			if (next && !from.has(next)) {
				from.set(next, file);
				queue.push(next);
			}
		}
	}
	return null;
}

test("the home page, /agent and the layout around them do not load the editor or its wasm up front", () => {
	// Static imports only: an `import()` loads on use. The production build was measured as well (#108).
	expect([editorChain("app/layout.tsx"), editorChain("app/page.tsx"), editorChain("app/agent/page.tsx")]).toEqual([null, null, null]);
});

test("the check finds the editor where a page does load it", () => {
	expect(editorChain("app/editor/[project_id]/page.tsx")).toContain("core/index.ts");
});
