import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, DELETE } from "@/app/api/agent/presets/route";
import { validateTextPreset } from "./presets";
import { STARTER_PRESETS } from "./starter-presets";

test("the starter styles are valid presets as written, with no font size, in fonts the editor offers (#1738)", async () => {
	const atlas = JSON.parse(await fs.readFile(path.join(import.meta.dir, "../../public/fonts/font-atlas.json"), "utf8")) as { fonts: Record<string, { s: string[] }> };
	expect(STARTER_PRESETS).toHaveLength(6);
	expect(new Set(STARTER_PRESETS.map(({ name }) => name)).size).toBe(6);
	for (const preset of STARTER_PRESETS) {
		expect(validateTextPreset(preset)).toEqual(preset);
		expect(preset.style.fontSize).toBeUndefined();
		const family = String(preset.style.fontFamily);
		const font = atlas.fonts[family];
		expect(font).toBeDefined();
		// A bold style only in a font that has a bold face.
		if (preset.style.fontWeight === "bold") expect(font.s).toContain("700");
	}
});

async function withWorkspace(run: (workspace: string) => Promise<void>) {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "starter-presets-"));
	const previous = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	try {
		await run(workspace);
	} finally {
		if (previous === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = previous;
		await fs.rm(workspace, { recursive: true, force: true });
	}
}
const request = (query = "", init: RequestInit = {}) => new Request(`http://localhost:3000/api/agent/presets${query}`, { ...init, headers: { host: "localhost:3000" } });
const names = async () => ((await (await GET(request())).json()) as { name: string }[]).map(({ name }) => name);

test("a new workspace starts with them; one deleted stays deleted, and a workspace that had presets gets none", async () => {
	await withWorkspace(async () => {
		expect(await names()).toEqual(["Bold", "Box", "Keyword", "Outline", "Pop", "Title"]);
		expect((await DELETE(request("?name=Pop", { method: "DELETE" }))).status).toBe(200);
		expect(await names()).toEqual(["Bold", "Box", "Keyword", "Outline", "Title"]);
	});
	await withWorkspace(async (workspace) => {
		await fs.mkdir(path.join(workspace, "presets"));
		await fs.writeFile(path.join(workspace, "presets", "mine.json"), JSON.stringify({ name: "Mine", style: { fontSize: 9 } }));
		expect(await names()).toEqual(["Mine"]);
	});
	// Even an empty presets folder means this workspace was set up before.
	await withWorkspace(async (workspace) => {
		await fs.mkdir(path.join(workspace, "presets"));
		expect(await names()).toEqual([]);
	});
});
