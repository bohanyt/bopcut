import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { DELETE, GET, POST } from "./route";

test("duplicate preset names list once and a save replaces the listed file", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "caption-presets-"));
	const previous = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	try {
		const dir = path.join(workspace, "presets");
		await fs.mkdir(dir, { recursive: true });
		for (const [file, name, fontSize] of [
			["first-readable.json", "Readable", 5],
			["second-readable.json", "Readable", 6],
			["lower.json", "readable", 4],
		] as const) {
			await fs.writeFile(path.join(dir, file), JSON.stringify({ name, style: { fontSize } }));
		}
		const list = (await (await GET(new Request("http://localhost:3000/api/agent/presets", { headers: { host: "localhost:3000" } }))).json()) as { name: string; style: { fontSize: number } }[];
		expect(list.filter((p) => p.name === "Readable")).toHaveLength(1);
		expect(list.find((p) => p.name === "Readable")?.style.fontSize).toBe(5);
		const res = await POST(
			new Request("http://localhost:3000/api/agent/presets", {
				method: "POST",
				headers: { "Content-Type": "application/json", host: "localhost:3000" },
				body: JSON.stringify({ name: "Readable", style: { fontSize: 11 } }),
			}),
		);
		expect(res.status).toBe(200);
		const saved = (await (await GET(new Request("http://localhost:3000/api/agent/presets", { headers: { host: "localhost:3000" } }))).json()) as typeof list;
		expect(saved.map((p) => [p.name, p.style.fontSize])).toEqual([["Readable", 11], ["readable", 4]]);
		expect(JSON.parse(await fs.readFile(path.join(dir, "second-readable.json"), "utf8")).style.fontSize).toBe(6);
	} finally {
		if (previous === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = previous;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});
test("Delete removes every workspace file of that name, never a pack's preset, and a pack preset is marked (#1455)", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "caption-presets-"));
	const previous = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	const url = (query = "") => `http://localhost:3000/api/agent/presets${query}`;
	const del = (name: string | null, headers: Record<string, string> = {}) =>
		DELETE(new Request(url(name === null ? "" : `?name=${encodeURIComponent(name)}`), { method: "DELETE", headers: { host: "localhost:3000", ...headers } }));
	const list = async () => (await (await GET(new Request(url(), { headers: { host: "localhost:3000" } }))).json()) as { name: string; pack?: string; style: { fontSize: number } }[];
	try {
		const dir = path.join(workspace, "presets");
		await fs.mkdir(dir, { recursive: true });
		for (const [file, name, fontSize] of [
			["first-readable.json", "Readable", 5],
			["second-readable.json", "Readable", 6],
			["lower.json", "readable", 4],
			["copy.json", "kit: Bold", 9],
		] as const) {
			await fs.writeFile(path.join(dir, file), JSON.stringify({ name, style: { fontSize } }));
		}
		const kit = path.join(workspace, "packs", "kit");
		await fs.mkdir(path.join(kit, "presets"), { recursive: true });
		await fs.writeFile(path.join(kit, "pack.json"), JSON.stringify({ name: "Kit" }));
		await fs.writeFile(path.join(kit, "presets", "bold.json"), JSON.stringify({ name: "Bold", style: { fontSize: 3 } }));
		// The workspace copy is listed in place of the pack's preset, without a pack.
		expect((await list()).find((p) => p.name === "kit: Bold")).toEqual({ name: "kit: Bold", style: { fontSize: 9 } });

		const res = await del("Readable");
		expect(res.status).toBe(200);
		expect(((await res.json()) as { style: { fontSize: number } }).style.fontSize).toBe(5);
		// Both files of that exact name go, so the duplicate does not take its place; "readable" stays.
		expect((await fs.readdir(dir)).sort()).toEqual(["copy.json", "lower.json"]);

		// Deleting the workspace copy lists the pack's preset again, marked as a pack's; that one cannot go.
		expect((await del("kit: Bold")).status).toBe(200);
		expect((await list()).find((p) => p.name === "kit: Bold")).toEqual({ name: "kit: Bold", pack: "kit", style: { fontSize: 3 } });
		expect((await del("kit: Bold")).status).toBe(409);
		expect(await fs.readFile(path.join(kit, "presets", "bold.json"), "utf8")).toContain("Bold");

		expect((await del("Gone")).status).toBe(404);
		expect((await del(null)).status).toBe(400);
		expect((await del("readable", { origin: "http://elsewhere.test" })).status).toBe(403);
		expect((await list()).map((p) => p.name)).toEqual(["kit: Bold", "readable"]);
	} finally {
		if (previous === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = previous;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("a preset's animation is saved and listed with it, and a bad one is refused (#1455)", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "caption-presets-"));
	const previous = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	const post = (body: unknown) => POST(new Request("http://localhost:3000/api/agent/presets", {
		method: "POST", headers: { "Content-Type": "application/json", host: "localhost:3000" }, body: JSON.stringify(body),
	}));
	try {
		expect((await post({ name: "Pop subs", style: { fontSize: 6 }, animation: { in: "pop" } })).status).toBe(200);
		const listed = (await (await GET(new Request("http://localhost:3000/api/agent/presets", { headers: { host: "localhost:3000" } }))).json()) as { name: string; animation?: unknown }[];
		expect(listed.find((p) => p.name === "Pop subs")?.animation).toEqual({ in: { type: "pop", duration: 0.35 } });
		const refused = await post({ name: "Spin", style: {}, animation: { out: { type: "pop" } } });
		expect(refused.status).toBe(400);
		expect(((await refused.json()) as { error: string }).error).toStartWith("Preset out animation must be one of");
	} finally {
		if (previous === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = previous;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});
