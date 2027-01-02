// Who speaks in a voice from text, for the pages of this same server on this computer (speak.js).
//
//   GET  {prefix}   { ok: true, by, service, hint, voices: [{ id, name }], style, speed }: `by` is "command" for a
//                   program of the person's own, "google", "openrouter", or null when nothing can speak. `hint` is the
//                   last four characters of the key, and no more of it is ever sent
//   POST {prefix}   {"key":"…"} keeps a key, {"key":""} forgets it, {"test":true} asks the service whether it takes it.
//                   Each answers what GET does, or 422 with the reason
//
//   GET, POST {prefix}/words   the same for the service that writes down what is said: { ok: true, by, name, hint, from },
//                   `by` null when the page listens itself, `from` "here" or "setting"
//   POST {prefix}/hear?language=id&names=…   a WAV file of 15 minutes at most: { ok: true, segments } (speak.js, "hear").
//                   It ends when the page goes away
import { notLocal } from "./agent-http.js";
import { bodyOf, foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** The largest sound a page sends: 15 minutes of 16 kHz are 29 MB. */
const LARGEST_SOUND = 32 * 1024 * 1024;

/** Answers a function `(request, response)` that answers true when the request was one of these. */
export function speakHandler({ speaker }, { prefix = "/speak" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		const what = { [base]: "voice", [`${base}/words`]: "words", [`${base}/hear`]: "hear" }[pathname];
		if (!what) return false;
		const state = () => (what === "voice" ? speaker.state() : speaker.wordsState());
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (what === "hear") {
				if (request.method !== "POST") return refuse(response, 405, "call", "Send POST.", { allow: "POST" }), true;
				const gone = new AbortController();
				response.once("close", () => gone.abort());
				const sound = Buffer.from(await bodyOf(request, response, LARGEST_SOUND, "This sound is too large. Send a shorter one."));
				const [language, names] = ["language", "names"].map((name) => searchParams.get(name) ?? "");
				const heard = await speaker.hear(sound, { language, names, signal: gone.signal });
				say(response, 200, { ok: true, ...heard });
			} else if (request.method === "GET") say(response, 200, { ok: true, ...(await state()) });
			else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
			else {
				const { key, test } = await messageOf(request, response);
				// With another key the person's recordings would go to somebody else's account.
				if (typeof key === "string" && !request.headers.origin) return refuse(response, 403, "call", "Only the person gives a key, in the editor's own page."), true;
				if (typeof key === "string") await (what === "voice" ? speaker.setKey(key) : speaker.setWordsKey(key));
				else if (test === true) await speaker.test({ words: what === "words" });
				else return refuse(response, 400, "call", 'Send {"key":"…"} or {"test":true}.'), true;
				say(response, 200, { ok: true, ...(await state()) });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
