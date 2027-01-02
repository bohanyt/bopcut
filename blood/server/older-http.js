// The projects of the editor before this one (older.js) over HTTP, for the pages of this same server on this computer.
//
//   GET  {prefix}                what `Older.look` answers: { ok: true, folders, others, gone, projects, newer }
//                                 with `archived` when the person put some away there, and
//                                 with `seeking` while that editor is looked for on this computer: then it can be asked once
//                                 more, with ?waits=1, which is answered when that is done
//   GET  {prefix}?picture=FOLDER the small picture of one that is not here, or 204 with nothing
//   POST {prefix}                {"take":FOLDER}          brings it in, by its folder there or its id: { ok: true, id, made, … } (`Older.take`). One that
//                                                         is here already is answered, and nothing is made
//                                {"take":FOLDER,"newer":true,"label":"…"}   the same for one that changed there since
//                                {"choose":true,"title":"…"}   this computer's own window to choose a folder: what GET
//                                                         answers, with `chosen`: false when it was closed
//                                {"open":PATH}            remembers this folder, {"close":PATH} forgets it
//
// A POST needs the `Origin` a browser sends. An agent has the operation `takeover` (agents.js).

import { notLocal } from "./agent-http.js";
import { chooseFolder } from "./folders-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";
import { pictureOf } from "./picture.js";

const TYPES = { webp: "image/webp", png: "image/png", jpg: "image/jpeg" };

/** Answers a function `(request, response)` that answers true when the request was for them. `choose` stands in for the window in checks. */
export function olderHandler({ older }, { prefix = "/older", choose = chooseFolder } = {}) {
	const base = prefix.replace(/\/+$/, "");
	let choosing = false;

	const change = async (request, response) => {
		const asked = await messageOf(request, response);
		const now = async (more) => say(response, 200, { ok: true, ...(await older.look()), ...more });
		if (typeof asked.take === "string") return say(response, 200, { ok: true, ...(await older.take(asked.take, { newer: asked.newer === true, ...(typeof asked.label === "string" && { label: asked.label.slice(0, 200) }) })) });
		if (typeof asked.open === "string") return await older.choose(asked.open), now();
		if (typeof asked.close === "string") return older.forget(asked.close), now();
		if (asked.choose !== true) return refuse(response, 400, "call", 'Send {"take":FOLDER}, {"choose":true}, {"open":PATH} or {"close":PATH}.');
		if (choosing) return refuse(response, 409, "again", "A window to choose a folder is open already.");
		choosing = true;
		// The window closes with the page that asked for it.
		const left = new AbortController();
		response.once("close", () => left.abort());
		try {
			const chosen = await choose({ signal: left.signal, ...(typeof asked.title === "string" && { title: asked.title.slice(0, 80) }) });
			if (chosen === undefined) return refuse(response, 501, "none", "This computer has no window to choose a folder. Type its path instead.");
			if (chosen !== null) await older.choose(chosen);
			await now({ chosen: chosen !== null });
		} finally {
			choosing = false;
		}
	};

	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base) return false;
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (request.method === "GET" && searchParams.has("picture")) {
				const bytes = await older.picture(searchParams.get("picture"));
				// No failure: the page draws one itself then.
				if (!bytes) return response.writeHead(204, { "cache-control": "no-cache" }).end(), true;
				response.writeHead(200, { "content-type": TYPES[pictureOf(bytes).ending], "content-length": bytes.length, "cache-control": "no-cache", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" });
				response.end(bytes);
			} else if (request.method === "GET") say(response, 200, { ok: true, ...(await older.look({ waits: searchParams.has("waits") })) });
			else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
			else if (!request.headers.origin) refuse(response, 403, "call", "Only the person does this, in the editor.");
			else await change(request, response);
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, error.status ?? { gone: 404, again: 503, taken: 409, elsewhere: 409, full: 507, trouble: 503 }[error.kind] ?? 422, error.kind, error.message);
			else if (error?.code === "ENOSPC") refuse(response, 507, "full", "The disk is full.");
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
