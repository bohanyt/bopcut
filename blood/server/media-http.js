// The files of the projects over HTTP, for the pages of this same server on this computer.
//
//   GET       {prefix}/{project}         the files of the bin, as JSON: { ok: true, files: [{ id, name,
//                                        kind, duration, width, height, fps, audio, words, missing,
//                                        stamp }] }. "stamp" changes when the file is another one.
//                                        No paths: where a file lies is the server's alone. "for" says of a
//                                        mask or of what is behind a box that it is no material of the person
//                                        "fonts" beside them, when there are any: those of the packs
//                                        (packs.js) and the fetched ones (fonts.js), [{ id, family, weight,
//                                        italic, stamp }]. Their bytes are
//                                        at {prefix}/{project}/{id} too, and "stamp" changes with them
//   GET, HEAD {prefix}/{project}/{id}    the bytes of one of them, whole (200) or a part (206)
//             {prefix}/{project}/{id}?light=1   the small copy of a large video, for a preview that
//                                        moves (small.js). 404 while there is none; asking starts
//                                        nothing. The list says "small":true when it is there
//   PUT       {prefix}/{project}?name=   the bytes of a file the page sends: { ok: true, media, name, … }.
//                                        With "&once=1" one that the project has already, with this name and
//                                        these bytes, is not kept again: { ok: true, media, same: true }.
//                                        `duration`, `width` and `height` beside `name` are used
//                                        where the server can't read the file itself (no ffprobe);
//                                        `for=mask` says it is the mask of a cutout, `for=plate` what is behind a box.
//                                        `remake=MARK`: the page can't play it, so an MP4 is made
//                                        of it that every browser plays (playable.js), and it is
//                                        answered as the message `remade`, which the page sends
//                                        first and then again until it is done: { do: "remade", of: MARK,
//                                        name }. `wanted` says that the bytes are needed. MARK tells
//                                        the file from others, `from` is where the person has it;
//                                        `found=ID` takes it for the missing file ID, as the message `found` does:
//                                        what is answered is the same, and `over=1` says "over":true
//   POST      {prefix}/{project}         a message of the package `media`, as {"do":"add","path":"…"}:
//                                        add, found, rename, remove, list, words, said, link, fetch, search,
//                                        chat
//                                        (media/README.md). A `found` that is refused says beside the
//                                        reason which files it may be: { was, may: [{ path, name, folder,
//                                        kind, duration, width, height, bytes, over }] }, an empty `may`
//                                        when there is none of that name, and `unfit` when none of them
//                                        can be taken. One that is done says which others came back from
//                                        the same folder, `also`, and which may have, `left`: [{ media,
//                                        name, was, may }]. What is still being fetched from a link is
//                                        answered with 202 and { ok: true, fetching: { part, left, bytes } }:
//                                        a share, seconds and bytes, each where it is known. The same
//                                        message again waits on, with "stop":true it ends;
//                                        or {"do":"still","media":ID,"second":6.5}: the picture a
//                                        video shows then comes into the bin;
//                                        or {"do":"take","media":[IDs]}: these files leave the bin and can come back:
//                                        { ok: true, gone: [IDs], stay: [IDs], keys }, `stay` as clips need them, and
//                                        `keys` those by which the others come back (projects-http.js);
//                                        or {"do":"full"}: { full: { ID: { is, part, left, bytes, why } } }, what
//                                        becomes of the full version of each small copy from a link: `is` is
//                                        "coming", "stopped" or "failed". It waits a moment, and is answered as
//                                        a `fetch` is while one is coming. With "media":ID that one is begun,
//                                        also when it failed or was stopped, and with "stop":true as well the
//                                        small copy stays;
//                                        or {"do":"font","family":"Open Sans"}: fetches a font that a text
//                                        of the project names and that is not here (fonts.js);
//                                        {"do":"fonts"}: waits for those that come by themselves for a
//                                        project that was just opened from a file, and names them;
//                                        {"do":"carry","from":PROJECT,"text":…}: clips that were copied in
//                                        another project, with the files they play brought into this one:
//                                        { text, brought } (carry.js);
//                                        or {"do":"small"}: { on, chosen, files, bytes, left, why } of
//                                        the small copies of all projects, and `here`: { files, seconds,
//                                        bytes }, how many videos of this one have none yet, how long
//                                        that takes and how much space, about. `chosen` is false until
//                                        a person said yes or no: then the page offers it. "on" turns the making on or
//                                        off, "clear":true takes them away, "pause":60 makes none
//                                        for so many seconds: a page that exports says it again
//                                        before they are over, and "pause":0 at its end
//
// When the bin changes, by a page or an agent, everybody who listens to the project hears it on the
// stream of the steps: { "e": "files" }, which a seat tells as `files`.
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

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { open, rm, stat, statfs } from "node:fs/promises";
import { notLocal } from "./agent-http.js";
import { carry } from "./carry.js";
import { whyNotWritten } from "./disk.js";
import { shelfOf } from "./fonts.js";
import { SHIPPED } from "../web/fonts/list.js";
import { bodyOf, foreign } from "./http.js";
import { isLarge } from "./small.js";

const encoder = new TextEncoder();
/** How much of a file is held at once for one request. */
const PIECE = 256 * 1024;
/** What stays free on the disk after a file was sent. */
const SPARE = 256 * 1024 * 1024;
/** The words of a long recording are the largest message. */
const LARGEST = 32 * 1024 * 1024;
/** How long the rest of a refused file is read before the connection is cut. */
const LINGER = 3000;
const MESSAGES = ["add", "found", "rename", "remove", "list", "words", "said", "still", "fetch", "link", "search", "chat", "renew", "remade"];
const TYPES = {
	mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
	mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
	png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml", lottie: "application/zip",
	glb: "model/gltf-binary",
	cube: "text/plain; charset=utf-8",
	ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2",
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

export function say(response, status, value, headers) {
	const body = encoder.encode(JSON.stringify(value));
	response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": body.length, "cache-control": "no-store", ...GUARDS, ...headers });
	response.end(body);
}

export const refuse = (response, status, kind, why, headers) => say(response, status, { ok: false, kind, why }, headers);

/** Reads and forgets what the caller still sends, so that it hears the refusal, but not for long. */
export function turnAway(request) {
	if (request.complete) return;
	const cut = setTimeout(() => request.destroy(), LINGER);
	cut.unref?.();
	request.once("close", () => clearTimeout(cut));
	request.resume();
}

/** The message the page sends, as JSON. */
export async function messageOf(request, response) {
	const bytes = await bodyOf(request, response, LARGEST, "This is too large for a message.");
	let value = null;
	try {
		value = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		// Told below.
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) throw Object.assign(Error("The body is not a JSON object."), { name: "Refusal", kind: "call", status: 400 });
	return value;
}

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

/** Another one when the bin has another file under the same id. */
const stampOf = ({ path = "", bytes = 0 }) => createHash("sha256").update(`${bytes} ${path}`).digest("base64url").slice(0, 10);

/** The families that come with the editor. */
const COMES = new Set(SHIPPED.map(([family]) => family.toLowerCase()));

/** What the page may know of a file of the bin. */
function shown(file, gone, small) {
	const { id, name, kind, duration, width, height, fps, audio, words, heard, link, credit, light, family, weight, italic, original, for: role } = file;
	return { id, name, kind, duration, width, height, fps, audio, words, heard, link, credit, light, family, weight, italic, stamp: stampOf(file), ...(original && { original: true }), ...(role && { for: role }), ...(gone.has(id) && { missing: true, bytes: file.bytes }), ...(small.has(id) && { small: true }) };
}

/** The files with a small copy, by id. For the large ones without, one is made, and the page hears of it. */
async function smallOf(agents, project, all) {
	const out = new Set();
	const { small, files, rooms } = agents;
	if (!small?.on) return out;
	for (const file of all.filter(isLarge)) {
		const real = await files.find(project, file.path).catch(() => null);
		if (!real) continue;
		if (await small.ready(real)) out.add(file.id);
		else await small.want(real, () => rooms.tell?.(project, { e: "files" }), workOf(file));
	}
	return out;
}

/** How many pixels a video has in all its frames. */
const workOf = ({ width, height, duration = 0, fps }) => width * height * duration * (fps || 30);

/** The small copies of all projects: how many there are, whether they are made, and what this project still lacks. */
async function doSmall(response, { small, rooms, files, outside }, project, { on, clear, pause }) {
	if ((on !== undefined && typeof on !== "boolean") || (clear !== undefined && typeof clear !== "boolean") || (pause !== undefined && !(pause >= 0 && pause <= 600)))
		return refuse(response, 400, "call", '"on" and "clear" are true or false, and "pause" is a number of seconds, 600 at most.');
	if (on !== undefined) small.set({ on });
	if (clear) await small.clear();
	if (pause !== undefined) small.pause(pause);
	// The page asks for the list again: that has the copies made, or tells it that there are none now.
	if (on !== undefined || clear) rooms.tell?.(project, { e: "files" });
	const large = [];
	for (const file of (outside.kept(project, "media")?.files ?? []).filter(isLarge)) {
		const path = await files.find(project, file.path).catch(() => null);
		if (path) large.push({ path, work: workOf(file), seconds: file.duration });
	}
	say(response, 200, { ok: true, ...(await small.state()), here: await small.ahead(large) });
}

/** The name of a file's bytes: another one when they are others. */
const tagOf = (about) => `"${about.ino.toString(36)}-${about.size.toString(36)}-${about.mtimeNs.toString(36)}"`;

/** The same of a small copy. Its time says when it was used last, so it changes while somebody reads it: its bytes never do. */
const smallTagOf = (about) => `"${about.ino.toString(36)}-${about.size.toString(36)}-small"`;

/** Sends a file, whole or the part that is asked for. `tagged` gives the name of its bytes. */
export async function sendFile(request, response, path, tagged = tagOf) {
	const file = await open(path, "r");
	try {
		const about = await file.stat({ bigint: true });
		const size = Number(about.size);
		const tag = tagged(about);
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

/** Writes what the caller sends to a new file, as it comes: a file of any length takes no memory. It is on the disk then: a page lets go of a recording after this. */
export function store(request, path) {
	return new Promise((resolve, reject) => {
		const out = createWriteStream(path, { flags: "wx", flush: true });
		let failed = null;
		out.on("error", (error) => {
			failed ??= error;
		});
		// Only after this is the file free to be moved or taken away.
		out.on("close", () => (failed ? reject(failed) : resolve()));
		const left = () => {
			if (request.readableEnded) return;
			failed ??= Object.assign(Error("The caller left."), { left: true });
			out.destroy();
		};
		request.on("close", left);
		if (request.destroyed) left();
		else request.pipe(out);
	});
}

/** Takes a file the page sends into the project's folder, and into the bin. */
async function takeFile(request, response, agents, project, asked) {
	const { files } = agents;
	const name = asked.get("name") ?? "";
	const refused = (status, kind, why) => {
		refuse(response, status, kind, why);
		turnAway(request);
	};
	if (!name.trim()) return refused(400, "call", 'The name of the file is missing, as "?name=take%201.mp4".');
	const length = request.headers["content-length"] === undefined ? null : Number(request.headers["content-length"]);
	if (length === 0) return refused(400, "call", "The file is empty.");
	const { bavail, bsize } = await statfs(files.root);
	if (length !== null && length > bavail * bsize - SPARE) return refused(507, "full", "There is not enough room on the disk for this file.");
	const part = await files.place(project);
	try {
		await store(request, part);
	} catch (error) {
		await files.drop(project, part);
		// A page that left in the middle: what came is gone, and nobody is there to hear it.
		if (error.left) return response.destroy();
		return refused(error.code === "ENOSPC" ? 507 : 503, error.code === "ENOSPC" ? "full" : "trouble", whyNotWritten(error));
	}
	const mark = asked.get("remake");
	if (mark) return answer(response, await agents.remade(project, { of: mark, name, original: asked.get("from") || undefined }, part));
	const known = {};
	for (const key of ["duration", "width", "height"]) if (Number(asked.get(key)) > 0) known[key] = Number(asked.get(key));
	const media = asked.get("found");
	answer(response, await (media ? agents.receivedFor(project, part, name, known, { media, over: asked.get("over") === "1" }) : agents.received(project, part, name, known, asked.get("for") ?? "", "page", asked.get("once") === "1")));
}

/** Says what came of a message of `media`. */
function answer(response, result) {
	if (result.ok) return say(response, 200, { ok: true, ...result.got, ...(result.text && { text: result.text }) });
	if (result.fetching) return say(response, 202, { ok: true, fetching: result.fetching });
	const { why, was, may, unfit } = result;
	say(response, 422, { ok: false, kind: "call", why, ...(may && { may, was, ...(unfit && { unfit }) }) });
}

/** Does a message of `media` for the page. */
async function doMessage(request, response, agents, project) {
	const { do: asked, ...fields } = await messageOf(request, response);
	const name = String(asked ?? "").replace(/^media\./, "");
	if (name === "small") return doSmall(response, agents, project, fields);
	if (!MESSAGES.includes(name) && !["full", "font", "fonts", "carry", "take"].includes(name)) return refuse(response, 400, "call", `"do" is one of: ${[...MESSAGES, "full", "small", "font", "fonts", "carry", "take"].join(", ")}.`);
	let result;
	if (name === "found") result = await agents.foundFor(project, fields);
	else if (name === "remade") result = await agents.remade(project, fields);
	else if (name === "full") result = await agents.fullFor(project, fields);
	else if (name === "font") result = await agents.fontFor(project, fields.family);
	else if (name === "fonts") result = await agents.fetchedFonts(project);
	else if (name === "carry") result = { ok: true, got: await carry(agents, project, fields) };
	else if (name === "still") result = await agents.still(project, fields.media, fields.second);
	else if (name === "take") result = await agents.takeFor(project, fields.media);
	else {
		// What the page brought in for a step that came to nothing was never the person's: it goes for good.
		const { brought, ...sent } = fields;
		const answer = await agents.tool("do", { project, ops: [{ ...(name === "remove" ? sent : fields), do: `media.${name}` }] }, "page");
		result = answer.results?.[0] ?? answer;
		if (result.ok && name === "remove" && brought === true) await agents.removed.end(({ key }) => key === `file/${project}/${fields.media}`);
	}
	answer(response, result);
}

/**
 * Answers a function `(request, response)` that answers true when the request was for a file.
 * `agents` has the opened folders (`files`) and what is kept beside each project (`outside`), and
 * does the messages of `media` (agents.js).
 */
export function mediaHandler(agents, { prefix = "/media" } = {}) {
	const { files, outside = files.outside } = agents;
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		try {
			const no = (...why) => {
				refuse(response, ...why);
				turnAway(request);
				return true;
			};
			if (notLocal(request)) return no(403, "call", "Only programs on this computer may ask for this.");
			if (foreign(request)) return no(403, "call", "Only this editor's own pages may ask for this.");
			let project, id, more;
			try {
				[project, id, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			} catch {
				return no(400, "call", "The address can't be read.");
			}
			if (!project || id === "" || more.length) return no(404, "gone", `There is nothing at this address. The files of a project are at ${base}/PROJECT.`);
			const allowed = id === undefined ? ["GET", "HEAD", "PUT", "POST"] : ["GET", "HEAD"];
			if (!allowed.includes(request.method)) return no(405, "call", `Send ${allowed.join(", ")}.`, { allow: allowed.join(", ") });
			if (request.method === "PUT" || request.method === "POST") {
				if (!(await agents.rooms.list()).includes(project)) return no(404, "gone", "There is no such project.");
				if (request.method === "PUT") await takeFile(request, response, agents, project, searchParams);
				else await doMessage(request, response, agents, project);
				return true;
			}
			// A page that opens a project finds nothing in it that a server before this one left half done.
			if (id === undefined) await files.coming?.clear(project);
			// Files that the list lost come back first, as long as that is quick. Else the page hears of each.
			const back = id === undefined && agents.takeUp?.(project);
			if (back) await Promise.race([back, new Promise((done) => setTimeout(done, 4000).unref())]);
			// One that a clip plays again though it was thrown away is back before anybody is told that it is missing.
			if (id === undefined && outside.away(project).length) await agents.removed.played(project).catch((error) => console.warn(`The files that ${project} plays again were not looked for: ${error.message}`));
			const bin = outside.kept(project, "media");
			const all = Array.isArray(bin?.files) ? bin.files : [];
			if (id === undefined) {
				const gone = new Set(files.gone(bin));
				const small = await smallOf(agents, project, all.filter(({ id }) => !gone.has(id)));
				agents.packs?.readForPage();
				// Other weights of the editor's own families are for a project that was drawn with them before (takeover.js): in
				// any other a text would be another one as soon as somebody takes such a project over.
				const fonts = shelfOf(agents).filter(({ family }) => bin?.weights || !COMES.has(family.toLowerCase())).map(({ path: _, pack: _pack, ...font }) => font);
				say(response, 200, { ok: true, files: all.map((file) => shown(file, gone, small)), ...(fonts.length && { fonts }) });
				return true;
			}
			if (id.startsWith("pack~")) {
				const font = agents.packs?.fonts().find((one) => one.id === id);
				const path = font && agents.packs.still(font);
				if (!path) return no(404, "gone", "There is no such font in the packs.");
				await sendFile(request, response, path);
				return true;
			}
			if (id.startsWith("font~")) {
				const { path } = agents.fonts?.fonts().find((one) => one.id === id) ?? {};
				if (!path) return no(404, "gone", "This font is not here any more.");
				await sendFile(request, response, path);
				return true;
			}
			// Who began to read a light copy goes on with it, though its full version is there.
			const isSmall = searchParams.get("light") === "1";
			const before = isSmall ? null : agents.leaving?.(project, id);
			const wanted = request.headers["if-match"];
			if (before && wanted !== undefined) {
				const about = await stat(before, { bigint: true }).catch(() => null);
				if (about && names(wanted, tagOf(about), false)) {
					agents.stillRead(project, id);
					await sendFile(request, response, before);
					return true;
				}
			}
			const file = all.find((one) => one.id === id);
			if (!file) return no(404, "gone", "There is no such file in this project.");
			if (files.gone({ files: [file] }).length) return no(404, "missing", `"${file.name}" is not where it was.`);
			const real = await files.find(project, file.path).catch((error) => {
				if (error?.name !== "Refusal") throw error;
				return null;
			});
			if (!real) return no(403, "closed", `"${file.name}" lies outside the folders that are opened.`);
			const at = isSmall ? isLarge(file) && (await agents.small?.ready(real)) : real;
			if (!at) return no(404, "none", `"${file.name}" has no small copy.`);
			await sendFile(request, response, at, isSmall ? smallTagOf : tagOf);
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, error.status ?? 404, error.status ? error.kind : "gone", error.message);
			else if (error?.code === "ENOENT") refuse(response, 404, "missing", "The file is not where it was.");
			else refuse(response, 503, "trouble", `The file can't be read now (${error?.code ?? "unknown"}).`);
		}
		return true;
	};
}
