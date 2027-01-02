// The server of the steps for the checks: the real one (server/server.js) on the module of `core`,
// with its projects in a folder that goes when the checks end. It can be stopped and started, as a
// server that is updated or fell over is.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Host } from "../../web/host/host.js";
import { toText } from "../../web/host/message.js";
import { compile } from "../../web/host/module.js";
import { ffprobe } from "../../server/files.js";
import { Films, filmsHandler, ownBrowser } from "../../server/films.js";
import { fakeGoogle } from "../../server/tests/fake-google-fonts.mjs";
import { fakeVoices, servicesAt } from "../../server/tests/fake-voices.mjs";
import { wav } from "./sounds.mjs";
import {
	agentHandler,
	Agents,
	cardHere,
	elsewhereHandler,
	Encodes,
	encodesHandler,
	Files,
	foldersHandler,
	givenHandler,
	templatesHandler,
	handler,
	httpLink,
	Links,
	makeProject,
	mediaHandler,
	Outside,
	OwnFonts,
	projectsHandler,
	briefHandler,
	scriptHandler,
	Seat,
	Speaker,
	setupHandler,
	speakHandler,
	startRooms,
	upgrader,
	versionsHandler,
} from "../../server/server.js";

const PREFIX = "/steps";
/** Stands in for the program that fetches from links: no site is asked. */
const FETCHES = [process.execPath, fileURLToPath(new URL("../../server/tests/fake-ytdlp.mjs", import.meta.url))];
const encoder = new TextEncoder();

/** Stands in for the work of server/separate.js, which needs FFmpeg: two silent files. The first time it takes so long that it is stopped. */
let separations = 0;
async function separate(_, { from, until, voice, background }, { signal, told }) {
	const each = ++separations === 1 ? 6000 : 100;
	for (let share = 0; share < 1; share += 0.1) {
		told({ part: share });
		await new Promise((next) => {
			const timer = setTimeout(next, each);
			signal.addEventListener("abort", () => (clearTimeout(timer), next()), { once: true });
		});
		if (signal.aborted) throw Error("stopped");
	}
	for (const path of [voice, background]) fs.writeFileSync(path, wav(until - from, () => 0));
	return { by: "words" };
}

/** What a file is, also where there is no ffprobe: a sound that `wav` made says it at its beginning. */
async function probe(path) {
	if (!/\.wav$/i.test(path)) return ffprobe(path);
	const head = fs.readFileSync(path);
	return { kind: "audio", duration: Math.round((head.readUInt32LE(40) / head.readUInt32LE(28)) * 1000) / 1000, audio: 1 };
}

/** `wasm` is the file of the module of `core`. */
export async function startSteps(wasm) {
	const bytes = fs.readFileSync(wasm);
	const compiled = await compile(bytes);
	const root = fs
		.mkdtempSync(path.join(os.tmpdir(), "steps-"))
		.replaceAll("\\", "/");
	// A slow link takes six seconds, so that there is time to stop it.
	Object.assign(process.env, { FAKE_CALLS: `${root}/calls.txt`, FAKE_STEP: "60" });
	const google = await fakeGoogle();
	let rooms = await startRooms({ wasm: bytes, root });
	let take = handler(rooms, { prefix: PREFIX });
	let address = "";
	const seats = [];
	/** The encoder of a graphics card: none on most machines of the checks, or what `cardBy` puts there. */
	let encodes = new Encodes({ card: cardHere });
	let encodesUpgrade = encodesHandler(encodes, { may: () => true });
	let agents = null;
	/** Who answers for the files, and for what a message wants from outside. */
	let others = [];
	/** Who answers the programs that speak the Model Context Protocol. */
	let programs = null;
	const opened = [];
	/** Folders beside the root, which no project sees before a person opens them. */
	const apart = [];
	/** What the window to choose a folder answers. */
	let chosen = null;
	const outside = () => {
		const kept = new Outside({ root });
		// No real service is asked, and the keys are made up.
		// A browser of its own makes what an agent exports, drawing as the one of the checks does.
		const films = new Films({ root, tell: (project, head) => rooms.tell(project, head), browser: ownBrowser().concat("--no-sandbox", (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)) });
		films.at = address.slice(0, -PREFIX.length);
		const speaker = new Speaker({ root, command: [], voiceModel: "", wordsModel: "", fetch: fakeVoices({ slow: 300 }).fetch, services: servicesAt("http://127.0.0.1:9") });
		agents = new Agents({ rooms, speaker, films, fonts: new OwnFonts({ root, sites: google.sites, anywhere: true }), outside: kept, tools: { cutout: true }, separate, links: new Links({ root, command: FETCHES }), files: new Files({ root, outside: kept, folders: [root], probe }) });
		// The project's own folder is open for `fill`, and is not shown.
		const { files } = agents;
		const shown = {
			folders: opened,
			look: (path) => files.look(path),
			async open(path) {
				opened.push(await files.open(path));
				return opened.at(-1);
			},
			async shut(path) {
				await files.shut(path);
				opened.splice(opened.indexOf(path), 1);
			},
		};
		programs = agentHandler(agents);
		others = [mediaHandler(agents), givenHandler(agents), templatesHandler(agents), filmsHandler(agents), foldersHandler({ files: shown }, { choose: async () => chosen }), versionsHandler(agents), projectsHandler(agents), scriptHandler(agents), briefHandler(agents), speakHandler(agents), elsewhereHandler(agents), setupHandler(agents)];
	};
	outside();
	const put = (files) => {
		for (const [at, bytes] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(`${chosen}/${at}`), { recursive: true });
			fs.writeFileSync(`${chosen}/${at}`, bytes);
		}
	};
	/** The connections of who listens or sends, to cut them when the server stops. */
	const sockets = new Set();
	const known = (socket) => {
		if (sockets.has(socket)) return;
		sockets.add(socket);
		socket.once("close", () => sockets.delete(socket));
	};
	return {
		root,
		/** What stands in for Google Fonts: `families` is empty at first, `asked` has what it was asked. */
		google,
		/** Where the steps are. lib/server.mjs gives the address it serves at. */
		at(base) {
			address = `${base.replace(/\/+$/, "")}${PREFIX}`;
			agents.films.at = address.slice(0, -PREFIX.length);
		},
		address: () => address,
		/** For lib/server.mjs. While the server is stopped, who asks is cut off. */
		handle(request, response) {
			const { pathname } = new URL(request.url, "http://localhost");
			const other = ["/media/", "/given/", "/templates", "/films/", "/folders", "/versions/", "/projects", "/script/", "/brief/", "/speak", "/elsewhere"].findIndex((start) => pathname.startsWith(start));
			if (other >= 0 && take) return others[other](request, response);
			if (pathname === "/agent/mcp" && take) return programs(request, response);
			// The header of the page hears of no program with an AI.
			if (pathname === "/agent/at" && take) return programs(request, response);
			if (pathname === "/agent/now") {
				response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, ai: null, work: null, now: Date.now() }));
				return true;
			}
			if (pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`))
				return false;
			if (!take) {
				request.socket.destroy();
				return true;
			}
			known(request.socket);
			return take(request, response);
		},
		/** The same for who asks for a socket, as the pages do to listen. */
		upgrade(request, socket) {
			if (!take) return socket.destroy();
			known(socket);
			if (!encodesUpgrade(request, socket)) upgrader(rooms, { prefix: PREFIX })(request, socket);
		},
		/** What is kept outside the texts of the projects (server/outside.js). */
		outside: () => agents.outside,
		/** A new project of the server with this text. */
		make: (id, text) => makeProject(`${root}/${id}`, encoder.encode(text)),
		/** The FFmpeg that encodes for an export as if the computer had a graphics card for it (check/encode/card.mjs). Answers how many run. */
		cardBy(ffmpeg) {
			const mine = (encodes = new Encodes({ card: () => cardHere({ ffmpeg }), ffmpeg: () => ffmpeg }));
			encodesUpgrade = encodesHandler(mine, { may: () => true });
			return () => mine.count;
		},
		/** The browser that makes what an agent exports, or none with `[]`: then an open page does. */
		filmedBy(browser) {
			agents.films.browser = browser;
		},
		/** A program that calls itself `name` and comes over the protocol. Answers `(id, ops)`, which does `ops` in one call and answers what the program reads. */
		async program(name) {
			const call = await this.tools(name);
			return async (id, ops) => {
				const { text, isError } = await call("do", { project: id, ops });
				if (isError) throw Error(text.slice(0, 2000));
				return text;
			};
		},
		/** The same with all it can call: `(tool, arguments)` answers `{ text, pictures, isError }`, as the program gets them. */
		async tools(name) {
			let session = "";
			let calls = 0;
			const ask = async (method, params) => {
				const answer = await fetch(`${address.slice(0, -PREFIX.length)}/agent/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method, params }) });
				session ||= answer.headers.get("mcp-session-id") ?? "";
				const { result, error } = await answer.json();
				if (error) throw Error(`${method}: ${error.message}`);
				return result;
			};
			await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name, version: "1" } });
			return async (tool, given) => {
				const { content, isError = false } = await ask("tools/call", { name: tool, arguments: given });
				return { text: content.map(({ text = "" }) => text).join("\n"), pictures: content.filter(({ type }) => type === "image").map(({ data }) => Buffer.from(data, "base64")), isError };
			};
		},
		/** What an agent does with its tool "do". Fails with what it is told when that is no. */
		async edit(id, ops, label) {
			const answer = await agents.tool("do", { project: id, ops, label });
			if (!answer.ok) throw Error(answer.text ?? answer.why);
			return answer;
		},
		/** What an agent is told by its tool "read" of the open scene, or of `scene`: `{ clips, duration, text }`. */
		async read(id, scene) {
			const answer = await agents.tool("read", { project: id, ...(scene && { scene }) });
			if (!answer.ok) throw Error(answer.why);
			return answer;
		},
		/**
		 * Puts files into the bin of a project: `{ id, name, kind, duration, bytes }`, or no bytes for one that is gone.
		 * `kept` is what else the bin knows of it, as `{ path, bytes }`, its length.
		 */
		fill(id, files) {
			const bin = files.map(({ bytes, words, kept, ...file }) => {
				const at = `${root}/${id}-${file.name}`;
				if (bytes) fs.writeFileSync(at, bytes);
				if (words) agents.outside.setWords(id, file.id, words);
				return { ...file, ...(words && { words: words.length }), path: at, ...kept };
			});
			agents.outside.setKept(id, "media", { files: bin });
		},
		/** A folder with these files, as `{ "path in it": bytes }`: the one the person will choose. */
		footage(name, files) {
			chosen = `${root}/${name}`;
			put(files);
		},
		/** The same in a place where nothing is looked for before the person opened it. */
		away(name, files) {
			apart.push(fs.mkdtempSync(path.join(os.tmpdir(), "away-")).replaceAll("\\", "/"));
			chosen = `${apart.at(-1)}/${name}`;
			put(files);
		},
		/** The text of a project as it is on the disk. */
		stored: (id) => fs.readFileSync(`${root}/${id}/project.json`, "utf8"),
		async stop() {
			take = null;
			for (const socket of sockets) socket.destroy();
			agents.close();
			await rooms.close();
			rooms = null;
		},
		async start() {
			rooms = await startRooms({ wasm: bytes, root });
			outside();
			take = handler(rooms, { prefix: PREFIX });
		},
		/**
		 * A writer that is no page: an agent, with the operations of blood/agent. It reaches the
		 * server over HTTP like a page. `seat.tells` holds what it was told.
		 */
		async agent(id, writer) {
			const tells = [];
			const seat = new Seat({
				host: new Host(compiled),
				link: httpLink(address, id),
				writer,
				mode: "strict",
				onTell: (told) => tells.push(told),
			});
			seat.tells = tells;
			seat.text = () => toText(seat.host.save({ length: true }).text);
			seats.push(seat);
			await seat.join();
			return seat;
		},
		async close() {
			for (const seat of seats) seat.leave();
			if (take) agents.close();
			await encodes.close();
			await rooms?.close();
			google.close();
			for (const folder of [root, ...apart]) fs.rmSync(folder, { recursive: true, force: true });
		},
	};
}
