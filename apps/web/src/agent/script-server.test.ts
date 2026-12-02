import { describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { scriptLines } from "./script-lines";
import { duplicateCodes, duplicateCodesError } from "./script-lines";
import { handleScriptGet, handleScriptPut, MAX_SCRIPT_BYTES, scriptFile } from "./script-server";

const url = (projectId: string) => `http://127.0.0.1:3000/api/agent/script?projectId=${projectId}`;

describe("script lines", () => {
	test("coded lines when the script has codes, headings and notes left out", () => {
		expect(scriptLines("# Part 1\r\nA01. Hello there.\nnote to self\nA02: Second line\nb3a) third\n")).toEqual([
			{ code: "A01", text: "Hello there." },
			{ code: "A02", text: "Second line" },
			{ code: "B3A", text: "third" },
		]);
	});

	test("codes used by more than one line, ignoring case; plain lines have none", () => {
		expect(duplicateCodes(scriptLines("A01. One.\nA02. Two.\na01) Again.\nA02: And again.\nA03. Three.\n"))).toEqual(["A01", "A02"]);
		expect(duplicateCodes(scriptLines("A01. One.\nA02. Two.\n"))).toEqual([]);
		expect(duplicateCodes(scriptLines("Same line.\nSame line.\n"))).toEqual([]);
		expect(duplicateCodesError("A01. One.\nA01. Two.")).toContain("A01 is used more than once");
		expect(duplicateCodesError("A01. One.\nA02. Two.")).toBeNull();
	});

	test("a plain text gives one line per non-empty line", () => {
		expect(scriptLines("First sentence.\n\n  Second one.  \n")).toEqual([
			{ code: null, text: "First sentence." },
			{ code: null, text: "Second one." },
		]);
	});
});

describe("the script in the agent workspace", () => {
	test("read with an ETag, written from the panel, and unchanged answers are empty", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "script-test-"));
		try {
			const none = await handleScriptGet(new Request(url("p1")), workspace);
			expect(none.status).toBe(200);
			expect(await none.json()).toEqual({ text: null });
			const saved = await handleScriptPut(new Request(url("p1"), { method: "POST", body: "A01. Halo." }), workspace);
			expect(saved.status).toBe(200);
			expect(await fs.readFile(scriptFile(workspace, "p1"), "utf8")).toBe("A01. Halo.");
			const first = await handleScriptGet(new Request(url("p1")), workspace);
			const etag = first.headers.get("etag")!;
			expect(await first.json()).toEqual({ text: "A01. Halo." });
			expect(saved.headers.get("etag")).toBe(etag);
			expect((await handleScriptGet(new Request(url("p1"), { headers: { "If-None-Match": etag } }), workspace)).status).toBe(304);
			// An agent changes the file: the next read has the new text.
			await fs.writeFile(scriptFile(workspace, "p1"), "A01. Halo semua.");
			const changed = await handleScriptGet(new Request(url("p1"), { headers: { "If-None-Match": etag } }), workspace);
			expect(changed.status).toBe(200);
			expect(await changed.json()).toEqual({ text: "A01. Halo semua." });
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("a script that repeats a code is not saved", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "script-test-"));
		try {
			const refused = await handleScriptPut(new Request(url("p4"), { method: "POST", body: "A01. One.\nA01. Two." }), workspace);
			expect(refused.status).toBe(422);
			expect((await refused.json()).error).toContain("A01");
			expect(await (await handleScriptGet(new Request(url("p4")), workspace)).json()).toEqual({ text: null });
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("a save based on an older version (If-Match) leaves a newer script in place", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "script-test-"));
		try {
			const put = (body: string, base?: string) => handleScriptPut(new Request(url("p3"), { method: "POST", body, headers: base ? { "If-Match": base } : {} }), workspace);
			// No script yet: an edit started from "none" saves.
			const none = (await handleScriptGet(new Request(url("p3")), workspace)).headers.get("etag")!;
			const first = await put("A01. Satu.", none);
			expect(first.status).toBe(200);
			const base = first.headers.get("etag")!;
			// The AI rewrites it; the panel's save from the older version is refused with the current text.
			await fs.writeFile(scriptFile(workspace, "p3"), "A01. Dari AI.");
			const refused = await put("A01. Dari panel.", base);
			expect(refused.status).toBe(412);
			expect(await refused.json()).toMatchObject({ text: "A01. Dari AI." });
			expect(await fs.readFile(scriptFile(workspace, "p3"), "utf8")).toBe("A01. Dari AI.");
			// From the current version (or with no If-Match, as MCP set_script writes) it saves.
			expect((await put("A01. Dari panel.", refused.headers.get("etag")!)).status).toBe(200);
			expect(await fs.readFile(scriptFile(workspace, "p3"), "utf8")).toBe("A01. Dari panel.");
			expect((await put("A01. Tanpa versi.")).status).toBe(200);
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("an agent's .md script is shown too, and saving keeps it in that file", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "script-test-"));
		try {
			await fs.mkdir(path.join(workspace, "scripts"), { recursive: true });
			await fs.writeFile(scriptFile(workspace, "p2", ".md"), "# Video\nA01. Dari markdown.");
			expect(await (await handleScriptGet(new Request(url("p2")), workspace)).json()).toEqual({ text: "# Video\nA01. Dari markdown." });
			await handleScriptPut(new Request(url("p2"), { method: "POST", body: "A01. Diubah di panel." }), workspace);
			expect(await fs.readFile(scriptFile(workspace, "p2", ".md"), "utf8")).toBe("A01. Diubah di panel.");
			expect(await fs.readdir(path.join(workspace, "scripts"))).toEqual(["p2.md"]);
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("refuses a bad project id and a script that is too long", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "script-test-"));
		try {
			expect((await handleScriptGet(new Request(url("../etc")), workspace)).status).toBe(400);
			expect((await handleScriptPut(new Request(url("a/b"), { method: "POST", body: "x" }), workspace)).status).toBe(400);
			const long = await handleScriptPut(new Request(url("p1"), { method: "POST", body: "x".repeat(MAX_SCRIPT_BYTES + 1) }), workspace);
			expect(long.status).toBe(413);
			expect(await fs.readdir(workspace)).toEqual([]);
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("the agent API serves it, and saving needs the editor's own origin", async () => {
		const route = await Bun.file(new URL("../app/api/agent/[...slug]/route.ts", import.meta.url)).text();
		expect(route).toContain('if (slug[0] === "script" && slug.length === 1) return await handleScriptGet(req, WORKSPACE);');
		// POST checks the origin before any handler runs.
		const post = route.slice(route.indexOf("export async function POST"));
		expect(post.indexOf("foreignOrigin(req)")).toBeLessThan(post.indexOf('slug[0] === "script"'));
	});
});
