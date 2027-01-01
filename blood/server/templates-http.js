// The person's own templates as files, over HTTP, for the pages of this same server on this computer.
//
//   GET  {prefix}/{id}        the template as one file, `NAME.bopcut-template.json` (template-file.js)
//   POST {prefix}             such a file as the body, to keep what is in it: { ok: true, id, name }, with "known" when
//                             the same one was there. { ok: true, taken: NAME } when another one has its name: then
//                             nothing is kept, and the page asks the person and sends it again with ?as=new or ?as=replace
//   POST {prefix}/{id}        {"name":"Price"} gives it that name
//
// A list of them comes with what the page asks of /given, and there one goes away too: text.forget_template.

import { emptyProject } from "./agents.js";
import { notLocal } from "./agent-http.js";
import { bodyOf, foreign } from "./http.js";
import { messageOf, refuse, say, turnAway } from "./media-http.js";
import { Refusal } from "./refusal.js";
import { addFile, asFile, LARGEST_FILE, renameTemplate } from "./template-file.js";

/** Answers a function `(request, response)` that answers true when the request was one of these. */
export function templatesHandler({ templates, rooms }, { prefix = "/templates" } = {}) {
	const base = prefix.replace(/\/+$/, "");

	/** The module reads the template of a file and writes it anew. */
	const reader = async () => {
		const host = rooms.makeHost();
		if (host.ready) await host.ready;
		const at = host.open(emptyProject({ id: "template", name: "template", width: 1920, height: 1080 }), { as: "writer", writer: "nobody", seen: 0 });
		if (!at.ok) throw Error(at.why);
		return {
			read(file) {
				const answer = host.message("text.read_template", { template_file: file });
				if (!answer.ok) throw new Refusal("call", answer.why);
				return { about: answer.got.about, project: answer.got.project };
			},
			close: () => host.close(),
		};
	};

	const give = async (response, id) => {
		const { name, text } = await asFile(templates, id);
		const body = Buffer.from(text);
		response.writeHead(200, {
			"content-type": "application/json; charset=utf-8",
			"content-length": body.length,
			"content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${name.replace(/[\\/:*?"<>|]/g, " ").trim() || id}.bopcut-template.json`)}`,
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
		});
		response.end(body);
	};

	const take = async (request, response, how) => {
		const body = await bodyOf(request, response, LARGEST_FILE, "This file is too large for a template.");
		const module = await reader();
		try {
			say(response, 200, { ok: true, ...(await addFile(templates, Buffer.from(body).toString("utf8"), module.read, how)) });
		} finally {
			module.close();
		}
	};

	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		const no = (...why) => {
			refuse(response, ...why);
			turnAway(request);
			return true;
		};
		try {
			if (notLocal(request)) return no(403, "call", "Only programs on this computer may ask for this.");
			if (foreign(request)) return no(403, "call", "Only this editor's own pages may ask for this.");
			const id = decodeURIComponent(pathname.slice(base.length + 1));
			if (request.method === "GET" && id) await give(response, id);
			else if (request.method !== "POST") return no(405, "call", "Send GET or POST.", { allow: "GET, POST" });
			// What a browser puts on it: a template comes in only when the person brings it.
			else if (!request.headers.origin) return no(403, "call", "Only the person brings a template, in the editor.");
			else if (id) say(response, 200, { ok: true, ...renameTemplate(templates, id, (await messageOf(request, response)).name) });
			else await take(request, response, searchParams.get("as") ?? "");
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error?.name === "Refusal") refuse(response, error.status ?? (error.kind === "gone" ? 404 : 422), error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
