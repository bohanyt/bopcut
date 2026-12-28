// The steps of the server's projects over HTTP, with nothing but the runtime's own `node:http`.
// A server that has its own way of taking requests mounts `handler`; `serve` is a whole server for
// a tool or a check.
//
//   GET  {prefix}/{project}             the text the writers go on from: a line of JSON
//                                       ({ v, build, line, last, answered }), a line break, the text
//   GET  {prefix}/{project}/steps       ?writer=&after=&line=  what happens, as it happens (frames.js).
//                                       The answer stays open; nothing is sent while nothing happens.
//   POST {prefix}/{project}/steps       a step as its JSON. The answer is the module's: accepted,
//                                       refused, known, gap, bad, or held while the disk can't take it
//   POST {prefix}/{project}/save        stores the text now
//
// `?build=` on any of them names the caller's build of the module; another one than the server's is
// told so (409) and nothing is done: the two would not apply a step the same way.
//
// Only pages of this same server may call: a request another site made a browser send is refused.

import { createServer } from "node:http";
import { failure } from "../web/host/message.js";
import { whyNotWritten } from "./disk.js";
import { frame } from "./frames.js";

const encoder = new TextEncoder();
/** A step can hold a pasted scene; more than this is no step. */
const LARGEST_STEP = 64 * 1024 * 1024;
const STATUS = { call: 400, gone: 404, notOurs: 409, taken: 409, build: 409, damage: 422, trouble: 503, again: 503 };

function foreign(request) {
	const { origin, host } = request.headers;
	if (origin) {
		try {
			return new URL(origin).host !== host;
		} catch {
			return true;
		}
	}
	const site = request.headers["sec-fetch-site"];
	return site !== undefined && site !== "same-origin" && site !== "none";
}

function answer(response, status, head, body) {
	const line = encoder.encode(`${JSON.stringify(head)}\n`);
	response.writeHead(status, {
		"content-type": "application/octet-stream",
		"content-length": line.length + (body?.length ?? 0),
		"cache-control": "no-store",
	});
	response.write(line);
	response.end(body);
}

function refuse(response, error) {
	const kind = error?.kind ?? "broken";
	const why = error?.name === "Refusal" ? error.message : error?.code ? whyNotWritten(error) : `The server failed: ${error?.message ?? error}`;
	if (response.headersSent) response.end();
	else answer(response, STATUS[kind] ?? 500, failure(kind, why));
}

function bodyOf(request) {
	return new Promise((resolve, reject) => {
		const parts = [];
		let length = 0;
		request.on("data", (part) => {
			length += part.length;
			if (length > LARGEST_STEP) {
				reject(Object.assign(Error("This is too large to be a step."), { name: "Refusal", kind: "call" }));
				request.destroy();
			} else parts.push(part);
		});
		request.on("end", () => {
			const out = new Uint8Array(length);
			let at = 0;
			for (const part of parts) {
				out.set(part, at);
				at += part.length;
			}
			resolve(out);
		});
		request.on("error", reject);
	});
}

/** Answers a function `(request, response)` that answers true when the request was for the steps. */
export function handler(rooms, { prefix = "/steps" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const url = new URL(request.url, "http://server");
		if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return false;
		try {
			const [id, what, ...more] = url.pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			const call = `${request.method} ${what ?? ""}`;
			if (foreign(request)) answer(response, 403, failure("call", "Only this server's own pages may ask for this."));
			else if (!id || more.length || !["GET ", "GET steps", "POST steps", "POST save"].includes(call))
				answer(response, 404, failure("call", "There is nothing at this address."));
			else if (url.searchParams.get("build") && url.searchParams.get("build") !== rooms.build)
				answer(response, 409, failure("build", "The server runs another version of the editor.", { build: rooms.build }));
			else if (call === "GET ") {
				const { head, text } = await (await rooms.open(id)).load();
				answer(response, 200, head, text);
			} else if (call === "POST steps") {
				const step = await bodyOf(request);
				answer(response, 200, await (await rooms.open(id)).propose(step));
			} else if (call === "POST save") {
				const stored = await (await rooms.open(id)).flush();
				answer(response, stored.ok ? 200 : (STATUS[stored.kind] ?? 500), { v: 1, ...stored });
			} else listen(await rooms.open(id), url, response);
		} catch (error) {
			refuse(response, error);
		}
		return true;
	};
}

function listen(room, url, response) {
	response.writeHead(200, {
		"content-type": "application/octet-stream",
		"cache-control": "no-store",
		"x-accel-buffering": "no",
	});
	response.flushHeaders();
	let over = false;
	const leave = room.join({
		writer: url.searchParams.get("writer") ?? "",
		after: Number(url.searchParams.get("after") ?? 0) || 0,
		line: url.searchParams.get("line") ?? "",
		send(head, body) {
			if (over) return;
			response.write(frame(head, body));
			if (head.e === "load" || head.e === "again") {
				over = true;
				response.end();
			}
		},
	});
	response.on("close", () => {
		over = true;
		leave();
	});
}

/**
 * A server of its own, on this computer only. Answers `{ url, port, close() }`; `url` is what
 * `httpLink` takes. Port 0 takes a free one.
 */
export function serve(rooms, { port = 0, host = "127.0.0.1", prefix = "/steps" } = {}) {
	const handle = handler(rooms, { prefix });
	const server = createServer((request, response) => {
		handle(request, response).then(
			(taken) => {
				if (taken) return;
				response.writeHead(404);
				response.end();
			},
			() => response.destroy(),
		);
	});
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => {
			const at = server.address().port;
			resolve({
				server,
				port: at,
				url: `http://${host}:${at}${prefix}`,
				/** Ends every connection, as a lost network does, and leaves the server up. */
				cut() {
					server.closeAllConnections();
				},
				close() {
					server.closeAllConnections();
					return new Promise((done) => server.close(done));
				},
			});
		});
	});
}
