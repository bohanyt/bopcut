import { afterEach, beforeEach, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { extensionFiles, handleExtension } from "./desktop-extension";
import { handleMcp } from "./mcp";
import { mcpPresence, resetMcpPresence } from "./mcp-presence";

let folder: string;
const closing: (() => unknown)[] = [];
beforeEach(async () => {
	folder = await mkdtemp(path.join(os.tmpdir(), "bopcut-extension-"));
	resetMcpPresence();
});
afterEach(async () => {
	for (const close of closing.splice(0).reverse()) await close();
	resetMcpPresence();
	await rm(folder, { recursive: true, force: true });
});

const freePort = () => new Promise<number>((resolve) => {
	const server = createServer().listen(0, "127.0.0.1", () => {
		const address = server.address();
		server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
	});
});

/** The editor's server, as far as the bridge knows it. */
function openEditor(port: number) {
	const server = Bun.serve({ port, hostname: "127.0.0.1", fetch: (req) => {
		const { pathname } = new URL(req.url);
		return pathname === "/api/health" ? Response.json({ app: "bopcut" }) : pathname === "/api/mcp" ? handleMcp(req, folder) : new Response(null, { status: 404 });
	} });
	closing.push(() => server.stop(true));
	return server;
}

type Answer = { id?: number; method?: string; result?: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[]; serverInfo?: { name: string }; capabilities?: unknown }; error?: { message: string } };

/** The installed extension, started as a chat app starts it. It knows of no other ports, so it never finds an editor that runs on this computer. */
async function install(port: number, { ports = [] as number[], env = {} as Record<string, string> } = {}) {
	for (const entry of await extensionFiles(`http://127.0.0.1:${port}`, folder)) {
		if (!("bytes" in entry)) throw new Error("a file on disk");
		const file = path.join(folder, "installed", entry.path);
		await mkdir(path.dirname(file), { recursive: true });
		await writeFile(file, entry.path.endsWith("about.json") ? JSON.stringify({ ...JSON.parse(new TextDecoder().decode(entry.bytes)), ports }) : entry.bytes);
	}
	const app: ChildProcess = spawn(process.execPath, [path.join(folder, "installed", "server", "index.js")], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env } });
	closing.push(() => new Promise((resolve) => { app.once("exit", resolve); app.stdin!.end(); }));
	const heard: Answer[] = [], waiting = new Map<number, (answer: Answer) => void>();
	let rest = "";
	app.stdout!.on("data", (chunk: Buffer) => {
		const lines = (rest + chunk.toString()).split("\n");
		rest = lines.pop()!;
		for (const line of lines) {
			const answer: Answer = JSON.parse(line);
			heard.push(answer);
			if (answer.id !== undefined) waiting.get(answer.id)?.(answer);
		}
	});
	let next = 0;
	const say = (message: object) => app.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	const ask = (method: string, params: object = {}) => new Promise<Answer>((resolve) => { waiting.set(++next, resolve); say({ id: next, method, params }); });
	return { ask, say, heard, last: () => next };
}
const hello = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "chat-app", title: "Chat App", version: "1" } };

test("passes a chat app's messages on to the open editor, with only the everyday tools until all are asked for", async () => {
	const port = await freePort();
	openEditor(port);
	const app = await install(port);
	const greeted = await app.ask("initialize", hello);
	expect(greeted.result).toMatchObject({ serverInfo: { name: "bopcut" }, capabilities: { tools: { listChanged: true } } });
	expect(mcpPresence()?.client?.name).toBe("Chat App");
	app.say({ method: "notifications/initialized" });
	const few = (await app.ask("tools/list")).result!.tools!.map(({ name }) => name);
	expect(few).toContain("make_animation");
	expect(few).not.toContain("find_media");
	expect((await app.ask("tools/call", { name: "guide", arguments: {} })).result?.isError).toBeFalsy();
	expect((await app.ask("nonsense")).error?.message).toContain("nonsense");
	expect(app.heard.every(({ method }) => method === undefined)).toBe(true);

	const all = await install(port, { env: { BOPCUT_ALL_TOOLS: "true" } });
	expect((await all.ask("tools/list")).result!.tools!.map(({ name }) => name)).toContain("find_media");
}, 20_000);

test("started before bopcut, it is there with its tools, says that bopcut has to be opened, and works once it is", async () => {
	const port = await freePort(), moved = await freePort();
	const app = await install(port, { ports: [moved] });
	expect((await app.ask("initialize", hello)).result).toMatchObject({ serverInfo: { name: "bopcut" }, capabilities: { tools: { listChanged: true } } });
	expect((await app.ask("tools/list")).result!.tools!.map(({ name }) => name)).toContain("submit_draft");
	const refused = (await app.ask("tools/call", { name: "guide", arguments: {} })).result!;
	expect(refused.isError).toBe(true);
	expect(refused.content![0].text).toContain("not open");

	// Its usual port was taken, so it opened on another.
	const editor = openEditor(moved);
	expect((await app.ask("tools/call", { name: "guide", arguments: {} })).result?.isError).toBeFalsy();
	expect(mcpPresence()?.client?.name).toBe("Chat App");
	expect(app.heard.filter(({ method }) => method === "notifications/tools/list_changed").length).toBe(1);

	// Closed again, and opened where it was at first.
	await editor.stop(true);
	expect((await app.ask("tools/call", { name: "guide", arguments: {} })).result!.content![0].text).toContain("not open");
	openEditor(port);
	expect((await app.ask("tools/call", { name: "guide", arguments: {} })).result?.isError).toBeFalsy();
}, 30_000);

test("a call the person stops is stopped at the editor too, and gets no answer", async () => {
	const port = await freePort();
	let stopped = false;
	const server = Bun.serve({ port, hostname: "127.0.0.1", fetch: (req) => (new URL(req.url).pathname === "/api/health" ? Response.json({ app: "bopcut" }) : new Promise<Response>((resolve) => {
		req.signal.addEventListener("abort", () => { stopped = true; resolve(new Response(null)); });
	})) });
	closing.push(() => server.stop(true));
	const app = await install(port);
	void app.ask("tools/call", { name: "guide", arguments: {} });
	await Bun.sleep(500);
	app.say({ method: "notifications/cancelled", params: { requestId: app.last() } });
	for (let i = 0; i < 40 && !stopped; i++) await Bun.sleep(50);
	expect(stopped).toBe(true);
	expect(app.heard).toEqual([]);
}, 20_000);

test("the file is a zip a chat app can read, and names this computer whatever address the page was opened at", async () => {
	const answer = await handleExtension(new Request("http://localhost:3004/api/agent/extension", { headers: { host: "studio.lan:3004" } }), folder);
	expect(answer.headers.get("content-disposition")).toContain("bopcut.mcpb");
	const bytes = Buffer.from(await answer.arrayBuffer());
	expect(bytes.length).toBe(Number(answer.headers.get("content-length")));
	expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
	expect(bytes.includes('"address":"http://127.0.0.1:3004"')).toBe(true);
	const files = await extensionFiles("http://127.0.0.1:3000", folder);
	const manifest = JSON.parse(new TextDecoder().decode((files[0] as { bytes: Uint8Array }).bytes));
	expect(files.map((file) => file.path)).toEqual(["manifest.json", manifest.server.entry_point, "server/about.json", manifest.icon]);
	expect(manifest).toMatchObject({ manifest_version: "0.3", name: "bopcut", server: { type: "node", mcp_config: { command: "node" } } });
});
