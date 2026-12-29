// What a message needs from outside the project, for a page that sends it at its own seat. The step is
// then the person's: their undo takes it back.
//
//   POST {prefix}/{project}   {"do":"text.caption","clip":"take"}
//                             { ok: true, fields: { clip, words: […] }, after }: the message with what
//                             its package wants (wants.js), as an agent's message gets it. `after` is
//                             the text that follows the first line, when there is one. `notes` are lines
//                             for the person, when something is left out. `brought` are the ids of
//                             files that came into the project for it, with a template: the page
//                             takes them out again when its step comes to nothing. 422 with the
//                             reason when something is missing, as the words of a file. 202 with
//                             { ok: true, fetching: {…} } while it is being fetched: the page sends
//                             the same again
//   POST {prefix}/{project}   {"do":"text.save","got":{"library":{…}}}
//                             stores what the answer of the message gave back to be kept. The page
//                             sends it after the message, and asks again before the next one
//   POST {prefix}/{project}   {"do":"model.shot",…,"asked":{"needs":["curve"],…}}
//                             { ok: true, fields, notes }: the message answered that it needs something
//                             the page can't work out itself. `asked` is that answer. The page stores its
//                             steps first, and sends the message once more with `fields`. 202 as above.
//                             { ok: true, stopped: "It was stopped." } when somebody ended it, also for who
//                             asks for that with `"stop":true` in `asked`
//
//   POST {prefix}/{project}   {"do":"review.reject","note":"n1","back":true}
//                             { ok: true, edits: […] }: what takes back the edit of an agent that the
//                             note asks about, for the person's own step. Or { ok: true, stays: "changed" }
//                             when the same was changed after it, and "unknown" when it is not known
//                             which steps it was
//
// The files of a project are not kept this way: the messages of `media` run in the server
// (media-http.js).

import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

const NAME = /^[a-z][a-z0-9]*\.\w+$/;

/** Answers a function `(request, response)` that answers true when the request was one of these. */
export function givenHandler(agents, { prefix = "/given" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			const [project, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (more.length || !(await agents.rooms.list()).includes(project)) refuse(response, 404, "gone", "There is no such project.");
			else if (request.method !== "POST") refuse(response, 405, "call", "Send POST.", { allow: "POST" });
			else {
				const { do: name, got, asked, ...fields } = await messageOf(request, response);
				if (typeof name !== "string" || !NAME.test(name) || name.startsWith("media.")) refuse(response, 400, "call", '"do" is the name of a message, as "text.caption". Those of media go to /media.');
				else if (name === "review.reject" && fields.back === true) say(response, 200, { ok: true, ...(await agents.takenBack(project, String(fields.note))) });
				else if (got !== undefined) {
					await agents.keepGiven(project, name, got);
					say(response, 200, { ok: true });
				} else if (asked?.needs !== undefined) say(response, 200, { ok: true, ...(await agents.neededBy(project, name, fields, asked)) });
				else say(response, 200, { ok: true, ...(await agents.givenTo(project, name, fields)) });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error?.fetching) say(response, 202, { ok: true, fetching: error.fetching });
			else if (error?.stopped) say(response, 200, { ok: true, stopped: String(error.message) });
			else if (error?.name === "Refusal") refuse(response, error.status ?? 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
