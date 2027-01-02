// The projects as a whole over HTTP, for the pages of this same server on this computer.
//
//   GET  {prefix}               what takes space, looked at now: { ok: true, projects: [{ id, bytes,
//                               shared, media, versions, films, loose }], shared, fetching, library, models,
//                               left, removed, app }, the largest first (bundle.js); `app` only where the host says which folder it is. `bytes` comes free when the project is deleted,
//                               its `shared` is what other projects have too, and the `shared` beside the
//                               projects is all of that, each file once
//   GET  {prefix}?names=1       the list for a page of projects, the one changed last first:
//                               { ok: true, projects: [{ id, name, changed, made, mode, agent, seconds, width, height, archived, picture }] },
//                               `archived`: the person put it away. `agent`: when an agent last began to work at it. `picture` the step its small picture shows, left out when it has none.
//                               `newer`: a newer version of the editor wrote it, and this one leaves it as
//                               it is. `before`: there is the text it had until then
//   GET  {prefix}?repeated=1    media that projects store more than once, only counted: { ok: true, files, bytes, left }:
//                               the names that can be replaced, what that frees, and how many stay because their
//                               project is open (same.js). It reads whole files, so ask when the person asks
//   POST {prefix}               {"merge":true} makes one file with several names of them. The same answer.
//                               Only when the person asks: it needs the `Origin` a browser sends.
//                               {"left":true} takes away what was deleted and could not be removed then: { ok: true, bytes }
//                               {"back":KEY} puts back what was thrown away: { ok: true, what, name, … }, and {"end":[KEY, …]}
//                               takes these away for good: { ok: true, bytes }. {"back":[KEY, …]} puts files of Media back
//                               that went together: { ok: true, back: [{ what, project, id }] }
//   GET  {prefix}?removed=1     what was thrown away and can come back, the last one first (removed.js):
//                               { ok: true, days, removed: [{ key, what, name, at, until, bytes, project }] }
//   GET  {prefix}/{project}/file          the project as one file, to download
//   GET  {prefix}/{project}/file?media=0  the same without its videos, pictures and sounds
//   PUT  {prefix}/file          opens such a file, sent as it is: { ok: true, id, name, media, missing }.
//                               A project that is there is never replaced: this one gets another id then
//   GET  {prefix}/{project}/picture          its small picture (picture.js)
//   GET  {prefix}/{project}/picture?about=1  { ok: true, step }: the step it shows, null when there is none
//   PUT  {prefix}/{project}/picture?step=12  puts this one in its place, a WebP, PNG or JPEG of 512 KB at most.
//                               It is no change of the project. It needs the `Origin` a browser sends
//   POST {prefix}/{project}     {"clear":true} takes away the copies in the project's folder that its bin
//                               does not have any more: { ok: true, bytes }
//                               {"before":true,"name":"Film (before the update)"} makes a project beside one
//                               that is `newer`, from the text it had: { ok: true, id, made }. It needs the
//                               `Origin` a browser sends
//                               {"name":"Film"} gives it another name, as a step of its own; {"copy":true} makes
//                               a second one like it: { ok: true, id }; {"archived":true} puts it away, false
//                               takes it back. These too need the `Origin`
//   DELETE {prefix}/{project}   throws the project away with all of its folder: { ok: true, key }, with which it can be
//                               put back. Files in folders the person opened stay. It needs the
//                               `Origin` a browser sends, so no agent's call leads here
//
// What is in the file is what the server has: a page waits for `seat.settled()` first.

import { pipeline } from "node:stream/promises";
import { notLocal } from "./agent-http.js";
import { clear, clearLeft, duplicate, fromBefore, named, packed, putAway, space, unpacked } from "./bundle.js";
import { bodyOf, foreign } from "./http.js";
import { messageOf, refuse, say, sendFile, turnAway } from "./media-http.js";
import { keepPicture, LARGEST_PICTURE, pictureIn } from "./picture.js";
import { DAYS } from "../web/removed-lists.js";
import { repeated } from "./same.js";

/**
 * Answers a function `(request, response)` that answers true when the request was for the projects as a whole. `app` is
 * the folder of the editor itself and `data` that of the person's data, which may lie in it.
 */
export function projectsHandler(agents, { prefix = "/projects", app, data } = {}) {
	const base = prefix.replace(/\/+$/, "");
	const { rooms, outside, files } = agents;
	const { root } = outside;
	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			const [first, second, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			const { method } = request;
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (!first && method === "GET" && searchParams.has("names")) {
				say(response, 200, { ok: true, projects: await named(root, await rooms.list(), rooms.format) });
				agents.removed.sweepSoon();
			} else if (!first && method === "GET" && searchParams.has("removed")) say(response, 200, { ok: true, days: DAYS, removed: await agents.removed.list() });
			else if (!first && ((method === "GET" && searchParams.has("repeated")) || method === "POST")) {
				const merge = method === "POST";
				if (merge && !request.headers.origin) return refuse(response, 403, "call", "Only the person does this, in the editor."), true;
				const asked = merge ? await messageOf(request, response) : {};
				if (asked.left === true) return say(response, 200, { ok: true, bytes: await clearLeft(root) }), true;
				if (Array.isArray(asked.back)) return say(response, 200, { ok: true, back: agents.removed.backAll(asked.back) }), true;
				if (typeof asked.back === "string") return say(response, 200, { ok: true, ...(await agents.removed.back(asked.back)) }), true;
				if (Array.isArray(asked.end)) {
					const keys = new Set(asked.end);
					return say(response, 200, { ok: true, bytes: await agents.removed.end(({ key }) => keys.has(key)) }), true;
				}
				if (merge && asked.merge !== true) return refuse(response, 400, "call", 'Send {"merge":true}, {"left":true}, {"back":KEY} or {"end":[KEY]}.'), true;
				const newer = new Set();
				for (const id of await rooms.list()) if (await rooms.isNewer(id)) newer.add(id);
				say(response, 200, { ok: true, ...(await repeated(root, { merge, isOpen: (id) => rooms.isOpen(id) || newer.has(id) })) });
			} else if (!first && method === "GET") say(response, 200, { ok: true, ...(await space(root, await rooms.list(), outside, { app, data })) });
			else if (first === "file" && second === undefined && method === "PUT") {
				try {
					const { wanted, ...made } = await unpacked(request.iterator({ destroyOnReturn: false }), { root, makeHost: rooms.makeHost, facts: (path) => agents.files.facts(path), has: (...font) => agents.hasFont(...font) });
					// The project opens without waiting for its fonts: the page asks which came (`{"do":"fonts"}` in media-http.js).
					if (wanted) agents.fetchFonts(made.id, wanted);
					say(response, 200, { ok: true, ...made, ...(wanted && { fonts: true }) });
				} catch (error) {
					if (request.destroyed && !request.complete) return response.destroy(), true;
					turnAway(request);
					throw error;
				}
			} else if (!first || more.length || (second !== undefined && second !== "file" && second !== "picture") || !(await rooms.list()).includes(first)) refuse(response, 404, "gone", "There is no such project.");
			else if (second === "file" && method === "GET") {
				const { text } = await (await rooms.open(first)).load();
				const { name, bytes, stream } = await packed(first, text, { outside, files, media: searchParams.get("media") !== "0" });
				const plain = `${name.replace(/[^\p{L}\p{N} ._-]+/gu, "_").slice(0, 80)}.bopcut`;
				response.writeHead(200, {
					"content-type": "application/octet-stream", "content-length": bytes, "cache-control": "no-store", "x-content-type-options": "nosniff",
					"content-disposition": `attachment; filename="${first}.bopcut"; filename*=UTF-8''${encodeURIComponent(plain)}`,
				});
				// Who asked may go in the middle of it.
				await pipeline(stream, response).catch((error) => {
					if (error?.code !== "ERR_STREAM_PREMATURE_CLOSE") throw error;
				});
			} else if (second === "picture" && (method === "GET" || method === "HEAD")) {
				const picture = await pictureIn(`${root}/${first}`);
				if (searchParams.has("about")) say(response, 200, { ok: true, step: picture?.step ?? null });
				else if (picture) await sendFile(request, response, `${root}/${first}/${picture.name}`);
				else refuse(response, 404, "gone", "This project has no picture.");
			} else if (second === "picture" && method === "PUT") {
				const step = searchParams.get("step") ?? "";
				if (!request.headers.origin) refuse(response, 403, "call", "Only the editor's own page sends the picture of a project.");
				else if (!/^\d{1,15}$/.test(step)) refuse(response, 400, "call", '"step" is the number of the step the picture shows.');
				else if (await rooms.isNewer(first)) refuse(response, 422, "call", "Only the version of the editor that wrote this project makes its picture.");
				else say(response, 200, { ok: true, ...(await keepPicture(`${root}/${first}`, await bodyOf(request, response, LARGEST_PICTURE, "This is too large for the picture of a project."), Number(step))) });
			} else if (second === undefined && method === "POST") {
				const asked = await messageOf(request, response);
				const isOfPerson = asked.before === true || asked.copy === true || asked.name !== undefined || asked.archived !== undefined;
				if (isOfPerson && !request.headers.origin) refuse(response, 403, "call", "Only the person does this, in the editor.");
				else if (asked.before === true) say(response, 200, { ok: true, ...(await fromBefore(root, first, { name: asked.name, makeHost: rooms.makeHost, format: rooms.format })) });
				else if (typeof asked.archived === "boolean") {
					await putAway(`${root}/${first}`, asked.archived);
					say(response, 200, { ok: true });
				} else if ((asked.copy === true || asked.name !== undefined) && (await rooms.isNewer(first))) refuse(response, 422, "call", "Only the version of the editor that wrote this project changes it.");
				else if (asked.copy === true) {
					// Files that its list lost come along.
					await agents.takeUp?.(first);
					const { text } = await (await rooms.open(first)).load();
					say(response, 200, { ok: true, id: await duplicate(root, first, text, (await named(root, await rooms.list(), rooms.format)).map(({ name }) => name)) });
				} else if (asked.name !== undefined) {
					if (typeof asked.name !== "string" || !asked.name.trim() || asked.name.length > 200) return refuse(response, 400, "call", '"name" is 1 to 200 letters.'), true;
					await agents.rename(first, asked.name.trim());
					say(response, 200, { ok: true });
				} else if (asked.clear !== true) refuse(response, 400, "call", 'Send {"clear":true}.');
				else if (await rooms.isNewer(first)) refuse(response, 422, "call", "A newer version of the editor changed this project: that one can take its loose files away.");
				else say(response, 200, { ok: true, bytes: await clear(root, first, outside) });
			} else if (second === undefined && method === "DELETE") {
				if (!request.headers.origin) refuse(response, 403, "call", "Only the person deletes a project, in the editor.");
				else {
					say(response, 200, { ok: true, key: await agents.remove(first) });
				}
			} else {
				const allow = { file: "GET", picture: "GET, PUT" }[second] ?? "POST, DELETE";
				refuse(response, 405, "call", `Send ${allow}.`, { allow });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error?.name === "Refusal") refuse(response, error.status ?? { gone: 404, elsewhere: 409, trouble: 503 }[error.kind] ?? 422, error.kind, error.message);
			else if (error?.code === "ENOSPC") refuse(response, 507, "full", "The disk is full.");
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
