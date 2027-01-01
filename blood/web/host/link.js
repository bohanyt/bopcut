// How a page, or a tool on the same computer, reaches the server: the link a seat (seat.js) needs.
//
//   load()                    the text the writers go on from: { head: { build, line, last, answered }, text }
//   post(step)                proposes a step; answers the first line of the server's answer
//   listen(ask, onEvent)      ask: { writer, after, line }. onEvent(head, body) gets the events of
//                             the server's room in their order, and { e: "closed" } when no more come.
//                             Answers { close() }.
//
// This file runs in a page: it uses nothing of the server. Code that runs in the server itself has
// the same calls without a socket (`directLink` of server/link.js).

import { FrameReader } from "./frames.js";
import { decode } from "./message.js";

export class LinkError extends Error {
	constructor(kind, why) {
		super(why);
		this.name = "LinkError";
		this.kind = kind;
	}
}

/**
 * `base` is the address the server's steps are under, as "http://127.0.0.1:3127/steps". `build` is
 * the hash of this side's module: a server that does not know this build says so instead of taking
 * steps. A page with an interface module gives the hash of that module; the server is told of it
 * when it starts (`builds` of `Rooms`, `--with` of run.js).
 */
export function httpLink(base, id, { build = "", fetch: given, Socket = given ? undefined : globalThis.WebSocket, handshake = 4000 } = {}) {
	const fetch = given ?? globalThis.fetch;
	/** So often in a row the server was there and took no socket. Once can be chance, when it was just starting. */
	let refused = Socket ? 0 : 2;
	const at = `${base.replace(/\/+$/, "")}/${encodeURIComponent(id)}`;
	const query = (fields) => new URLSearchParams({ ...fields, ...(build && { build }) }).toString();
	const answerOf = async (response) => {
		const bytes = new Uint8Array(await response.arrayBuffer());
		return decode(bytes);
	};
	return {
		build,

		async load() {
			let response;
			try {
				response = await fetch(`${at}?${query({})}`, { cache: "no-store" });
			} catch (error) {
				throw new LinkError("offline", error.message);
			}
			const { head, body } = await answerOf(response);
			if (!response.ok || head.ok === false) throw new LinkError(head.kind ?? "closed", head.why ?? `the server answered ${response.status}`);
			return { head, text: body };
		},

		async post(step) {
			let response;
			try {
				response = await fetch(`${at}/steps?${query({})}`, { method: "POST", body: step, cache: "no-store" });
			} catch (error) {
				throw new LinkError("offline", error.message);
			}
			return (await answerOf(response)).head;
		},

		listen(ask, onEvent) {
			const stop = new AbortController();
			const address = `${at}/steps?${query({ writer: ask.writer, after: String(ask.after ?? 0), line: ask.line ?? "" })}`;
			let socket = null;
			let closed = false;
			const end = () => {
				if (closed) return;
				closed = true;
				stop.abort();
				socket?.close();
				onEvent({ e: "closed" }, null);
			};
			const frames = new FrameReader();
			const take = (bytes) => {
				for (const { head, body } of frames.push(bytes)) if (!closed) onEvent(head, body);
			};
			/** Hears it all through a socket. Answers whether there was one. */
			let isLate = false;
			const bySocket = () =>
				new Promise((done) => {
					let late;
					const url = new URL(address, globalThis.location?.href);
					url.protocol = url.protocol.replace("http", "ws");
					let opened = false;
					socket = new Socket(url);
					socket.binaryType = "arraybuffer";
					socket.onopen = () => {
						opened = true;
						clearTimeout(late);
						refused = 0;
					};
					socket.onmessage = ({ data }) => {
						try {
							take(new Uint8Array(data));
						} catch {
							// As when the connection is gone: the seat listens again.
							socket.close();
						}
					};
					socket.onclose = () => (clearTimeout(late), done(opened));
					// One that is neither taken nor refused would keep the seat from asking again.
					late = setTimeout(() => {
						if (opened) return;
						isLate = true;
						done(false);
						socket.close();
					}, handshake);
					late.unref?.();
				});
			(async () => {
				try {
					// A browser has six connections to an address for all of its tabs, and an answer that stays open takes one
					// of them. A socket takes none.
					if (refused < 2 && (await bySocket())) return;
					if (closed) return;
					const response = await fetch(address, {
						signal: stop.signal,
						cache: "no-store",
					});
					if (!response.ok) {
						const { head } = await answerOf(response);
						if (!closed) onEvent({ e: "failed", kind: head.kind ?? "closed", why: head.why ?? `the server answered ${response.status}` }, null);
						return;
					}
					// The server is there, so it was the socket it did not take. One that only took long may be quicker the next time.
					if (!isLate) refused += 1;
					const reader = response.body.getReader();
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						take(value);
					}
				} catch {
					// The connection is gone. The seat listens again.
				} finally {
					end();
				}
			})();
			return { close: end };
		},
	};
}
