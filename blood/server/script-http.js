// The script of a project, for the pages of this same server on this computer: a text with a line for each thing that is said.
//
//   GET {prefix}/{project}    { ok: true, text, before }, with an ETag; 304 when the caller has it. `text` is null without a
//                             script; "before": true while there is one that an agent replaced
//   PUT {prefix}/{project}    { "text" } keeps it. With If-Match only while it is the text the caller began from: else 412
//                             with the text that is there now. { "back": true } changes it with the one from before.
//                             "codes": true: its lines got codes and nothing else, so it stays the text of who wrote it
//
// It is kept beside the project (kept/script.json), so that it goes along with a project that is saved as a file. When it
// changes, all who listen to the project hear { "e": "script" }.

import { createHash } from "node:crypto";
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** A script is no book. */
export const LONGEST_SCRIPT = 262_144;

const markOf = (text, before = null) => `"${before === null ? "" : "b"}${text === null ? "none" : createHash("sha256").update(text).digest("hex").slice(0, 16)}"`;

/** The script of a project, or null. */
export const scriptOf = (agents, project) => {
	const { text } = agents.outside.kept(project, "script") ?? {};
	return typeof text === "string" && text.trim() ? text : null;
};

/** The script and the other one that is kept with it, since an agent replaced it: `{ text, agent }`, `agent` when an agent wrote it. Null for none. */
function bothOf(agents, project) {
	const kept = agents.outside.kept(project, "script") ?? {};
	const one = (text, agent) => (typeof text === "string" && text.trim() ? { text, agent: agent === true } : null);
	return [one(kept.text, kept.agent), one(kept.before, kept.beforeAgent)];
}

/** Keeps both, and tells the pages. */
function keepBoth(agents, project, now, before) {
	const other = before && before.text !== now.text ? before : null;
	agents.outside.setKept(project, "script", { text: now.text, ...(now.agent && { agent: true }), ...(other && { before: other.text }), ...(other?.agent && { beforeAgent: true }) });
	agents.rooms.tell?.(project, { e: "script" });
}

/** An agent writes another script. What the person wrote last stays with it, also when the agent writes again. */
export function scriptByAgent(agents, project, text) {
	const [now, before] = bothOf(agents, project);
	if (now?.text === text) return;
	keepBoth(agents, project, { text, agent: true }, now?.agent && before && !before.agent ? before : now);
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
				const [now, before] = bothOf(agents, project);
				const text = now?.text ?? null;
				const etag = markOf(text, before);
				if (request.headers["if-none-match"] === etag) response.writeHead(304, { etag, "cache-control": "no-cache" }).end();
				else say(response, 200, { ok: true, text, before: before !== null }, { etag });
			} else if (request.method !== "PUT") refuse(response, 405, "call", "Send GET, PUT.", { allow: "GET, PUT" });
			// As with the brief.
			else if (!request.headers.origin) refuse(response, 403, "call", 'Only the person writes here, in the editor. An AI sends {"do":"script.set"}.');
			else if (await agents.rooms.isNewer(project)) refuse(response, 422, "call", "Only the version of the editor that wrote this project changes it.");
			else {
				const { text: given, back, codes } = await messageOf(request, response);
				const [old, before] = bothOf(agents, project);
				const now = old?.text ?? null;
				const text = back === true ? (before?.text ?? now ?? "") : given;
				if (typeof text !== "string" || text.length > LONGEST_SCRIPT) return refuse(response, 400, "call", `"text" is a text of at most ${LONGEST_SCRIPT} letters.`), true;
				const began = request.headers["if-match"];
				if (began && began !== markOf(now, before)) return say(response, 412, { ok: false, kind: "changed", why: "The script was changed meanwhile.", text: now, before: before !== null }, { etag: markOf(now, before) }), true;
				if (back === true && before) keepBoth(agents, project, before, old);
				// What the person changes in the text of an agent is theirs from then on, and the other one stays.
				else keepBoth(agents, project, { text, agent: !!old?.agent && (codes === true || old.text === text) }, before);
				const [kept, other] = bothOf(agents, project);
				say(response, 200, { ok: true, text: kept?.text ?? null, before: other !== null }, { etag: markOf(kept?.text ?? null, other) });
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
