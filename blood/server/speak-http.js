// Who speaks in a voice from text, for the pages of this same server on this computer (speak.js).
//
//   GET  {prefix}   { ok: true, by, service, hint, voices: [{ id, name }], style, speed }: `by` is "command" for a
//                   program of the person's own, "google", "openrouter", or null when nothing can speak. `hint` is the
//                   last four characters of the key, and no more of it is ever sent
//   POST {prefix}   {"key":"…"} keeps a key, {"key":""} forgets it, {"test":true} asks the service whether it takes it.
//                   Each answers what GET does, or 422 with the reason
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** Answers a function `(request, response)` that answers true when the request was one of these. */
export function speakHandler({ speaker }, { prefix = "/speak" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (pathname !== base) return false;
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (request.method === "GET") say(response, 200, { ok: true, ...(await speaker.state()) });
			else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
			else {
				const { key, test } = await messageOf(request, response);
				if (typeof key === "string") await speaker.setKey(key);
				else if (test === true) await speaker.test();
				else return refuse(response, 400, "call", 'Send {"key":"…"} or {"test":true}.'), true;
				say(response, 200, { ok: true, ...(await speaker.state()) });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
