// Listening to a found sound before it is chosen, for the pages of this same server on this computer:
//
//   GET {prefix}/preview?kind=effect&source=openverse&ref=…    the sound, as `sound.find` names it
//
// It comes through the server also when it lies on another site: that site then hears of no page.

import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { refuse, sendFile } from "./media-http.js";
import { Refusal } from "./refusal.js";

/** What the bytes are, by how they begin. Anything else a site sends goes no further. */
function typeOf(bytes) {
	const says = (text, at = 0) => bytes.toString("latin1", at, at + text.length) === text;
	if (says("ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "audio/mpeg";
	if (says("OggS")) return "audio/ogg";
	if (says("RIFF") && says("WAVE", 8)) return "audio/wav";
	if (says("fLaC")) return "audio/flac";
	if (says("ftyp", 4)) return "audio/mp4";
	return null;
}

/** Answers a function `(request, response)` that answers true when the request was one of these. */
export function soundsHandler(agents, { prefix = "/sounds" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (pathname !== `${base}/preview`) refuse(response, 404, "gone", "There is nothing at this address.");
			else if (request.method !== "GET" && request.method !== "HEAD") refuse(response, 405, "call", "Send GET.", { allow: "GET, HEAD" });
			else {
				const [kind, source, ref] = ["kind", "source", "ref"].map((one) => searchParams.get(one) ?? "");
				const { path, bytes } = await agents.sounds.preview(kind, source, ref);
				if (path) await sendFile(request, response, path);
				else {
					const type = typeOf(bytes);
					if (!type) throw new Refusal("call", "What the site sent is no sound.");
					response.writeHead(200, { "content-type": type, "content-length": bytes.length, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" });
					response.end(request.method === "HEAD" ? undefined : bytes);
				}
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, error.kind === "gone" ? 404 : 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This sound can't be heard now (${error?.code ?? error?.message ?? "unknown"}).`);
		}
		return true;
	};
}
