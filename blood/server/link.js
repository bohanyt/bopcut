// How code that runs in the server itself reaches a project, as an agent's operations do: the calls
// of a link (web/host/link.js, where `httpLink` for a page is) without a socket.
//
//   load()                    the text the writers go on from: { head: { build, line, last, answered }, text }
//   post(step)                proposes a step; answers the first line of the server's answer
//   listen(ask, onEvent)      ask: { writer, after, line }. onEvent(head, body) gets the events of
//                             room.js in their order, and { e: "closed" } when no more come.
//                             Answers { close() }.

import { LinkError } from "../web/host/link.js";

export { httpLink, LinkError } from "../web/host/link.js";

const TRIES = 3;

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
