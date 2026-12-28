#!/usr/bin/env node
// The editor as a person starts it: the server with its pages, in the browser.
//
//   node app/app.js [--data FOLDER] [--port 4870] [--icon]
//
// --icon: started without a window, so an icon near the clock stands for it, and a failed start is told in a box.
//
// The projects, the log and the tools that were fetched are in a folder of its own, never in that of another
// editor: %LOCALAPPDATA%\bopcut-next on Windows, ~/.local/share/bopcut-next elsewhere, or what --data or
// BOPCUT_NEXT_DATA names. A second start opens the browser at the one that runs. BROWSER names another program to
// open the address with, and "none" opens nothing.
//
// The port is the first free one of PORTS, and stays the same afterwards: a browser keeps what a page remembers
// by its address.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, createWriteStream } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, parseArgs } from "node:util";
import { agentHandler } from "../server/agent-http.js";
import { Agents } from "../server/agents.js";
import { Files } from "../server/files.js";
import { foldersHandler } from "../server/folders-http.js";
import { givenHandler } from "../server/given-http.js";
import { serve } from "../server/http.js";
import { mediaHandler } from "../server/media-http.js";
import { modelsHandler } from "../server/models-http.js";
import { Outside } from "../server/outside.js";
import { projectsHandler } from "../server/projects-http.js";
import { startRooms } from "../server/server.js";
import { soundsHandler } from "../server/sounds-http.js";
import { versionsHandler } from "../server/versions-http.js";
import { matteHandler } from "../server/matte-http.js";
import { voiceHandler } from "../server/voice-http.js";
import { pagesHandler } from "./pages.js";
import { getTools, usePaths } from "./tools.js";
import { showIcon, showTrouble } from "./tray.js";

const NAME = "bopcut-next";
/** Not a port of the other editor or of its checks (3000 on, 3117 to 3190, 3773). */
export const PORTS = Array.from({ length: 30 }, (_, i) => 4870 + i);
const HERE = "127.0.0.1";
const windows = process.platform === "win32";
/** Without an icon nobody can stop it: it ends by itself when nobody was connected for so long, in milliseconds. */
const IDLE = 30 * 60 * 1000;
const blood = fileURLToPath(new URL("../", import.meta.url)).replace(/[\\/]+$/, "");

/** Where this person's data is. */
export function dataFolder(asked, env = process.env) {
	const own = asked || env.BOPCUT_NEXT_DATA;
	if (own) return resolve(own);
	return join(windows && env.LOCALAPPDATA ? env.LOCALAPPDATA : env.XDG_DATA_HOME || join(homedir(), ".local", "share"), NAME);
}

/** What a copy of the editor says of itself: which data it has open. */
const markOf = (data) => createHash("sha256").update(resolve(data)).digest("hex").slice(0, 16);

/** Whether the copy at this port has the same data open. It may be starting right now. */
async function isOurs(port, mark) {
	for (let tries = 0; tries < 10; tries += 1) {
		try {
			const said = await (await fetch(`http://${HERE}:${port}/alive`, { signal: AbortSignal.timeout(1000) })).json();
			return said.editor === NAME && said.mark === mark;
		} catch (error) {
			// Another program that speaks no HTTP, or not this one.
			if (error instanceof SyntaxError) return false;
			await new Promise((done) => setTimeout(done, 200));
		}
	}
	return false;
}

/** Opens an address in the person's browser. */
export function openBrowser(url, browser = process.env.BROWSER) {
	if (browser === "none") return;
	const [command, args] = browser ? [browser, [url]] : windows ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
	const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
	child.on("error", (error) => console.log(`The browser did not open (${error.code}). Open ${url} yourself.`));
	child.unref();
}

/** Writes what is said into the log as well: a start without a window has nowhere else to say it. */
function keepLog(path) {
	if (existsSync(path) && statSync(path).size > 1 << 20) renameSync(path, `${path}.old`);
	const out = createWriteStream(path, { flags: "a" });
	for (const way of ["log", "error", "warn"]) {
		const say = console[way].bind(console);
		console[way] = (...words) => {
			out.write(`${new Date().toISOString()} ${format(...words)}\n`);
			say(...words);
		};
	}
}

/** The port of the last start first. */
function portsOf(data, asked) {
	if (asked !== undefined) return [Number(asked)];
	let last = 0;
	try {
		last = Number(readFileSync(join(data, "port"), "utf8"));
	} catch {
		// The first start.
	}
	return PORTS.includes(last) ? [last, ...PORTS.filter((port) => port !== last)] : PORTS;
}

/**
 * Starts the editor with its data in `data`. Answers `{ at, stop() }`, or `{ at, there: true }` when it runs already.
 * `modules` are the built modules; `program` is the folder of this program.
 */
export async function start({ data, port: asked, program = blood, modules = { core: join(program, "core.wasm"), reel: join(program, "reel.wasm"), editor: join(program, "web", "editor.wasm") }, packages = join(program, "node_modules") }) {
	const root = join(data, "projects").replaceAll("\\", "/");
	mkdirSync(root, { recursive: true });
	const mark = markOf(data);
	const rooms = await startRooms({ wasm: readFileSync(modules.core), root, with: [readFileSync(modules.editor)] });
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside }), reel: modules.reel });
	const alive = async (request, response) => {
		if (request.url !== "/alive") return false;
		response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
		response.end(JSON.stringify({ editor: NAME, mark }));
		return true;
	};
	const models = modelsHandler({ root });
	const matte = matteHandler(agents);
	const also = [alive, mediaHandler(agents), foldersHandler(agents), versionsHandler(agents), projectsHandler(agents), soundsHandler(agents), givenHandler(agents), voiceHandler(agents), matte, models, agentHandler(agents), pagesHandler(agents, { program, packages })];
	const letGo = async () => {
		agents.close();
		models.close();
		matte.close();
		await rooms.close();
	};
	for (const port of portsOf(data, asked)) {
		try {
			const web = await serve(rooms, { port, also });
			writeFileSync(join(data, "port"), String(web.port));
			return {
				at: web.at,
				server: web.server,
				async stop() {
					await web.close();
					await letGo();
				},
			};
		} catch (error) {
			if (error.code !== "EADDRINUSE" && error.code !== "EACCES") {
				await letGo();
				throw error;
			}
			if (error.code === "EADDRINUSE" && (await isOurs(port, mark))) {
				await letGo();
				return { at: `http://${HERE}:${port}`, there: true };
			}
		}
	}
	await letGo();
	throw Error(asked !== undefined ? `Port ${asked} is taken by another program.` : `Every port from ${PORTS[0]} to ${PORTS.at(-1)} is taken by other programs.`);
}

/** Ends `end()` when nobody was connected for `after` milliseconds. */
function endWhenIdle(server, end, after = IDLE) {
	let since = Date.now();
	const look = setInterval(() => {
		server.getConnections((error, count) => {
			if (error || count) since = Date.now();
			else if (Date.now() - since >= after) end();
		});
	}, 60000);
	look.unref();
}

async function main() {
	const { values } = parseArgs({ options: { data: { type: "string" }, port: { type: "string" }, icon: { type: "boolean" } } });
	// Started by its file there is no window to say anything in, though Windows gives it one that nobody sees.
	const hidden = windows && values.icon;
	const data = dataFolder(values.data);
	const log = join(data, "log.txt");
	try {
		mkdirSync(data, { recursive: true });
		keepLog(log);
		usePaths(data);
		const editor = await start({ data, port: values.port });
		console.log(`${editor.there ? "It runs already" : "The editor is"} at ${editor.at}/`);
		openBrowser(`${editor.at}/`);
		if (editor.there) return;
		let ending = false;
		const end = async () => {
			if (ending) return;
			ending = true;
			console.log("Stopping.");
			// What hangs does not keep the program: every step is on the disk since it was answered.
			setTimeout(() => process.exit(1), 10000).unref();
			await editor.stop();
			process.exit(0);
		};
		process.on("SIGINT", end);
		process.on("SIGTERM", end);
		if (hidden) {
			showIcon({ url: `${editor.at}/`, log, stop: end }).then((shown) => {
				if (shown || ending) return;
				console.log("There is no icon near the clock: the editor ends by itself half an hour after its last page was closed.");
				endWhenIdle(editor.server, end);
			});
		}
		getTools(data).catch((error) => console.log(`The tools could not be fetched: ${error.message}`));
	} catch (error) {
		console.error(error.stack ?? String(error));
		if (hidden) await showTrouble(`${error.message}\n\n${log}`);
		process.exit(1);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
