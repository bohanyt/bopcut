// GET /api/agent/extension: an extension file (.mcpb) for desktop chat apps that only start MCP servers of their own
// over stdin and stdout. The person installs the file; it holds a small bridge to the editor on this computer, runs on
// the Node.js the chat app brings along, and needs no other program or setting.
import { promises as fs } from "node:fs";
import path from "node:path";
import { type ZipEntry, zipSize, zipStream } from "@/services/storage/server/zip";
import { handleMcp, INSTRUCTIONS, SERVER_INFO } from "./mcp";

/** Raised when the bridge or the manifest changes: the chat app replaces an installed extension with a newer one. */
const EXTENSION_VERSION = "1.0.0";

/** Where script/start-local.mjs opens bopcut when its usual port is taken. */
const PORTS = Array.from({ length: 11 }, (_, i) => 3000 + i);

/**
 * The bridge: one JSON message per line in, one per line out, each passed on to the editor's MCP address. The chat app
 * starts it once, often before bopcut is open, so then it answers for bopcut: what it is and which tools it has (as they
 * were when the file was made), and that it has to be opened first when one is called.
 */
const BRIDGE = String.raw`"use strict";
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");

const about = JSON.parse(readFileSync(join(__dirname, "about.json"), "utf8"));
const all = process.env.BOPCUT_ALL_TOOLS === "true";
let base = about.address;
let session = "";
/** The chat app's greeting while bopcut has not had it yet. */
let greeting = null;
/** Whether the app's list of tools is the one from when this file was made. */
let oldList = false;
const running = new Map();

const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");

class Closed extends Error {}

async function isBopcut(address) {
	try {
		const answer = await (await fetch(address + "/api/health", { signal: AbortSignal.timeout(2000) })).json();
		return answer.app === "bopcut";
	} catch {
		return false;
	}
}

/** Where bopcut runs now: it moves to another of these ports when its own is taken. */
async function find() {
	if (await isBopcut(base)) return true;
	const places = [about.address, ...about.ports.map((port) => "http://127.0.0.1:" + port)].filter((address) => address !== base);
	const found = await Promise.all(places.map(isBopcut));
	const at = found.indexOf(true);
	if (at >= 0) base = places[at];
	return at >= 0;
}

async function post(message, signal) {
	const response = await fetch(base + "/api/mcp" + (all ? "" : "?tools=few"), {
		method: "POST", signal, body: JSON.stringify(message),
		headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(session && { "Mcp-Session-Id": session }) },
	});
	session = response.headers.get("mcp-session-id") || session;
	const text = await response.text();
	return text ? JSON.parse(text) : null;
}

/** Whether bopcut was reached on the last try; until it was, each message looks for it first. */
let open = false;
async function ask(message, signal) {
	if (!open && !(open = await find())) throw new Closed();
	if (greeting && message.method !== "initialize") {
		const late = greeting;
		greeting = null;
		await post(late, signal);
	}
	let answer;
	try {
		answer = await post(message, signal);
	} catch (error) {
		if (signal.aborted) throw error;
		open = false;
		// Nothing took the message: bopcut was closed, or opened again on another port.
		if (["ECONNREFUSED", "ConnectionRefused"].includes((error.cause || error).code)) {
			if (!(open = await find())) throw new Closed();
			answer = await post(message, signal);
		} else throw error;
	}
	if (oldList && message.method !== "tools/list") {
		oldList = false;
		send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
	}
	return answer;
}

const says = (text) => ({ content: [{ type: "text", text }], isError: true });

/** What the bridge itself answers when bopcut does not. */
function instead(message, error) {
	const closed = error instanceof Closed;
	switch (message.method) {
		case "initialize":
			greeting = message;
			return { protocolVersion: (message.params && message.params.protocolVersion) || about.protocol, serverInfo: about.server, instructions: about.instructions, capabilities: { tools: {} } };
		case "ping": return {};
		case "tools/list":
			oldList = true;
			return { tools: all ? about.tools : about.tools.filter((tool) => about.few.includes(tool.name)) };
		case "tools/call": return says(closed
			? "bopcut is not open on this computer. Ask the person to open it (the bopcut shortcut), then call this again."
			: "bopcut stopped answering before this was finished (" + error.message + "). It may have been done: look before calling it again.");
		default: return null;
	}
}

async function handle(message) {
	if (!message || typeof message.method !== "string") return;
	if (message.id === undefined) {
		if (message.method === "notifications/cancelled" && message.params) running.get(message.params.requestId)?.abort();
		return;
	}
	const stop = new AbortController();
	running.set(message.id, stop);
	let answer;
	try {
		answer = await ask(message, stop.signal);
	} catch (error) {
		if (stop.signal.aborted) return;
		const result = instead(message, error);
		answer = { jsonrpc: "2.0", id: message.id, ...(result ? { result } : { error: { code: -32000, message: "bopcut is not open on this computer." } }) };
	} finally {
		running.delete(message.id);
	}
	if (message.method === "initialize" && answer.result) answer.result.capabilities = { tools: { listChanged: true } };
	if (!stop.signal.aborted) send(answer);
}

createInterface({ input: process.stdin }).on("line", (line) => {
	if (!line.trim()) return;
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		return;
	}
	for (const one of Array.isArray(message) ? message : [message]) void handle(one);
}).on("close", () => process.exit(0));
`;

const MANIFEST = {
	manifest_version: "0.3",
	name: "bopcut",
	display_name: "bopcut",
	version: EXTENSION_VERSION,
	description: "Edit videos in the bopcut editor on this computer. Open bopcut first.",
	author: { name: "bopcut" },
	homepage: "https://bopcut.app",
	icon: "icon.png",
	server: {
		type: "node",
		entry_point: "server/index.js",
		mcp_config: { command: "node", args: ["${__dirname}/server/index.js"], env: { BOPCUT_ALL_TOOLS: "${user_config.all_tools}" } },
	},
	tools_generated: true,
	user_config: {
		all_tools: {
			type: "boolean",
			title: "All tools",
			description: "Also offer the tools for special jobs, such as cutting out a person or finding files. Uses more of your AI's limit in every chat.",
			default: false,
			required: false,
		},
	},
	compatibility: { platforms: ["win32", "darwin", "linux"], runtimes: { node: ">=18.0.0" } },
	license: "MIT",
};

type Listed = { result: { tools: { name: string }[] } };

/** The files of the extension, for the editor that answers at `origin`. */
export async function extensionFiles(origin: string, workspace: string): Promise<ZipEntry[]> {
	const list = async (query: string) => {
		const request = new Request(`${origin}/api/mcp${query}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
		const answer: Listed = await (await handleMcp(request, workspace)).json();
		return answer.result.tools;
	};
	const [tools, few] = await Promise.all([list(""), list("?tools=few")]);
	const about = { address: origin, ports: PORTS, server: SERVER_INFO, instructions: INSTRUCTIONS, protocol: "2025-06-18", tools, few: few.map(({ name }) => name) };
	const text = (value: string) => new TextEncoder().encode(value);
	const icon = await fs.readFile(path.join(process.cwd(), "public", "icons", "android-icon-192x192.png")).catch(() => null);
	const { icon: iconName, ...plain } = MANIFEST;
	return [
		{ path: "manifest.json", bytes: text(JSON.stringify(icon ? MANIFEST : plain, null, 2)) },
		{ path: "server/index.js", bytes: text(BRIDGE) },
		{ path: "server/about.json", bytes: text(JSON.stringify(about)) },
		...(icon ? [{ path: iconName, bytes: new Uint8Array(icon) }] : []),
	];
}

export async function handleExtension(req: Request, workspace: string): Promise<Response> {
	const { port } = new URL(`http://${req.headers.get("host") ?? new URL(req.url).host}`);
	const files = await extensionFiles(`http://127.0.0.1:${port || 80}`, workspace);
	return new Response(zipStream(files), { headers: {
		"Content-Type": "application/octet-stream", "Content-Length": String(zipSize(files)),
		"Content-Disposition": 'attachment; filename="bopcut.mcpb"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
	} });
}
