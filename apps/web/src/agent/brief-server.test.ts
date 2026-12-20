import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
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

describe("rule candidates from the edit log", () => {
	const edit = (field: string, t: string, more: Record<string, unknown> = {}) => ({
		t, projectId: "p1", actor: "user", kind: "set", agentId: "a1", agentMade: true, elementId: "e1", name: "Clip", track: "Captions", sceneId: "main", path: [],
		elementType: "text", field, from: 1, to: 2, ...more,
	});
	const log = (lines: unknown[]) => lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") + "\n";
	const edits = (dir: string) => path.join(data, dir, "edits");

	test("a workspace without edits has none, and the next step does not mention them", async () => {
		const { readRuleCandidates } = await import("./edit-rules-server");
		expect(await readRuleCandidates({ workspace: path.join(data, "no-edits") })).toEqual([]);
		const brief = await projectBrief({ workspace: workspace(), projectId: "p1", env: {} });
		expect(brief?.ruleCandidates).toEqual([]);
		expect(String(brief?.next)).not.toContain("ruleCandidates");
	});

	test("the brief lists edits made to agent work three times or more, the most repeated first, at most five", async () => {
		await mkdir(edits("rules"), { recursive: true });
		await writeFile(path.join(edits("rules"), "p1.jsonl"), log([
			// Three separate actions: a candidate. Three in one action count once: not one.
			edit("startTime", "a"), edit("startTime", "b"), edit("startTime", "c", { from: 1, to: 4 }),
			edit("opacity", "d"), edit("opacity", "d"), edit("opacity", "d"),
			// Malformed lines are left out, and so is a set without its field.
			"{not json", edit("color", "e", { field: undefined }), edit("color", "f", { field: undefined }), edit("color", "g", { field: undefined }),
			// The person's own clips make no rule.
			edit("fontSize", "h", { agentMade: false }), edit("fontSize", "i", { agentMade: false }), edit("fontSize", "j", { agentMade: false }),
			// A whole deleted clip is too long to list as the typical change.
			...["k", "l", "m"].map((t) => ({ ...edit("element", t, { from: { params: { content: "x".repeat(300) } }, to: null }), kind: "delete" })),
		]));
		await writeFile(path.join(edits("rules"), "p2.jsonl"), log([
			...["n", "o", "p", "q"].map((t) => ({ ...edit("transform.scale", t), projectId: "p2" })),
			...["fx1", "fx2", "fx3", "fx4", "fx5"].flatMap((field) => ["r", "s", "t"].map((t) => edit(field, `${field}${t}`))),
		]));
		const { readRuleCandidates } = await import("./edit-rules-server");
		const found = await readRuleCandidates({ workspace: path.join(data, "rules") });
		expect(found).toHaveLength(5);
		expect(found[0]).toEqual({ track: "Captions", elementType: "text", field: "transform.scale", edits: 4, projects: 1, medianDelta: 1, typical: { from: 1, to: 2, times: 4 } });
		expect(found.map((entry) => entry.field)).not.toContain("opacity");
		expect(found.map((entry) => entry.field)).not.toContain("fontSize");

		await rm(path.join(edits("rules"), "p2.jsonl"));
		const fewer = await readRuleCandidates({ workspace: path.join(data, "rules") });
		// An add or a delete is grouped by its kind.
		expect(fewer.map((entry) => entry.field).sort()).toEqual(["delete", "startTime"]);
		expect(fewer.find((entry) => entry.field === "delete")?.typical).toBeNull();
		expect(fewer.find((entry) => entry.field === "startTime")).toMatchObject({ edits: 3, medianDelta: 1, typical: { from: 1, to: 2, times: 2 } });

		const brief = await projectBrief({ workspace: path.join(data, "rules"), projectId: "p1", env: {} });
		expect(brief?.ruleCandidates).toEqual(fewer);
		expect(String(brief?.next)).toStartWith("Creating: a script comes first.");
		expect(String(brief?.next)).toContain("They are not rules: weigh them as hints of taste");
	});

	test("projects count where the agent-made edits are; a change that never repeats is no typical one", async () => {
		await mkdir(edits("spread"), { recursive: true });
		// Three dragged moves of agent clips, each by a different amount, all in p1; the person's own clip in p2.
		await writeFile(path.join(edits("spread"), "p1.jsonl"), log([
			edit("startTime", "a", { from: 1.2, to: 1.5 }), edit("startTime", "b", { from: 4, to: 4.4 }), edit("startTime", "c", { from: 7.1, to: 7.3 }),
		]));
		await writeFile(path.join(edits("spread"), "p2.jsonl"), log([{ ...edit("startTime", "d", { agentMade: false }), projectId: "p2" }]));
		const { readRuleCandidates } = await import("./edit-rules-server");
		expect(await readRuleCandidates({ workspace: path.join(data, "spread") })).toEqual([
			{ track: "Captions", elementType: "text", field: "startTime", edits: 3, projects: 1, medianDelta: 0.3, typical: null },
		]);
	});

	test("only the end of a long log and the newest twenty logs are read", async () => {
		await mkdir(edits("long"), { recursive: true });
		// Old candidates at the start of a log longer than the part read.
		const padding = Array.from({ length: 1500 }, (_, n) => edit("name", `pad${n}`, { agentMade: false, from: "x".repeat(60), to: "y" }));
		await writeFile(path.join(edits("long"), "p1.jsonl"), log([edit("startTime", "a"), edit("startTime", "b"), edit("startTime", "c"), ...padding]));
		const { readRuleCandidates } = await import("./edit-rules-server");
		expect(await readRuleCandidates({ workspace: path.join(data, "long") })).toEqual([]);
		// Its last lines are read.
		await writeFile(path.join(edits("long"), "p1.jsonl"), log([...padding, edit("opacity", "x"), edit("opacity", "y"), edit("opacity", "z")]));
		expect(await readRuleCandidates({ workspace: path.join(data, "long") })).toMatchObject([{ field: "opacity", edits: 3 }]);

		await mkdir(edits("many"), { recursive: true });
		const old = new Date(2020, 0, 1);
		await writeFile(path.join(edits("many"), "old.jsonl"), log([edit("startTime", "a"), edit("startTime", "b"), edit("startTime", "c")]));
		await utimes(path.join(edits("many"), "old.jsonl"), old, old);
		for (let n = 0; n < 20; n++) await writeFile(path.join(edits("many"), `p${n}.jsonl`), log([edit("opacity", `o${n}`, { agentMade: false })]));
		expect(await readRuleCandidates({ workspace: path.join(data, "many") })).toEqual([]);
		await rm(path.join(edits("many"), "p0.jsonl"));
		expect((await readRuleCandidates({ workspace: path.join(data, "many") })).map((entry) => entry.field)).toEqual(["startTime"]);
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
		// The edit made before the voice can follow it later.
		expect(String(brief?.next)).toContain("one caption per script line");
	});
});
