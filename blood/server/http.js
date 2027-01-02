// The steps of the server's projects over HTTP, with nothing but the runtime's own `node:http`.
// A server that has its own way of taking requests mounts `handler`; `serve` is a whole server for
// a tool or a check.
//
//   GET  {prefix}/{project}             the text the writers go on from: a line of JSON
//                                       ({ v, build, line, last, answered }), a line break, the text
//   GET  {prefix}/{project}/steps       ?writer=&after=&line=  what happens, as it happens (frames.js).
//                                       The answer stays open; nothing is sent while nothing happens.
//                                       Asked as a WebSocket each event is a message (socket.js): pages do that
//   POST {prefix}/{project}/steps       a step as its JSON. The answer is the module's: accepted,
//                                       refused, known, gap, bad, or held while the disk can't take it
//   POST {prefix}/{project}/save        stores the text now
//
// `?build=` on any of them names the caller's build of the module; one the server does not know is
// told so (409) and nothing is done: the two would not apply a step the same way.
//
// Only pages of this same server on this computer may call: a request another site made a browser send is refused, also
// when that site has a name that points to this computer.
//
// Two limits keep one caller from filling the server's memory. A step larger than `largestStep` is
// refused at once (413): the reason goes out, what the caller still sends is thrown away as it
// comes, and the connection ends then. A listener that does not read what it is sent is let go when
// more than `slowLimit` bytes wait for it for longer than `slowAfter` milliseconds; it listens again
// from the step it has when it is back, as after any lost connection.

import { createServer } from "node:http";
import { failure } from "../web/host/message.js";
import { whyNotWritten } from "./disk.js";
import { frame } from "./frames.js";
import { taken, turnedAway } from "./socket.js";

const encoder = new TextEncoder();
/** A step can hold a pasted scene; more than this is no step. */
const LARGEST_STEP = 64 * 1024 * 1024;
const STATUS = { call: 400, gone: 404, notOurs: 409, taken: 409, build: 409, elsewhere: 409, damage: 422, trouble: 503, again: 503 };
const SLOW_LIMIT = 16 * 1024 * 1024;
const SLOW_AFTER = 15000;
/** How long the rest of a refused body is waited for before the connection is cut. */
const LINGER = 10000;
/** A caller that stops in the middle of what it sends, as a phone that left the network, is let go after so long. */
const SILENT = 120000;
const HERE = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const HERE_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Whether a browser sent this for a page of another site. */
export function foreign(request) {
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

/** Whether the request does not come from this computer, to this computer by its own name. */
export function notLocal(request) {
	if (!HERE.has(request.socket?.remoteAddress ?? "")) return true;
	try {
		return !HERE_NAMES.has(new URL(`http://${request.headers.host}`).hostname);
	} catch {
		return true;
	}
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

const whyOf = (error) => (error?.name === "Refusal" ? error.message : error?.code ? whyNotWritten(error) : `The server failed: ${error?.message ?? error}`);

function refuse(response, error) {
	const kind = error?.kind ?? "broken";
	const why = whyOf(error);
	if (response.headersSent) response.end();
	else answer(response, error?.status ?? STATUS[kind] ?? 500, failure(kind, why));
}

/** The whole body, or a refusal (413) when it is larger than `largest`: see the limits above. */
export function bodyOf(request, response, largest, tooMuch = "This is too large to be a step.") {
	return new Promise((resolve, reject) => {
		const parts = [];
		let length = 0;
		const tooLarge = () => {
			// The caller hears why: the answer goes out now, and the rest of what it sends is read
			// and thrown away, never kept. When all of it has come the connection is as good as
			// before, and the caller's next request may use it; one that never ends is cut after a while.
			request.off("data", take);
			request.off("end", whole);
			parts.length = 0;
			const cut = setTimeout(() => request.destroy(), LINGER);
			cut.unref?.();
			request.once("end", () => clearTimeout(cut));
			request.once("close", () => clearTimeout(cut));
			request.resume();
			reject(Object.assign(Error(tooMuch), { name: "Refusal", kind: "call", status: 413 }));
		};
		const take = (part) => {
			length += part.length;
			if (length > largest) tooLarge();
			else parts.push(part);
		};
		const whole = () => {
			const out = new Uint8Array(length);
			let at = 0;
			for (const part of parts) {
				out.set(part, at);
				at += part.length;
			}
			resolve(out);
		};
		request.on("error", reject);
		// A page that was killed says nothing more, also when that was before anybody listened here.
		const left = () => reject(Object.assign(Error("The caller left."), { left: true }));
		if (request.destroyed) return left();
		request.on("close", left);
		if (Number(request.headers["content-length"]) > largest) return tooLarge();
		request.on("data", take);
		request.on("end", whole);
	});
}

/** Answers a function `(request, response)` that answers true when the request was for the steps. */
export function handler(rooms, { prefix = "/steps", largestStep = LARGEST_STEP, slowLimit = SLOW_LIMIT, slowAfter = SLOW_AFTER } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const url = new URL(request.url, "http://server");
		if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return false;
		try {
			const [id, what, ...more] = url.pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			const call = `${request.method} ${what ?? ""}`;
			if (notLocal(request) || foreign(request)) answer(response, 403, failure("call", "Only this server's own pages may ask for this."));
			else if (!id || more.length || !["GET ", "GET steps", "POST steps", "POST save"].includes(call))
				answer(response, 404, failure("call", "There is nothing at this address."));
			else if (isOther(rooms, url))
				answer(response, 409, failure("build", "The server runs another version of the editor.", { build: rooms.build }));
			else if (call === "GET ") {
				const { head, text } = await (await rooms.open(id)).load();
				answer(response, 200, head, text);
			} else if (call === "POST steps") {
				const step = await bodyOf(request, response, largestStep);
				answer(response, 200, await (await rooms.open(id)).propose(step));
			} else if (call === "POST save") {
				const stored = await (await rooms.open(id)).flush();
				answer(response, stored.ok ? 200 : (STATUS[stored.kind] ?? 500), { v: 1, ...stored });
			} else {
				const room = await rooms.open(id);
				response.writeHead(200, {
					"content-type": "application/octet-stream",
					"cache-control": "no-store",
					"x-accel-buffering": "no",
				});
				response.flushHeaders();
				listen(room, url, response, { slowLimit, slowAfter });
			}
		} catch (error) {
			refuse(response, error);
		}
		return true;
	};
}

/** Whether the caller runs a build of the module that the server does not know. */
function isOther(rooms, url) {
	const build = url.searchParams.get("build");
	return !!build && !(rooms.knows?.(build) ?? build === rooms.build);
}

/** Answers a function `(request, socket)` for the "upgrade" of a server: `GET {prefix}/{project}/steps` as a WebSocket. */
export function upgrader(rooms, { prefix = "/steps", slowLimit = SLOW_LIMIT, slowAfter = SLOW_AFTER } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function upgrade(request, socket) {
		let out = null;
		try {
			const url = new URL(request.url, "http://server");
			const [id, what, ...more] = url.pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			if (notLocal(request) || foreign(request)) return turnedAway(socket, 403);
			if (!url.pathname.startsWith(`${base}/`) || !id || what !== "steps" || more.length) return turnedAway(socket, 404);
			out = taken(request, socket);
			if (!out) return;
			// A page is not told why a socket was refused, so it is taken and told then.
			if (isOther(rooms, url)) throw Object.assign(Error("The server runs another version of the editor."), { name: "Refusal", kind: "build" });
			listen(await rooms.open(id), url, out, { slowLimit, slowAfter });
		} catch (error) {
			if (!out) return socket.destroy();
			out.write(frame({ e: "failed", kind: error?.kind ?? "broken", why: whyOf(error) }));
			out.end();
		}
	};
}

function listen(room, url, response, { slowLimit, slowAfter }) {
	// It went away while the project was opened.
	if (response.destroyed) return;
	let over = false;
	let leave = null;
	/** Since when what was written waits to go out. 0: it goes out. */
	let waitingSince = 0;
	const send = (head, body) => {
		if (over) return;
		if (waitingSince && response.writableLength > slowLimit && Date.now() - waitingSince > slowAfter) {
			// This listener does not read. It is let go, and what waited for it with it.
			over = true;
			leave?.();
			response.destroy();
			return;
		}
		if (response.write(frame(head, body))) waitingSince = 0;
		else if (!waitingSince) waitingSince = Date.now();
		if (head.e === "load" || head.e === "again") {
			over = true;
			response.end();
		}
	};
	response.on("drain", () => {
		waitingSince = 0;
	});
	leave = room.join({
		writer: url.searchParams.get("writer") ?? "",
		after: Number(url.searchParams.get("after") ?? 0) || 0,
		line: url.searchParams.get("line") ?? "",
		send,
	});
	response.on("close", () => {
		over = true;
		leave();
	});
	// It was let go while it was sent what it missed.
	if (over) leave();
}

/** Ends a request of which nothing came between two looks. However long the whole of it takes. */
function endWhenSilent(request, every) {
	let read = -1;
	const look = setInterval(() => {
		if (request.complete) return clearInterval(look);
		if (request.socket.bytesRead === read) request.destroy();
		read = request.socket.bytesRead;
	}, every);
	look.unref();
	request.once("close", () => clearInterval(look));
}

/**
 * A server of its own, on this computer only. Answers `{ url, port, close() }`; `url` is what
 * `httpLink` takes. Port 0 takes a free one. `also` are more functions like `handler`'s, asked in
 * their order for what was not for the steps (the agents' calls, agent-http.js). `upgrades` are functions
 * `(request, socket)`, asked first for who wants a socket; they answer whether it was for them.
 */
export function serve(rooms, { port = 0, host = "127.0.0.1", prefix = "/steps", also = [], upgrades = [], silentAfter = SILENT, ...limits } = {}) {
	const steps = handler(rooms, { prefix, ...limits });
	const handle = async (request, response) => {
		if (await steps(request, response)) return true;
		for (const other of also) if (await other(request, response)) return true;
		return false;
	};
	// Some callers offer HTTP/2 with every request ("Upgrade: h2c"). Those are answered as any other.
	const shouldUpgradeCallback = ({ headers }) => String(headers.upgrade).toLowerCase() === "websocket";
	// Node would end every request that takes longer than five minutes, as a film from a phone does. The head of one still has to
	// come within a minute: left out, it would have no end either.
	const server = createServer({ shouldUpgradeCallback, requestTimeout: 0, headersTimeout: 60000 }, (request, response) => {
		if (request.method !== "GET" && request.method !== "HEAD") endWhenSilent(request, silentAfter);
		handle(request, response).then(
			(taken) => {
				if (taken) return;
				response.writeHead(404);
				response.end();
			},
			() => response.destroy(),
		);
	});
	const sockets = new Set();
	const upgrade = upgrader(rooms, { prefix, ...limits });
	server.on("upgrade", (request, socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		if (!upgrades.some((other) => other(request, socket))) upgrade(request, socket);
	});
	const cut = () => {
		server.closeAllConnections();
		for (const socket of sockets) socket.destroy();
	};
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => {
			const at = server.address().port;
			resolve({
				server,
				port: at,
				url: `http://${host}:${at}${prefix}`,
				/** The server's address, without the place of the steps. */
				at: `http://${host}:${at}`,
				/** Ends every connection, as a lost network does, and leaves the server up. */
				cut,
				close() {
					cut();
					return new Promise((done) => server.close(done));
				},
			});
		});
	});
}
