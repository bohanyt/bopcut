// How a writer reaches the server. A link has three calls, and a seat (seat.js) needs no more:
//
//   load()                    the text the writers go on from: { head: { build, line, last, answered }, text }
//   post(step)                proposes a step; answers the first line of the server's answer
//   listen(ask, onEvent)      ask: { writer, after, line }. onEvent(head, body) gets the events of
//                             room.js in their order, and { e: "closed" } when no more come.
//                             Answers { close() }.
//
// `httpLink` is for a page, or a tool on the same computer. `directLink` is for code that runs in
// the server itself, as an agent's operations do: the same calls without a socket.
//
// This file runs in a page too: it uses nothing of the server but what it is given.

import { decode } from "../web/host/message.js";
import { FrameReader } from "./frames.js";

const TRIES = 3;

export class LinkError extends Error {
	constructor(kind, why) {
		super(why);
		this.name = "LinkError";
		this.kind = kind;
	}
}

/** `rooms` is a `Rooms`, or a function that answers the one of now (a server that started again has a new one). */
export function directLink(rooms, id) {
	const now = () => (typeof rooms === "function" ? rooms() : rooms);
	return {
		get build() {
			return now().build;
		},

		async load() {
			for (let i = 0; ; i += 1) {
				try {
					return await (await now().open(id)).load();
				} catch (error) {
					if (error.kind !== "again" || i + 1 >= TRIES) throw new LinkError(error.kind ?? "closed", error.message);
				}
			}
		},

		async post(step) {
			for (let i = 0; ; i += 1) {
				let room;
				try {
					room = await now().open(id);
				} catch (error) {
					throw new LinkError(error.kind ?? "closed", error.message);
				}
				const answer = await room.propose(step);
				if (answer.kind !== "again" || i + 1 >= TRIES) return answer;
			}
		},

		listen(ask, onEvent) {
			let closed = false;
			let leave = null;
			// Events go out one after the other and never in the middle of the room's own work.
			let line = Promise.resolve();
			const tell = (head, body) => {
				if (closed && head.e !== "closed") return;
				line = line.then(() => onEvent(head, body ?? null));
			};
			const end = () => {
				if (closed) return;
				closed = true;
				leave?.();
				tell({ e: "closed" });
			};
			now()
				.open(id)
				.then(
					(room) => {
						if (closed) return;
						leave = room.join({
							...ask,
							send(head, body) {
								tell(head, body);
								if (head.e === "load" || head.e === "again") end();
							},
						});
						if (closed) leave();
					},
					(error) => {
						tell({ e: "failed", kind: error.kind ?? "closed", why: error.message });
						end();
					},
				);
			return { close: end };
		},
	};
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
