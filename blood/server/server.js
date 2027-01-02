// The server's side of a project's steps. A server that already runs mounts this; nothing here
// listens or runs by itself.
//
//   const rooms = await startRooms({ wasm, root });       // wasm: the bytes of core.wasm
//   const steps = handler(rooms);                         // (request, response) => was it for the steps
//   …on shutdown:  await rooms.close();
//
// An AI program outside reaches the projects through `Agents` (agents.js): four calls, over HTTP
// (`agentHandler`) and as a server of the Model Context Protocol (`mcp`). run.js starts all of it.
//
//   const agents = new Agents({ rooms });
//   const forAgents = agentHandler(agents);               // (request, response) => was it for the agents
//
// The pages read the files of a project's bin, whole or in parts, through `mediaHandler`
// (media-http.js):
//
//   const media = mediaHandler(agents);                   // (request, response) => was it for a file
//   const folders = foldersHandler(agents);               // the folders the person opens (folders-http.js)
//   const versions = versionsHandler(agents);             // the earlier versions of a project (versions-http.js)
//   const projects = projectsHandler(agents);             // a project as one file, what takes space (projects-http.js)
//   const older = olderHandler(agents);                   // those of the editor before this one (older-http.js)
//   const elsewhere = elsewhereHandler(agents);           // files on another disk, and copying them here (elsewhere-http.js)
//   const sounds = soundsHandler(agents);                 // hearing a found sound first (sounds-http.js)
//   const given = givenHandler(agents);                   // what a message needs from outside (given-http.js)
//   const voice = voiceHandler(agents);                   // the sound of a file for the speech model (voice-http.js)
//   const speak = speakHandler(agents);                   // who reads a text aloud or hears a recording, and the keys (speak-http.js)
//   const setup = setupHandler(agents);                   // the browser whose logins fetch videos (setup-http.js)
//   const matte = matteHandler(agents);                   // people cut out by the person's own program (matte-http.js)
//   const models = modelsHandler({ root });               // the speech models themselves (models-http.js)
//
// Other code in the server that changes a project takes a seat like any writer:
//
//   const seat = new Seat({ host: rooms.writerHost(), link: directLink(rooms, id), writer: "tool-1", mode: "strict" });
//   await seat.join();

import { Host } from "../web/host/host.js";
import { compile } from "../web/host/module.js";
import { Rooms } from "./room.js";

/** The name of a module's build, as `compile` of web/host/module.js gives it: the SHA-256 of its bytes. */
export async function hashOf(bytes) {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export { whyNotWritten } from "./disk.js";
export { agentHandler } from "./agent-http.js";
export { Agents } from "./agents.js";
export { factsOf, ffprobe, Files } from "./files.js";
export { Outside } from "./outside.js";
export { loadWants, Wants, wantsOf } from "./wants.js";
export { Guides, loadGuides } from "./guides.js";
export { handler, serve, upgrader } from "./http.js";
export { directLink, httpLink } from "./link.js";
export { Links } from "./links.js";
export { matteHandler } from "./matte-http.js";
export { mediaHandler } from "./media-http.js";
export { givenHandler } from "./given-http.js";
export { templatesHandler } from "./templates-http.js";
export { modelOf } from "./model-file.js";
export { modelsHandler } from "./models-http.js";
export { Versions } from "./versions.js";
export { briefHandler } from "./brief-http.js";
export { scriptHandler } from "./script-http.js";
export { versionsHandler } from "./versions-http.js";
export { voiceHandler } from "./voice-http.js";
export { projectsHandler } from "./projects-http.js";
export { elsewhereHandler } from "./elsewhere-http.js";
export { olderHandler } from "./older-http.js";
export { cardHere, Small } from "./small.js";
export { Encodes, encodesHandler } from "./encode/encode.js";
export { OwnFonts } from "./fonts.js";
export { Sounds } from "./sounds.js";
export { soundsHandler } from "./sounds-http.js";
export { Speaker } from "./speak.js";
export { setupHandler } from "./setup-http.js";
export { speakHandler } from "./speak-http.js";
export { chooseFolder, foldersHandler } from "./folders-http.js";
export { Lock, thisProcess } from "./lock.js";
export { mcp, remote, stdio } from "./mcp.js";
export { Room, Rooms } from "./room.js";
export { Seat } from "./seat.js";
export { adoptProject, makeProject, originalChanged, Refusal, Store } from "./store.js";

/**
 * The open projects of a server whose folders are under `root`, each in a module of its own made
 * from `wasm`. `with`: the bytes of other modules that have `wasm`'s rules in them, as the interface
 * module of the pages: their writers are let in too. The other options are those of `Rooms`.
 */
export async function startRooms({ wasm, root, with: others = [], ...options }) {
	const compiled = await compile(wasm);
	const rooms = new Rooms({
		root,
		build: compiled.hash,
		builds: await Promise.all(others.map(hashOf)),
		// The log's journal is cut by its saves, not by a count of calls.
		makeHost: () => new Host(compiled, { checkpointAfter: 0 }),
		...options,
	});
	/** A host for a writer that lives in the server, as an agent's seat. */
	rooms.writerHost = () => new Host(compiled);
	return rooms;
}
