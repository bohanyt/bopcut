#!/usr/bin/env node
// Starts the server of the steps, with the agents' way in:
//
//   node server/run.js --root FOLDER --wasm core.wasm [--port 3127] [--folder FOOTAGE]... [--with MODULE]...
//       The projects in FOLDER (made when it is not there), for this computer only:
//         http://127.0.0.1:3127/steps   the steps, for the editor's pages (http.js)
//         http://127.0.0.1:3127/media   the files of a project's bin, for the pages (media-http.js)
//         http://127.0.0.1:3127/folders the folders the person opens (folders-http.js)
//         http://127.0.0.1:3127/versions the earlier versions of a project (versions-http.js)
//         http://127.0.0.1:3127/projects a project as one file, what takes space (projects-http.js)
//         http://127.0.0.1:3127/given   what a message needs from outside (given-http.js)
//         http://127.0.0.1:3127/speak   who reads a text aloud, and who hears the words of a recording (speak-http.js)
//         http://127.0.0.1:3127/setup   the browser whose logins fetch videos (setup-http.js)
//         ws://127.0.0.1:3127/encode    the pictures of an export, for an encoder of the graphics card (encode/encode.js)
//         http://127.0.0.1:3127/agent   the agents' calls (agent-http.js), /agent/mcp for the protocol
//
//   node server/run.js mcp --url http://127.0.0.1:3127 [--agent NAME]
//       A server of the Model Context Protocol over this process's input and output, for a chat
//       program that starts its servers itself. It passes every call on to the server that runs.
//
//   node server/run.js mcp --root FOLDER --wasm core.wasm
//       The same with the projects in this process, and no port. Only while no other server has
//       FOLDER: a folder has one server (alone.js).
//
// `--wasm` is the editor's module, `core.wasm`. Without it, the one beside this file is taken.
// `--folder` opens a folder of files (footage, music, pictures): only files in an opened folder can
// be brought into a project. It can be given more than once.
// `--with` names another module that has the editor's module in it, as the interface module of the
// pages: a page that runs it may send steps. Without it only a page with `--wasm` itself may.

import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentHandler } from "./agent-http.js";
import { Agents } from "./agents.js";
import { alone } from "./alone.js";
import { Files } from "./files.js";
import { Outside } from "./outside.js";
import { foldersHandler } from "./folders-http.js";
import { givenHandler } from "./given-http.js";
import { templatesHandler } from "./templates-http.js";
import { foreign, notLocal, serve } from "./http.js";
import { mcp, remote, stdio } from "./mcp.js";
import { mediaHandler } from "./media-http.js";
import { modelsHandler } from "./models-http.js";
import { projectsHandler } from "./projects-http.js";
import { elsewhereHandler } from "./elsewhere-http.js";
import { olderHandler } from "./older-http.js";
import { soundsHandler } from "./sounds-http.js";
import { setupHandler } from "./setup-http.js";
import { speakHandler } from "./speak-http.js";
import { startRooms } from "./server.js";
import { briefHandler } from "./brief-http.js";
import { scriptHandler } from "./script-http.js";
import { versionsHandler } from "./versions-http.js";
import { Encodes, encodesHandler } from "./encode/encode.js";
import { cardHere } from "./small.js";
import { matteHandler } from "./matte-http.js";
import { voiceHandler } from "./voice-http.js";

const USAGE = `node server/run.js --root FOLDER --wasm core.wasm [--port 3127] [--folder FOOTAGE]... [--with MODULE]...
node server/run.js mcp --url http://127.0.0.1:3127 [--agent NAME]
node server/run.js mcp --root FOLDER --wasm core.wasm [--folder FOOTAGE]...`;

function options(words) {
	const out = { _: [], folders: [], with: [] };
	const put = (name, value) => {
		if (name === "folder") out.folders.push(value);
		else if (name === "with") out.with.push(value);
		else out[name] = value;
	};
	for (let i = 0; i < words.length; i += 1) {
		const word = words[i];
		if (!word.startsWith("--")) out._.push(word);
		else if (word.includes("=")) put(word.slice(2, word.indexOf("=")), word.slice(word.indexOf("=") + 1));
		else {
			put(word.slice(2), words[i + 1] ?? "");
			i += 1;
		}
	}
	return out;
}

function stop(why) {
	console.error(why);
	process.exit(2);
}

async function rooms(asked) {
	if (!asked.root) stop(`--root is missing: the folder of the projects.\n${USAGE}`);
	const beside = fileURLToPath(new URL("./core.wasm", import.meta.url));
	const module = asked.wasm || (existsSync(beside) ? beside : "");
	if (!module) stop(`--wasm is missing: the editor's module, core.wasm.\n${USAGE}`);
	await mkdir(asked.root, { recursive: true });
	const others = [];
	for (const path of asked.with) {
		if (!existsSync(path)) stop(`--with: there is no file "${path}".`);
		others.push(await readFile(path));
	}
	const guard = await alone(asked.root);
	if (!guard) stop(`Another server has the projects in ${asked.root}.`);
	return startRooms({ wasm: await readFile(module), root: resolve(asked.root).replaceAll("\\", "/"), with: others, owner: guard.owner });
}

/** The module that tells what a scene shows at a moment, when it lies beside this file as core.wasm may. */
const REEL = fileURLToPath(new URL("./reel.wasm", import.meta.url));

/** The agents of the open projects, with the folders of files that were opened. */
function agentsOf(open, folders) {
	const outside = new Outside({ root: open.root });
	return new Agents({ rooms: open, outside, files: new Files({ root: open.root, outside, folders }), reel: existsSync(REEL) ? REEL : undefined });
}

const asked = options(process.argv.slice(2));
if (asked.help !== undefined || asked._[0] === "help") {
	console.log(USAGE);
} else if (asked._[0] === "mcp") {
	// The output is the protocol's alone: everything else goes to the error stream.
	const open = asked.url ? null : await rooms(asked);
	const agents = open ? agentsOf(open, asked.folders) : null;
	await stdio(mcp(agents ?? remote(asked.url)), { who: asked.agent || "agent" });
	await agents?.close();
	await open?.close();
	process.exit(0);
} else if (asked._.length) {
	stop(`There is no "${asked._[0]}".\n${USAGE}`);
} else {
	const open = await rooms(asked);
	const agents = agentsOf(open, asked.folders);
	const port = Number(asked.port ?? 3127);
	if (!Number.isInteger(port) || port < 0 || port > 65535) stop("--port is a number from 0 to 65535.");
	const models = modelsHandler({ root: open.root });
	const matte = matteHandler(agents);
	const encodes = new Encodes({ card: cardHere });
	const upgrades = [encodesHandler(encodes, { may: (request) => !notLocal(request) && !foreign(request), say: console.log })];
	const web = await serve(open, { port, upgrades, also: [mediaHandler(agents), foldersHandler(agents), versionsHandler(agents), scriptHandler(agents), briefHandler(agents), projectsHandler(agents), olderHandler(agents), elsewhereHandler(agents), soundsHandler(agents), givenHandler(agents), templatesHandler(agents), voiceHandler(agents), speakHandler(agents), setupHandler(agents), matte, models, agentHandler(agents)] }).catch((error) =>
		stop(error.code === "EADDRINUSE" ? `Port ${port} is taken. Name another one with --port.` : `The server did not start: ${error.message}`),
	);
	console.log(`steps   ${web.url}`);
	console.log(`media   ${web.at}/media`);
	console.log(`agents  ${web.at}/agent`);
	let ending = false;
	const end = async () => {
		if (ending) return;
		ending = true;
		await agents.finish();
		await agents.close();
		await models.close();
		await matte.close();
		await encodes.close();
		await web.close();
		await open.close();
		process.exit(0);
	};
	process.on("SIGINT", end);
	process.on("SIGTERM", end);
}
