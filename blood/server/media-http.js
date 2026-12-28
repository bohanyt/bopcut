// The files of the projects over HTTP, for the pages of this same server on this computer.
//
//   GET       {prefix}/{project}         the files of the bin, as JSON: { ok: true, files: [{ id, name,
//                                        kind, duration, width, height, fps, audio, words, missing }] }.
//                                        No paths: where a file lies is the server's alone.
//   GET, HEAD {prefix}/{project}/{id}    the bytes of one of them, whole (200) or a part (206)
//
// A part is asked with `Range: bytes=0-65535`, `bytes=65536-` or `bytes=-1024` (the last 1024). One
// that begins past the end is refused (416, with the length in `Content-Range: bytes */N`). A request
// for several parts at once is answered with the whole file, as HTTP allows.
//
// `ETag` changes with the file. A reader that goes on in a file sends it back, one way or the other:
//   If-Match: "…"        the file has changed: 412, and no bytes. The way for a reader of parts.
//   If-Range: "…"        the file has changed: 200 and all of it
//   If-None-Match: "…"   it has not changed: 304 (what a browser does with pictures by itself)
//
// Refusals are JSON, { ok: false, kind, why }. `kind`: `gone` (404) no such file in the bin,
// `missing` (404) it is in the bin and not where it was, `closed` (403) it lies outside the folders
// the person opened, `call` for a request that makes no sense.
//
// A request names a project and an id, never a path. The path is the bin's, and it is followed to
// where it really is and compared with the opened folders each time (files.js): a folder that is no
// longer opened, or a link that was changed since, serves nothing.

import { open } from "node:fs/promises";
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";

const encoder = new TextEncoder();
/** How much of a file is held at once for one request. */
const PIECE = 256 * 1024;
const TYPES = {
	mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
	mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
	png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml",
	glb: "model/gltf-binary",
};
const GUARDS = {
	"x-content-type-options": "nosniff",
	// Another site can't show these files in its page either.
	"cross-origin-resource-policy": "same-origin",
	// A picture can hold a script (SVG). Opened by itself it must not run as a page of the editor.
	"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

/**
 * The part a `Range` header asks of a file of `size` bytes: `{ first, last }`, both counted in,
 * `null` for the whole file, or "past" when nothing of the file is in it.
 */
export function partOf(header, size) {
	const asked = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header ?? "");
	if (!asked || (!asked[1] && !asked[2])) return null;
	const [from, to] = [asked[1], asked[2]].map((text) => (text ? Number(text) : null));
	if (from === null) return to === 0 || size === 0 ? "past" : { first: Math.max(0, size - to), last: size - 1 };
	if (to !== null && to < from) return null;
	if (from >= size) return "past";
	return { first: from, last: to === null ? size - 1 : Math.min(to, size - 1) };
}

/** Whether a list of tags (`"a", W/"b"` or `*`) has `tag`. `weak`: a tag marked weak counts too. */
function names(header, tag, weak) {
	return header.split(",").some((one) => {
		const text = one.trim();
		return text === "*" || text === tag || (weak && text === `W/${tag}`);
	});
}

function say(response, status, value, headers) {
	const body = encoder.encode(JSON.stringify(value));
	response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": body.length, "cache-control": "no-store", ...GUARDS, ...headers });
	response.end(body);
}

const refuse = (response, status, kind, why, headers) => say(response, status, { ok: false, kind, why }, headers);

/** Waits until what was written has gone out, or the caller has. */
function goneOut(response) {
	return new Promise((resolve) => {
		const done = () => {
			response.off("drain", done);
			response.off("close", done);
			resolve();
		};
		response.on("drain", done);
		response.on("close", done);
	});
}

/** What the page may know of a file of the bin. */
function shown(file, gone) {
	const { id, name, kind, duration, width, height, fps, audio, words } = file;
	return { id, name, kind, duration, width, height, fps, audio, words, ...(gone.has(id) && { missing: true }) };
}

async function sendFile(request, response, path) {
	const file = await open(path, "r");
	try {
		const about = await file.stat({ bigint: true });
		const size = Number(about.size);
		const tag = `"${about.ino.toString(36)}-${about.size.toString(36)}-${about.mtimeNs.toString(36)}"`;
		const { range, "if-match": match, "if-none-match": noneMatch, "if-range": ifRange } = request.headers;
		const headers = { etag: tag, "accept-ranges": "bytes" };
		if (match !== undefined && !names(match, tag, false)) return refuse(response, 412, "changed", "The file has changed since.", headers);
		if (noneMatch !== undefined && names(noneMatch, tag, true)) {
			response.writeHead(304, { ...headers, "cache-control": "no-cache", ...GUARDS });
			return response.end();
		}
		const part = ifRange !== undefined && ifRange.trim() !== tag ? null : partOf(range, size);
		if (part === "past") return refuse(response, 416, "call", `The file has ${size} bytes.`, { ...headers, "content-range": `bytes */${size}` });
		const { first, last } = part ?? { first: 0, last: size - 1 };
		response.writeHead(part ? 206 : 200, {
			...headers,
			"content-type": TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream",
			"content-length": last - first + 1,
			...(part && { "content-range": `bytes ${first}-${last}/${size}` }),
			"cache-control": "no-cache",
			...GUARDS,
		});
		if (request.method === "HEAD") return response.end();
		for (let at = first; at <= last && !response.destroyed; ) {
			const length = Math.min(PIECE, last - at + 1);
			const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(length), 0, length, at);
			// The file got shorter meanwhile: the caller must not take what it has for all of it.
			if (!bytesRead) return response.destroy();
			at += bytesRead;
			if (!response.write(buffer.subarray(0, bytesRead)) && !response.destroyed) await goneOut(response);
		}
		response.end();
	} finally {
		await file.close();
	}
}

/**
 * Answers a function `(request, response)` that answers true when the request was for a file.
 * `files` are the opened folders (files.js); the bin is what is kept beside each project.
 */
export function mediaHandler({ files, outside = files.outside }, { prefix = "/media" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			const no = (...why) => {
				refuse(response, ...why);
				return true;
			};
			if (notLocal(request)) return no(403, "call", "Only programs on this computer may ask for this.");
			if (foreign(request)) return no(403, "call", "Only this editor's own pages may ask for this.");
			if (request.method !== "GET" && request.method !== "HEAD") return no(405, "call", "Send GET.", { allow: "GET, HEAD" });
			let project, id, more;
			try {
				[project, id, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			} catch {
				return no(400, "call", "The address can't be read.");
			}
			if (!project || id === "" || more.length) return no(404, "gone", `There is nothing at this address. The files of a project are at ${base}/PROJECT.`);
			const bin = outside.kept(project, "media");
			const all = Array.isArray(bin?.files) ? bin.files : [];
			if (id === undefined) {
				const gone = new Set(files.gone(bin));
				say(response, 200, { ok: true, files: all.map((file) => shown(file, gone)) });
				return true;
			}
			const file = all.find((one) => one.id === id);
			if (!file) return no(404, "gone", "There is no such file in this project.");
			if (files.gone({ files: [file] }).length) return no(404, "missing", `"${file.name}" is not where it was.`);
			const real = await files.find(project, file.path).catch((error) => {
				if (error?.name !== "Refusal") throw error;
				return null;
			});
			if (!real) return no(403, "closed", `"${file.name}" lies outside the folders that are opened.`);
			await sendFile(request, response, real);
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, 404, "gone", error.message);
			else if (error?.code === "ENOENT") refuse(response, 404, "missing", "The file is not where it was.");
			else refuse(response, 503, "trouble", `The file can't be read now (${error?.code ?? "unknown"}).`);
		}
		return true;
	};
}
