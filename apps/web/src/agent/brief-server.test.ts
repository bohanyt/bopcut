import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TScene } from "@/timeline/types";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import { scenesToStored } from "@/sync/stored-scenes";
import { AI_APPS, startPrompt } from "./components/connect-ai";
import { presenceState } from "./use-ai-presence";
import { noteMcpCall, noteMcpClient, onProjectActivity, resetMcpPresence } from "./mcp-presence";
import { projectBrief } from "./brief-server";

let data: string;
const saved = process.env.BOPENCUT_DATA;
const workspace = () => path.join(data, "ws");

async function storeProject(id: string, mode: string | undefined, scenes: TScene[]) {
	const dir = path.join(data, "projects", id);
	await mkdir(dir, { recursive: true });
	await writeFile(path.join(dir, "project.json"), JSON.stringify({
		metadata: { id, name: `Project ${id}`, ...(mode && { mode }), duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
		scenes: scenesToStored(scenes), currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } }, version: 30,
	}));
}

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "brief-"));
	process.env.BOPENCUT_DATA = data;
	const scenes = fixture();
	scenes[0].bookmarks = [{ time: t(1), note: "tighten this", id: "n1" }, { time: t(2), note: "done", id: "n2", resolved: true }];
	await storeProject("p1", "creating", scenes);
	await storeProject("p2", undefined, fixture());
	await mkdir(path.join(workspace(), "briefs"), { recursive: true });
	await mkdir(path.join(workspace(), "scripts"), { recursive: true });
	await writeFile(path.join(workspace(), "briefs", "p1.json"), JSON.stringify({
		goal: "Part 3, about a minute, same style as part 1.",
		sources: [{ kind: "link", value: "https://example.com/v", note: "only 12:30-14:00" }, { kind: "bogus", value: "x" }, { kind: "note", value: "end on the price" }],
		updatedAt: "2026-11-30T03:00:00.000Z",
	}));
	await writeFile(path.join(workspace(), "scripts", "p1.md"), "A01. Line one.\nA02. Line two.");
	await writeFile(path.join(workspace(), "PREFERENCES.md"), "- Captions stay short.");
});
afterAll(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(data, { recursive: true, force: true });
});

describe("the brief an AI reads first", () => {
	test("goal, sources, pipeline, script, open notes, preferences and the next step", async () => {
		const brief = await projectBrief({ workspace: workspace(), projectId: "p1", env: {} });
		expect(brief).toMatchObject({
			project: { id: "p1", name: "Project p1", mode: "creating" },
			goal: "Part 3, about a minute, same style as part 1.",
			sources: [{ kind: "link", value: "https://example.com/v", note: "only 12:30-14:00" }, { kind: "note", value: "end on the price" }],
			script: { text: "A01. Line one.\nA02. Line two." },
			openNotes: 1,
			preferences: [{ scope: "workspace", text: "- Captions stay short." }],
		});
		expect(String(brief?.next)).toStartWith("Creating: a script comes first.");
		expect(brief).not.toHaveProperty("ask");
	});

	test("without a goal or a pipeline, it says to ask the person", async () => {
		const brief = await projectBrief({ workspace: workspace(), projectId: "p2", env: {} });
		expect(brief).toMatchObject({ project: { mode: null }, goal: null, sources: [], script: null });
		expect(String(brief?.next)).toContain("ask the person what they want to make");
		expect(brief?.ask).toBeDefined();
		expect(await projectBrief({ workspace: workspace(), projectId: "missing", env: {} })).toBeNull();
	});
});

describe("connecting an AI app", () => {
	test("every app's snippet carries the editor's address; the prompt names the project and get_brief", () => {
		const url = "http://127.0.0.1:3000/api/mcp";
		for (const app of AI_APPS) if (app.code) expect(app.code(url)).toContain(url);
		expect(JSON.parse(AI_APPS.find((app) => app.id === "antigravity")!.code!(url))).toEqual({ mcpServers: { bopcut: { serverUrl: url } } });
		expect(startPrompt({ id: "p1", name: "Part 3" })).toContain('"Part 3" (id p1): call get_brief first');
	});

	test("the indicator reads working, connected or none, and tool calls are pushed per project", () => {
		resetMcpPresence();
		const now = 1_000_000;
		expect(presenceState(null, now)).toBe("none");
		expect(presenceState({ ai: { client: null, lastAt: now - 60_000 }, project: null }, now)).toBe("connected");
		expect(presenceState({ ai: { client: null, lastAt: now - 1000 }, project: { client: null, tool: "get_brief", at: now - 1000 } }, now)).toBe("working");
		expect(presenceState({ ai: { client: null, lastAt: now - 1000 }, project: { client: null, tool: "get_brief", at: now - 300_000 } }, now)).toBe("connected");
		const heard: string[] = [];
		const stop = onProjectActivity((projectId, activity) => heard.push(`${projectId}:${activity.tool}:${activity.client?.name}`));
		noteMcpClient({ name: "agent-app", title: "Agent App" });
		noteMcpCall("get_brief", "p1");
		noteMcpCall("list_projects", undefined);
		stop();
		noteMcpCall("read_timeline", "p1");
		expect(heard).toEqual(["p1:get_brief:Agent App"]);
		resetMcpPresence();
	});
});

describe("the script over MCP", () => {
	const { handleMcp } = require("./mcp") as typeof import("./mcp");
	const call = async (name: string, args: Record<string, unknown>) => {
		const response = await handleMcp(new Request("http://127.0.0.1:3000/api/mcp", {
			method: "POST", headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
		}), workspace());
		return (await response.json()).result as { structuredContent?: Record<string, unknown>; isError?: boolean; content: { text: string }[] };
	};

	test("set_script writes the file the Script panel reads, and get_script reads it back whole", async () => {
		const { readProjectScript } = await import("./script-server");
		resetMcpPresence();
		const pushed: string[] = [];
		const stop = onProjectActivity((projectId, activity) => pushed.push(`${projectId}:${activity.tool}:${activity.outcome ?? "-"}`));
		const text = "# Part 3\nA01. Opening line.\nA02. Second line.\n\nB01. Outro.";
		const written = await call("set_script", { projectId: "p2", text });
		stop();
		expect(written.isError).toBeUndefined();
		expect(written.structuredContent).toMatchObject({ lines: 3, coded: 3 });
		expect(Date.parse(String(written.structuredContent?.updatedAt))).toBeGreaterThan(0);
		expect(await readProjectScript(workspace(), "p2")).toBe(text);
		// The open editor hears it once the file is there, to read the script again.
		expect(pushed).toEqual(["p2:set_script:-", "p2:set_script:applied"]);
		resetMcpPresence();

		const read = await call("get_script", { projectId: "p2" });
		expect(read.structuredContent).toEqual({
			text,
			lines: [{ code: "A01", text: "Opening line." }, { code: "A02", text: "Second line." }, { code: "B01", text: "Outro." }],
		});
		// A script the agent kept as .md stays in that file.
		await call("set_script", { projectId: "p1", text: "A01. New one." });
		expect(await Bun.file(path.join(workspace(), "scripts", "p1.md")).text()).toBe("A01. New one.");
		expect(await Bun.file(path.join(workspace(), "scripts", "p1.txt")).exists()).toBe(false);
		await writeFile(path.join(workspace(), "scripts", "p1.md"), "A01. Line one.\nA02. Line two.");
	});

	test("refuses an empty or too long script, and an unknown project", async () => {
		expect((await call("set_script", { projectId: "p2", text: "  " })).isError).toBe(true);
		expect((await call("set_script", { projectId: "p2", text: "x".repeat(256 * 1024 + 1) })).isError).toBe(true);
		expect((await call("set_script", { projectId: "missing", text: "A01. Hi." })).content[0].text).toBe("No such project.");
		expect((await call("get_script", { projectId: "missing" })).content[0].text).toBe("No such project.");
		expect(await Bun.file(path.join(workspace(), "scripts", "missing.txt")).exists()).toBe(false);
	});

	test("the Creating step says to write it with set_script", async () => {
		const brief = await projectBrief({ workspace: workspace(), projectId: "p1", env: {} });
		expect(String(brief?.next)).toContain("with set_script");
	});
});
