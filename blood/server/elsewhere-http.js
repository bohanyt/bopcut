// The files of a project that lie on another disk (elsewhere.js) over HTTP, for the pages of this same server.
//
//   GET  {prefix}                 { ok: true, projects: { ID: { files, bytes, came, copying, why } } } (`Elsewhere.all`)
//   GET  {prefix}?project=ID      { ok: true, files, bytes, … } of one (`Elsewhere.of`)
//   GET  {prefix}?follow=ID       a line of JSON, { files, bytes, done, copied }, as often as something was copied, and in the
//                                 end one with { ok: true, files, bytes, … }, what lies there still. With "waits":true another
//                                 project is copied first. It keeps a connection, of which a browser has six for all its pages
//   POST {prefix}                 {"copy":ID} begins to copy them into the project, {"stop":ID} ends that: what GET answers
//                                 of this one
//
// A POST needs the `Origin` a browser sends. An agent says it with `takeover` (agents.js).

import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** Answers a function `(request, response)` that answers true when the request was for them. */
export function elsewhereHandler({ elsewhere }, { prefix = "/elsewhere" } = {}) {
	const base = prefix.replace(/\/+$/, "");

	const follow = async (project, response) => {
		const left = new AbortController();
		response.once("close", () => left.abort());
		response.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
		const line = (said) => response.writable && response.write(`${JSON.stringify(said)}\n`);
		const last = await elsewhere.follow(project, line, left.signal);
		if (!left.signal.aborted) line({ ok: true, ...last });
		response.end();
	};

	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base) return false;
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (request.method === "GET" && searchParams.has("follow")) await follow(searchParams.get("follow"), response);
			else if (request.method === "GET" && searchParams.has("project")) say(response, 200, { ok: true, ...(await elsewhere.of(searchParams.get("project"))) });
			else if (request.method === "GET") say(response, 200, { ok: true, projects: await elsewhere.all() });
			else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
			else if (!request.headers.origin) refuse(response, 403, "call", "Only the person does this, in the editor.");
			else {
				const { copy, stop } = await messageOf(request, response);
				if (typeof copy === "string") say(response, 200, { ok: true, ...(await elsewhere.start(copy)) });
				else if (typeof stop === "string") {
					await elsewhere.stop(stop);
					say(response, 200, { ok: true, ...(await elsewhere.of(stop)) });
				} else refuse(response, 400, "call", 'Send {"copy":ID} or {"stop":ID}.');
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, error.status ?? { gone: 404, full: 507 }[error.kind] ?? 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
