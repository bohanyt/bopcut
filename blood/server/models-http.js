// The models over HTTP, those for speech and those for cutouts, for the pages of this same server on this computer (models.js).
//
//   GET  {prefix}/speech              { ok: true, models: [{ id, bytes, here, ready, offered, site }] }
//   POST {prefix}/speech/{id}         begins to fetch it, or goes on: 202 with { ok: true, fetching:
//                                     { part, left, bytes, of } } until it is here, then 200 with
//                                     { ok: true, files }. The page asks again for the next number.
//                                     {"stop":true} ends the download; what came stays
//   GET  {prefix}/speech/{id}/{file}  a file of it, once all of it is here
//
// The same with `cutout` in place of `speech`.
import { createReadStream } from "node:fs";
import { extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";
import { Models } from "./models.js";

/** Answers a function `(request, response)` that answers true when the request was for a model, with `close()`. */
export function modelsHandler({ root, models = new Models({ root }), cutouts = new Models({ root, kind: "cutout" }), prefix = "/models" }) {
	const kinds = { speech: models, cutout: cutouts };
	const handlers = Object.entries(kinds).map(([kind, all]) => handlerOf(all, `${prefix.replace(/\/+$/, "")}/${kind}`));
	const handle = async (request, response) => {
		for (const one of handlers) if (await one(request, response)) return true;
		return false;
	};
	handle.close = () => Promise.all(Object.values(kinds).map((all) => all.close()));
	return handle;
}

const TYPES = { ".json": "application/json; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".wasm": "application/wasm" };

/** The same for the models of one kind, at the address `base`. */
function handlerOf(models, base) {
	return async (request, response) => {
		const { pathname } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			const [id, ...path] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			// Only a name of the list leads to a file, so nothing in it can lead anywhere else.
			const name = path.join("/");
			const { method } = request;
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (!id && method === "GET") {
				const all = await Promise.all(Object.keys(models.models).map((one) => models.state(one)));
				say(response, 200, { ok: true, models: all.map(({ files: _files, ...rest }) => rest) });
			} else if (id && !name && method === "POST") {
				const asked = await messageOf(request, response);
				if (asked.stop === true) {
					await models.stop(id);
					say(response, 200, { ok: true });
					return true;
				}
				// A page that asks for the next number hears once why it ended. The next message tries again.
				const failed = asked.go === true ? null : models.failures.get(id);
				models.failures.delete(id);
				if (failed) throw failed;
				const now = await models.fetch(id);
				if (now.ready) say(response, 200, { ok: true, files: now.files });
				else say(response, 202, { ok: true, fetching: now.fetching ?? { part: now.bytes ? now.here / now.bytes : 0, bytes: now.here, of: now.bytes } });
			} else if (id && name && (method === "GET" || method === "HEAD")) {
				const file = await models.file(id, name);
				if (!file) refuse(response, 404, "gone", "This file is not here.");
				else {
					response.writeHead(200, {
						"content-type": TYPES[extname(name)] ?? "application/octet-stream",
						"content-length": file.bytes, "cache-control": "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin",
					});
					if (method === "HEAD") response.end();
					else await pipeline(createReadStream(file.path), response);
				}
			} else refuse(response, 405, "call", name ? "Send GET." : id ? "Send POST." : "Send GET.", { allow: name || !id ? "GET" : "POST" });
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error.name === "Refusal") refuse(response, error.status ?? { gone: 404, full: 507, away: 502 }[error.kind] ?? 422, error.kind, error.message);
			else {
				console.error(error);
				refuse(response, 500, "server", `The ${models.called} can't be read.`);
			}
		}
		return true;
	};
}
