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
export function httpLink(base, id, { build = "", fetch = globalThis.fetch } = {}) {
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
			let closed = false;
			const end = () => {
				if (closed) return;
				closed = true;
				stop.abort();
				onEvent({ e: "closed" }, null);
			};
			(async () => {
				try {
					const response = await fetch(`${at}/steps?${query({ writer: ask.writer, after: String(ask.after ?? 0), line: ask.line ?? "" })}`, {
						signal: stop.signal,
						cache: "no-store",
					});
					if (!response.ok) {
						const { head } = await answerOf(response);
						if (!closed) onEvent({ e: "failed", kind: head.kind ?? "closed", why: head.why ?? `the server answered ${response.status}` }, null);
						return;
					}
					const reader = response.body.getReader();
					const frames = new FrameReader();
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						for (const { head, body } of frames.push(value)) if (!closed) onEvent(head, body);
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
