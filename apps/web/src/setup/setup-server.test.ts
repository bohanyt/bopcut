import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { noteMcpCall, noteMcpClient, projectActivity, resetMcpPresence } from "@/agent/mcp-presence";
import { needsSetup } from "@/components/editor/panels/assets/from-url-dialog";
import { setupStatus, type RunTool } from "./setup-server";

const missing = Object.assign(new Error("spawn yt-dlp ENOENT"), { code: "ENOENT" });
const run = (answers: Record<string, string | Error>): RunTool => async (file) => {
	const answer = answers[file];
	if (answer instanceof Error || answer === undefined) throw answer ?? missing;
	return answer;
};

beforeEach(() => resetMcpPresence());
afterEach(() => resetMcpPresence());

describe("the Setup checklist's checks", () => {
	test("reads the tools' versions; a missing required tool means not ready", async () => {
		const status = await setupStatus({ env: {}, run: run({ ffmpeg: "ffmpeg version 7.1-full_build Copyright (c) 2000-2024", "yt-dlp": missing }), origin: "http://127.0.0.1:3000" });
		expect(status.ffmpeg).toEqual({ found: true, version: "7.1-full_build", command: "ffmpeg" });
		expect(status.ytdlp).toMatchObject({ found: false, command: "yt-dlp", error: "not found" });
		expect(status.ready).toBe(false);
		expect(status.ai).toEqual({ connected: false, client: null, lastAt: null, address: "http://127.0.0.1:3000/api/mcp" });
		expect(status.words.available).toBe(false);
	});

	test("ready with both tools; the tools set in the environment are the ones checked", async () => {
		const status = await setupStatus({ env: { BOPENCUT_FFMPEG: "C:/tools/ffmpeg.exe", BOPENCUT_YTDLP: "python -m yt_dlp", GROQ_API_KEY: "k" }, run: run({
			"C:/tools/ffmpeg.exe": "ffmpeg version 6.0",
			python: "2025.10.22\n",
		}) });
		expect([status.ffmpeg.command, status.ytdlp.command]).toEqual(["C:/tools/ffmpeg.exe", "python -m yt_dlp"]);
		expect([status.ffmpeg.version, status.ytdlp.version, status.ready, status.words.available]).toEqual(["6.0", "2025.10.22", true, true]);
	});

	test("an AI app that talked over MCP shows as connected, with what it did last per project", async () => {
		noteMcpClient({ name: "claude-code", title: "Claude Code", version: "2.1" }, 1000);
		noteMcpCall("read_timeline", "p1", 4000);
		noteMcpCall("list_projects", undefined, 5000);
		const status = await setupStatus({ env: {}, run: run({}) });
		expect(status.ai).toMatchObject({ connected: true, client: { name: "Claude Code", version: "2.1" }, lastAt: 5000 });
		expect(projectActivity("p1")).toEqual({ client: { name: "Claude Code", version: "2.1" }, tool: "read_timeline", at: 4000 });
		expect(projectActivity("p2")).toBeNull();
	});

	test("link errors that Setup helps with", () => {
		expect(needsSetup("yt-dlp was not found. Install it or set BOPENCUT_YTDLP.")).toBe(true);
		expect(needsSetup("ERROR: [youtube] abc: Sign in to confirm you're not a bot")).toBe(true);
		expect(needsSetup("The section is longer than 1800 s")).toBe(false);
	});
});
