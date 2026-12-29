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
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, createWriteStream } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, parseArgs } from "node:util";
import { agentHandler } from "../server/agent-http.js";
import { Agents } from "../server/agents.js";
import { alone, markOf } from "../server/alone.js";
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
import { speakHandler } from "../server/speak-http.js";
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

/** How long a start waits for another one that has the same data and does not answer yet, or is ending, in milliseconds. */
const PATIENCE = 20000;

/** Where the copy runs that has the same data open, or null. The last one to start wrote its port into the folder. */
async function running(data, mark) {
	const port = lastPort(data);
	if (!port) return null;
	try {
		const said = await (await fetch(`http://${HERE}:${port}/alive`, { signal: AbortSignal.timeout(1000) })).json();
		return said.editor === NAME && said.mark === mark ? `http://${HERE}:${port}` : null;
	} catch {
		// Nobody is there, or another program.
		return null;
	}
}

/** Takes the projects in `root` for this start: `{ guard }`, or `{ at }` of the copy that has them. */
async function take(data, root, mark, patience) {
	for (const until = Date.now() + patience; ; ) {
		const at = await running(data, mark);
		if (at) return { at };
		const guard = await alone(root);
		if (guard) return { guard };
		// It is starting or ending right now.
		if (Date.now() > until) throw Error("The editor runs already and does not answer. End it, or start the computer anew, and try again.");
		await new Promise((done) => setTimeout(done, 200));
	}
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

/** The port of the last start, 0 before the first. */
function lastPort(data) {
	try {
		const port = Number(readFileSync(join(data, "port"), "utf8"));
		return port > 0 && port < 65536 ? port : 0;
	} catch {
		return 0;
	}
}

/** The port of the last start first. */
function portsOf(data, asked) {
	if (asked !== undefined) return [Number(asked)];
	const last = lastPort(data);
	return PORTS.includes(last) ? [last, ...PORTS.filter((port) => port !== last)] : PORTS;
}

/**
 * Starts the editor with its data in `data`. Answers `{ at, stop() }`, or `{ at, there: true }` when it runs already.
 * `modules` are the built modules; `program` is the folder of this program. `patience`: how long it waits for a copy
 * with the same data that does not answer.
 */
export async function start({ data, port: asked, patience = PATIENCE, program = blood, modules = { core: join(program, "core.wasm"), reel: join(program, "reel.wasm"), editor: join(program, "web", "editor.wasm") }, packages = join(program, "node_modules") }) {
	const root = join(data, "projects").replaceAll("\\", "/");
	mkdirSync(root, { recursive: true });
	const mark = markOf(data);
	// Before anything opens the projects, and whichever port was asked for.
	const { at: there, guard } = await take(data, root, mark, patience);
	if (there) return { at: there, there: true };
	const rooms = await startRooms({ wasm: readFileSync(modules.core), root, with: [readFileSync(modules.editor)], owner: guard.owner }).catch(async (error) => {
		await guard.letGo();
		throw error;
	});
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
	const also = [alive, mediaHandler(agents), foldersHandler(agents), versionsHandler(agents), projectsHandler(agents), soundsHandler(agents), givenHandler(agents), voiceHandler(agents), speakHandler(agents), matte, models, agentHandler(agents), pagesHandler(agents, { program, packages })];
	const letGo = async () => {
		await agents.finish();
		await agents.close();
		await models.close();
		await matte.close();
		await rooms.close();
		await guard.letGo();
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
