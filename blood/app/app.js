#!/usr/bin/env node
// The editor as a person starts it: the server with its pages, in the browser.
//
//   node app/app.js [--data FOLDER] [--port 4870] [--icon]
//
// --icon: started without a window (start.js), so an icon near the clock stands for it, and a failed start is told in a box.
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
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, parseArgs } from "node:util";
import { agentHandler, notLocal } from "../server/agent-http.js";
import { Agents } from "../server/agents.js";
import { alone, markOf } from "../server/alone.js";
import { Files } from "../server/files.js";
import { foldersHandler } from "../server/folders-http.js";
import { givenHandler } from "../server/given-http.js";
import { templatesHandler } from "../server/templates-http.js";
import { foreign, serve } from "../server/http.js";
import { mediaHandler } from "../server/media-http.js";
import { modelsHandler } from "../server/models-http.js";
import { Outside } from "../server/outside.js";
import { projectsHandler } from "../server/projects-http.js";
import { elsewhereHandler } from "../server/elsewhere-http.js";
import { olderHandler } from "../server/older-http.js";
import { startRooms } from "../server/server.js";
import { soundsHandler } from "../server/sounds-http.js";
import { briefHandler } from "../server/brief-http.js";
import { scriptHandler } from "../server/script-http.js";
import { versionsHandler } from "../server/versions-http.js";
import { filmsHandler } from "../server/films.js";
import { clearHidden } from "../server/hidden.js";
import { Encodes, encodesHandler } from "../server/encode/encode.js";
import { cardHere } from "../server/small.js";
import { matteHandler } from "../server/matte-http.js";
import { setupHandler } from "../server/setup-http.js";
import { speakHandler } from "../server/speak-http.js";
import { voiceHandler } from "../server/voice-http.js";
import { extensionHandler } from "./extension.js";
import { pagesHandler } from "./pages.js";
import { dataFolder, lastPort, NAME, PORTS, running } from "./place.js";
import { Tools, toolsHandler, usePaths } from "./tools.js";
import { showIcon, showTrouble } from "./tray.js";
import { Updates } from "./updates.js";
import { busyBy, goingHandler, holdsOf, updatesHandler } from "./updates-http.js";

const windows = process.platform === "win32";
/** Without an icon nobody can stop it: it ends by itself when nobody was connected for so long, in milliseconds. */
const IDLE = 30 * 60 * 1000;
const blood = fileURLToPath(new URL("../", import.meta.url)).replace(/[\\/]+$/, "");

/** How long an end may take, in milliseconds. */
const END = 10000;
/** The starter that waits for this program starts the editor again when it ends with this (starter.js). */
const AGAIN = 75;

/** How long a start waits for another one that has the same data and does not answer yet, or is ending, in milliseconds. */
const PATIENCE = 20000;

/** Takes the projects in `root` for this start: `{ guard }`, or `{ at }` of the copy that has them. */
async function take(data, root, mark, patience) {
	for (const until = Date.now() + patience; ; ) {
		const other = await running(data, mark);
		if (other) return { at: other.at };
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
	// A full disk is no reason to end.
	out.on("error", () => {});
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
	const last = lastPort(data);
	return PORTS.includes(last) ? [last, ...PORTS.filter((port) => port !== last)] : PORTS;
}

/**
 * Starts the editor with its data in `data`. Answers `{ at, stop() }`, or `{ at, there: true }` when it runs already.
 * `modules` are the built modules; `program` is the folder of this program. `patience`: how long it waits for a copy
 * with the same data that does not answer. `tools` are the programs of others (tools.js), `updates` newer versions of this
 * one (updates.js), null where the editor is no packed one; `change(id)` ends this one, and the starter starts the version `id`.
 */
export async function start({ data, tools = new Tools({ data }), updates = Updates.of({ data }), change = () => {}, port: asked, patience = PATIENCE, program = blood, modules = { core: join(program, "core.wasm"), reel: join(program, "reel.wasm"), editor: join(program, "web", "editor.wasm") }, packages = join(program, "node_modules") }) {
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
	agents.explain = (why) => tools.explain(why);
	const alive = async (request, response) => {
		if (request.url !== "/alive" || notLocal(request)) return false;
		response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
		response.end(JSON.stringify({ editor: NAME, mark, process: process.pid }));
		return true;
	};
	const models = modelsHandler({ root });
	const matte = matteHandler(agents);
	const encodes = new Encodes({ card: cardHere });
	const upgrades = [encodesHandler(encodes, { may: (request) => !notLocal(request) && !foreign(request), say: console.log })];
	const requests = busyBy();
	const holds = holdsOf();
	const offers = !!updates?.source;
	/** What the server does now that its end would cut off. Small copies and tools are made anew the next time. */
	const goesOn = () => [...requests.now(), ...agents.under, ...(matte.busy() ? ["cutout"] : []), ...(agents.films.busy ? ["export"] : [])];
	const changing = offers && updatesHandler({
		updates,
		rooms,
		holds,
		change,
		busy: () => [...goesOn(), ...(tools.busy ? ["file"] : [])],
		// The copy that is being made is made, and no other one begins.
		rest: () => agents.small.pause(5, { cut: false }),
	});
	const also = [
		alive,
		goingHandler({ holds, goesOn: () => goesOn().filter((what) => what !== "small") }),
		...(offers ? [changing] : []),
		...requests.through([mediaHandler(agents), foldersHandler(agents), versionsHandler(agents), scriptHandler(agents), briefHandler(agents), projectsHandler(agents, { app: program, data }), olderHandler(agents), elsewhereHandler(agents), soundsHandler(agents), givenHandler(agents), templatesHandler(agents), voiceHandler(agents), speakHandler(agents), setupHandler(agents), filmsHandler(agents), matte, models, toolsHandler(tools), extensionHandler({ mark }), agentHandler(agents), pagesHandler(agents, { program, packages, offers, hears: true })]),
	];
	const letGo = async () => {
		if (offers) changing.close();
		await agents.finish();
		await agents.close();
		await models.close();
		await matte.close();
		await encodes.close();
		await rooms.close();
		await guard.letGo();
	};
	for (const port of portsOf(data, asked)) {
		try {
			const web = await serve(rooms, { port, also, upgrades });
			writeFileSync(join(data, "port"), String(web.port));
			tools.at = web.at;
			agents.films.at = web.at;
			// What an export left that was going on when the editor ended hard.
			clearHidden().catch((error) => console.log(`Old browsers of exports stay: ${error.message}`));
			// What the person agreed to before; without a word of theirs nothing is fetched.
			tools.start().catch((error) => console.log(`The tools could not be fetched: ${error.message}`));
			updates?.start();
			return {
				at: web.at,
				server: web.server,
				updates,
				async stop() {
					await updates?.close();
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

/** Ends `end()` when nobody was connected for `after` milliseconds. What a laptop sleeps through does not count: its pages come back. */
function endWhenIdle(server, end, after = IDLE, every = 60000) {
	let idle = 0;
	const look = setInterval(() => {
		server.getConnections((error, count) => {
			idle = error || count ? 0 : idle + every;
			if (idle >= after) end();
		});
	}, every);
	look.unref();
}

async function main() {
	const { values } = parseArgs({ options: { data: { type: "string" }, port: { type: "string" }, icon: { type: "boolean" } } });
	// Started by its file there is no window to say anything in, though Windows gives it one that nobody sees.
	const hidden = windows && values.icon;
	// A version that starts for the first time: when it can't, the starter takes the one before, and nobody reads why.
	const watched = !!process.env.BOPCUT_NEXT_WATCHED;
	const data = dataFolder(values.data);
	const log = join(data, "log.txt");
	try {
		mkdirSync(data, { recursive: true });
		keepLog(log);
		usePaths(data);
		let ending = false;
		const change = async (id) => {
			if (ending) return;
			ending = true;
			console.log(`Changing to version ${id}.`);
			// It is written down already (updates-http.js), so the other one starts whatever happens to the end of this one.
			await Promise.race([editor.stop(), new Promise((done) => setTimeout(done, END))]).catch((error) => console.error(`It did not end well: ${error.message}`));
			if (process.env.BOPCUT_NEXT_STAYS) process.exit(AGAIN);
			const [node, starter] = editor.updates.starter;
			spawn(node, [starter, ...process.argv.slice(2).filter((one) => one !== "--icon")], { detached: true, windowsHide: true, stdio: "ignore", env: { ...process.env, BOPCUT_NEXT_AGAIN: "1" } }).unref();
			process.exit(0);
		};
		const editor = await start({ data, port: values.port, change });
		console.log(`${editor.there ? "It runs already" : "The editor is"} at ${editor.at}/`);
		// After an update the pages are open already, and come back by themselves.
		if (!process.env.BOPCUT_NEXT_AGAIN) openBrowser(`${editor.at}/`);
		if (editor.there) return;
		const end = async () => {
			if (ending) return;
			ending = true;
			console.log("Stopping.");
			// What hangs does not keep the program: every step is on the disk since it was answered.
			setTimeout(() => process.exit(1), END).unref();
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
	} catch (error) {
		console.error(error.stack ?? String(error));
		if (hidden && !watched) await showTrouble(`${error.message}\n\n${log}`);
		process.exit(1);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
