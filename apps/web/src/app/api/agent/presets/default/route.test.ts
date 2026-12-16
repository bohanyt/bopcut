import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { POST } from "../route";
import { GET, PUT } from "./route";

const URL = "http://localhost:3000/api/agent/presets/default";
const read = async () => (await (await GET(new Request(URL, { headers: { host: "localhost:3000" } }))).json()) as { preset: { name: string; style: { fontSize: number } } | null };
const put = (body: unknown, headers: Record<string, string> = {}) =>
	PUT(new Request(URL, { method: "PUT", headers: { "Content-Type": "application/json", host: "localhost:3000", ...headers }, body: JSON.stringify(body) }));

test("the default preset is set by name, follows its preset's saves, and can be unset", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "default-preset-"));
	const previous = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	// A workspace set up before the starter styles: this one lists only its own.
	await fs.mkdir(path.join(workspace, "presets"));
	try {
		const save = (fontSize: number) => POST(new Request("http://localhost:3000/api/agent/presets", {
			method: "POST",
			headers: { "Content-Type": "application/json", host: "localhost:3000" },
			body: JSON.stringify({ name: "Mine", style: { fontSize } }),
		}));
		expect((await save(9)).status).toBe(200);
		expect(await read()).toEqual({ preset: null });

		const missing = await put({ name: "Nobody" });
		expect([missing.status, await read()]).toEqual([404, { preset: null }]);
		expect((await put({ name: 5 })).status).toBe(400);
		expect((await put({ name: "Mine" }, { origin: "http://elsewhere.example" })).status).toBe(403);

		const set = await put({ name: "Mine" });
		expect([set.status, (await set.json()).preset.name]).toEqual([200, "Mine"]);
		// Saving the preset again changes the default's style; the default file is not a preset itself.
		expect((await save(12)).status).toBe(200);
		expect((await read()).preset?.style.fontSize).toBe(12);
		const presets = await (await (await import("../route")).GET(new Request("http://localhost:3000/api/agent/presets", { headers: { host: "localhost:3000" } }))).json();
		expect(presets.map(({ name }: { name: string }) => name)).toEqual(["Mine"]);

		expect((await put({ name: null })).status).toBe(200);
		expect(await read()).toEqual({ preset: null });
		// A default whose preset file is gone counts as none.
		await put({ name: "Mine" });
		for (const file of await fs.readdir(path.join(workspace, "presets"))) {
			if (file.endsWith(".json")) await fs.rm(path.join(workspace, "presets", file));
		}
		expect(await read()).toEqual({ preset: null });
	} finally {
		if (previous === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = previous;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});
