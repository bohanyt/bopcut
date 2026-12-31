// The script of a project, for the pages of this same server on this computer: a text with a line for each thing that is said.
//
//   GET {prefix}/{project}    { ok: true, text }, with an ETag; 304 when the caller has it. `text` is null without a script
//   PUT {prefix}/{project}    { "text" } keeps it. With If-Match only while it is the text the caller began from: else 412
//                             with the text that is there now
//
// It is kept beside the project (kept/script.json), so that it goes along with a project that is saved as a file. When it
// changes, all who listen to the project hear { "e": "script" }.

import { createHash } from "node:crypto";
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** A script is no book. */
export const LONGEST_SCRIPT = 200_000;

const markOf = (text) => `"${text === null ? "none" : createHash("sha256").update(text).digest("hex").slice(0, 16)}"`;

/** The script of a project, or null. */
export const scriptOf = (agents, project) => {
	const { text } = agents.outside.kept(project, "script") ?? {};
	return typeof text === "string" && text.trim() ? text : null;
};

/** Keeps a script, and tells the pages. */
export function keepScript(agents, project, text) {
	agents.outside.setKept(project, "script", { text });
	agents.rooms.tell?.(project, { e: "script" });
}

/** Answers a function `(request, response)` that answers true when the request was for a script. */
export function scriptHandler(agents, { prefix = "/script" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (!pathname.startsWith(`${base}/`)) return false;
		try {
			const project = decodeURIComponent(pathname.slice(base.length + 1));
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (!(await agents.rooms.list()).includes(project)) refuse(response, 404, "gone", "There is no such project.");
			else if (request.method === "GET") {
				const text = scriptOf(agents, project);
				const etag = markOf(text);
				if (request.headers["if-none-match"] === etag) response.writeHead(304, { etag, "cache-control": "no-cache" }).end();
				else say(response, 200, { ok: true, text }, { etag });
			} else if (request.method !== "PUT") refuse(response, 405, "call", "Send GET, PUT.", { allow: "GET, PUT" });
			else {
				const { text } = await messageOf(request, response);
				if (typeof text !== "string" || text.length > LONGEST_SCRIPT) return refuse(response, 400, "call", `"text" is a text of at most ${LONGEST_SCRIPT} letters.`), true;
				const now = scriptOf(agents, project);
				const began = request.headers["if-match"];
				if (began && began !== markOf(now)) return say(response, 412, { ok: false, kind: "changed", why: "The script was changed meanwhile.", text: now }, { etag: markOf(now) }), true;
				keepScript(agents, project, text);
				say(response, 200, { ok: true }, { etag: markOf(scriptOf(agents, project)) });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error?.name === "Refusal") refuse(response, error.status ?? 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
