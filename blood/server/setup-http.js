// What the person sets up once on this computer beside the tools (app/tools.js) and the keys (speak-http.js): the browser
// whose logins yt-dlp uses for videos that need one (links.js). For the pages of this same server.
//
//   GET  {prefix}   { ok: true, browsers: ["firefox", …], cookies: { browser, from } }: `browser` is "" for none, `from` is
//                   "here", "setting" (BLOOD_YTDLP_COOKIES_FROM_BROWSER) or "" when nobody said
//   POST {prefix}   {"cookies":"firefox"} uses them from now on, {"cookies":""} none. Answers what GET does
//                   {"test":"cookies"} reads them, without going online: { ok: true, browser, count, shut }, or 422 with
//                   the reason
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { BROWSERS } from "./links.js";
import { messageOf, refuse, say } from "./media-http.js";

/** Answers a function `(request, response)` that answers true when the request was one of these. */
export function setupHandler({ links }, { prefix = "/setup" } = {}) {
	return async function handle(request, response) {
		if (new URL(request.url, "http://server").pathname !== prefix) return false;
		const now = async () => say(response, 200, { ok: true, browsers: BROWSERS, cookies: await links.cookiesNow() });
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (request.method === "GET") await now();
			else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
			// A browser always says which page it is. An agent does not take the person's logins.
			else if (!request.headers.origin) refuse(response, 403, "call", "Only the person can say this, in the editor's own page.");
			else {
				const { cookies, test } = await messageOf(request, response);
				if (test === "cookies") say(response, 200, { ok: true, ...(await links.testCookies()) });
				else if (typeof cookies === "string") {
					await links.useCookies(cookies);
					await now();
				} else refuse(response, 400, "call", 'Send {"cookies":"firefox"} or {"test":"cookies"}.');
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
