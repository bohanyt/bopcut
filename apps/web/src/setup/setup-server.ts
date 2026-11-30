// GET /api/agent/setup: what bopcut needs on this computer and whether it is there, for the home
// page's Setup checklist. ffmpeg and yt-dlp are asked for their version (every pipeline uses them);
// the cookie browser, the AI connection over MCP and take words are read from their settings.
import { execFile } from "node:child_process";
import { accountsStatus } from "@/accounts/server";
import type { AccountsStatus } from "@/accounts/types";
import { mcpPresence, type McpClient } from "@/agent/mcp-presence";
import { toolsFromEnv } from "@/retrieval/server";
import { hostedWordsConfig } from "@/transcription/hosted-words-server";

export type ToolCheck = { found: boolean; version?: string; command: string; error?: string };
export type SetupStatus = {
	platform: string;
	ffmpeg: ToolCheck;
	ytdlp: ToolCheck;
	cookies: AccountsStatus["cookies"];
	/** The AI app last heard from over MCP, and the address to connect one. */
	ai: { connected: boolean; client: McpClient | null; lastAt: number | null; address: string };
	words: { available: boolean };
	/** The required items (ffmpeg and yt-dlp) are there. */
	ready: boolean;
};

export type RunTool = (file: string, args: string[]) => Promise<string>;

const runTool: RunTool = (file, args) => new Promise((resolve, reject) => {
	execFile(file, args, { timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
});

/** A tool's version from its answer to `--version` / `-version`, or why it could not run. */
async function probe(command: string[], args: string[], parse: (out: string) => string | undefined, run: RunTool): Promise<ToolCheck> {
	const shown = command.join(" ");
	try {
		const out = await run(command[0], [...command.slice(1), ...args]);
		return { found: true, version: parse(out), command: shown };
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		return { found: false, command: shown, error: code === "ENOENT" ? "not found" : error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : String(error) };
	}
}

export async function setupStatus({ env = process.env, run = runTool, origin = "http://127.0.0.1:3000" }: {
	env?: Record<string, string | undefined>;
	run?: RunTool;
	origin?: string;
} = {}): Promise<SetupStatus> {
	const tools = toolsFromEnv(env);
	const [ffmpeg, ytdlp] = await Promise.all([
		probe(tools.ffmpeg, ["-version"], (out) => /version\s+(\S+)/.exec(out)?.[1], run),
		probe(tools.ytdlp, ["--version"], (out) => out.trim().split(/\s+/)[0] || undefined, run),
	]);
	const presence = mcpPresence();
	return {
		platform: process.platform,
		ffmpeg,
		ytdlp,
		cookies: accountsStatus(env).cookies,
		ai: { connected: presence !== null, client: presence?.client ?? null, lastAt: presence?.lastAt ?? null, address: `${origin}/api/mcp` },
		words: { available: hostedWordsConfig(env) !== null },
		ready: ffmpeg.found && ytdlp.found,
	};
}

/** The address the browser used (its Host): `localhost` can mean IPv6 to an AI app while the editor listens on 127.0.0.1. */
export function requestOrigin(req: Request): string {
	const host = req.headers.get("host");
	return host && /^[\w.:[\]-]+$/.test(host) ? `${new URL(req.url).protocol}//${host}` : new URL(req.url).origin;
}

export async function handleSetup(req: Request): Promise<Response> {
	return Response.json(await setupStatus({ origin: requestOrigin(req) }), { headers: { "Cache-Control": "no-store" } });
}
