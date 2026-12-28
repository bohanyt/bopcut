// The earlier versions of the projects over HTTP, for the pages of this same server on this computer.
//
//   GET  {prefix}/{project}        { ok: true, versions: [{ id, at, kind, label, seconds, clips, draft }] },
//                                  the newest first (versions.js)
//   GET  {prefix}/{project}/{id}   the text of one, as the project's file was then
//   POST {prefix}/{project}        {"kind":"saved","label":"Before the music"} keeps the project as it
//                                  is now: { ok: true, version, made }. `made` is false when the
//                                  newest version is the same already. `kind`: saved, export, restore
//
// A page brings one back itself, as a step of the person that undo takes back: it keeps the project
// as it is with "restore", gets the text, and sends it after the first line of `review.restore` with
// "person":true (review/README.md). It compares two the same way, with `review.compare`.
//
// What is kept is what the server has: a page waits for `seat.settled()` first. When the versions
// change, all who listen to the project hear { "e": "versions" }.

import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

const KINDS = ["saved", "export", "restore"];

/** Answers a function `(request, response)` that answers true when the request was for a version. */
export function versionsHandler(agents, { prefix = "/versions" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			const [project, id, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (more.length || id === "" || !(await agents.rooms.list()).includes(project)) refuse(response, 404, "gone", "There is no such project.");
			else if (request.method === "GET" && id === undefined) say(response, 200, { ok: true, versions: agents.versions.list(project) });
			else if (request.method === "GET") {
				const text = agents.versions.text(project, id);
				response.writeHead(200, { "content-type": "application/json", "content-length": text.length, "cache-control": "no-cache", "x-content-type-options": "nosniff" });
				response.end(text);
			} else if (request.method !== "POST" || id !== undefined) {
				const allow = id === undefined ? "GET, POST" : "GET";
				refuse(response, 405, "call", `Send ${allow}.`, { allow });
			} else {
				const { kind = "saved", label = "" } = await messageOf(request, response);
				if (!KINDS.includes(kind) || typeof label !== "string") return refuse(response, 400, "call", `"kind" is one of: ${KINDS.join(", ")}. "label" is a text.`), true;
				say(response, 200, { ok: true, ...(await agents.keepVersion(project, { kind, label })) });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error?.name === "Refusal") refuse(response, error.status ?? (error.kind === "gone" ? 404 : 422), error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
