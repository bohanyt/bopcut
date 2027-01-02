// The brief of a project, for the pages of this same server on this computer (brief.js has its rules).
//
//   GET {prefix}/{project}    { ok: true, goal, sources, updated }
//   PUT {prefix}/{project}    { goal, sources, base, began } keeps it and answers what is there now. "other": true when
//                             the goal was changed elsewhere meanwhile: that one stays, and the person chooses
//
// When it changes, all who listen to the project hear { "e": "brief" }.
import { notLocal } from "./agent-http.js";
import { addedBy, cleaned, savedBy, told } from "./brief.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** The brief of a project; an empty one when there is none. */
export const briefOf = (agents, project) => cleaned(agents.outside.kept(project, "brief"));

export const hasBrief = (agents, project) => {
	const { goal, sources } = briefOf(agents, project);
	return !!goal.trim() || sources.length > 0;
};

function keep(agents, project, brief) {
	agents.outside.setKept(project, "brief", brief);
	agents.rooms.tell?.(project, { e: "brief" });
}

/** `brief.read` and `brief.add` of an agent. */
export function briefFor(agents, project, name, { sources }) {
	const stored = briefOf(agents, project);
	if (name === "brief.read") return { ok: true, do: name, got: { goal: stored.goal, sources: stored.sources }, text: told(stored) };
	const { brief, added } = addedBy(stored, sources);
	keep(agents, project, brief);
	return { ok: true, do: name, got: { added }, text: `${added} added. The person sees ${added === 1 ? "it" : "them"} under AI, Brief.` };
}

/** Answers a function `(request, response)` that answers true when the request was for a brief. */
export function briefHandler(agents, { prefix = "/brief" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (!pathname.startsWith(`${base}/`)) return false;
		try {
			const project = decodeURIComponent(pathname.slice(base.length + 1));
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (!(await agents.rooms.list()).includes(project)) refuse(response, 404, "gone", "There is no such project.");
			else if (request.method === "GET") say(response, 200, { ok: true, ...briefOf(agents, project) });
			else if (request.method !== "PUT") refuse(response, 405, "call", "Send GET, PUT.", { allow: "GET, PUT" });
			// What is written here counts as the person's own words: a browser always says which page it is.
			else if (!request.headers.origin) refuse(response, 403, "call", 'Only the person writes here, in the editor. An AI adds sources with {"do":"brief.add"}.');
			else if (await agents.rooms.isNewer(project)) refuse(response, 422, "call", "Only the version of the editor that wrote this project changes it.");
			else {
				const wish = await messageOf(request, response);
				// Read and written in one breath: an agent may add to it at the same time.
				const { brief, other } = savedBy(briefOf(agents, project), wish);
				keep(agents, project, brief);
				say(response, 200, { ok: true, ...brief, ...(other && { other }) });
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
