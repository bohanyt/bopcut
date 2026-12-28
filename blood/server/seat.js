// A writer's place at a project of the server: its host (web/host/host.js) and a link (link.js).
// It applies what the host is told to do at once, sends the steps on in their order, applies the
// steps of the log as they come, and finds its way back after a lost connection, a server that
// started again, or a project that was loaded again there.
//
//   const seat = new Seat({ host, link, writer: "tab-1", mode: "forced", onTell });
//   await seat.join();
//   seat.run("Rename", edits);           // applied here at once; the server hears of it by itself
//
// A page that drives its host itself (an interface module does) gives each answer to `seat.sent`.
//
// What is sure after a lost connection: a step has an id (writer and count), so sending it twice
// does no harm. The seat listens again from the last step it has, hears what it missed, and learns
// how far the server answered its own steps: what is answered and did not come as a step was
// refused; the rest is sent again.
//
// This file runs in a page too.

import { whoOf } from "../web/host/host.js";

const AWAY = "The server refused this step while this window could not hear it.";

export class Seat {
	/** Whether the seat hears the server now. */
	online = false;
	/** The reason when the server can't write now. */
	trouble = null;
	/** Set when the seat stopped for good: the reason. */
	stopped = null;
	/** How often it found its way back, and how often it loaded the text again. */
	joins = 0;
	loads = 0;

	#queue = [];
	#pumping = false;
	#listening = null;
	#turn = 0;
	#needLoad = true;
	#running = null;
	#waiters = [];
	#timer = null;
	#wake = null;
	#endListen = null;
	/** Why the server did not let this seat listen, in its words. */
	#notLet = null;

	/**
	 * `mode`: "forced" for a person, "strict" for an agent. `onTell({ kind, why, label })` gets what
	 * the person or the agent has to hear. `retry`: the waits in milliseconds before listening again.
	 * `line` and a host that is open already: the seat goes on from there instead of loading.
	 */
	constructor({ host, link, writer, mode = "forced", onTell, retry = [200, 500, 1000, 2000, 5000], line = "" }) {
		this.host = host;
		this.link = link;
		this.writer = writer;
		this.mode = mode;
		this.onTell = onTell;
		this.retry = retry;
		this.line = line;
		this.#needLoad = !(line && host.role === "writer");
	}

	/** Loads the project and starts to listen. Answers when the seat has every step the server has. */
	join() {
		if (!this.#running) this.#running = this.#stay();
		return this.settled({ quiet: false });
	}

	/** Stops listening. The host keeps what it has. */
	leave() {
		this.#stop("left");
	}

	// The person's or the agent's calls

	run(label, edits) {
		return this.sent(this.host.run(label, edits, this.mode));
	}

	/** A message of a feature package: the host's `message`. */
	message(name, fields, body) {
		return this.sent(this.host.message(name, fields, body, this.mode));
	}

	undo(mode = this.mode) {
		return this.sent(this.host.undo(mode));
	}

	redo(mode = this.mode) {
		return this.sent(this.host.redo(mode));
	}

	begin(label) {
		return this.sent(this.host.begin(label, this.mode));
	}

	again(edits) {
		return this.sent(this.host.again(edits));
	}

	end() {
		return this.sent(this.host.end());
	}

	cancel() {
		return this.sent(this.host.cancel());
	}

	/** Sends on what an answer of the host says to send. Answers the answer. */
	sent(answer) {
		for (const step of answer.send ?? []) this.#queue.push(step);
		for (const told of answer.told ?? []) this.#tell(told);
		this.#pump();
		return answer;
	}

	/**
	 * Answers when the seat hears the server and none of its steps waits for an answer. With
	 * `quiet: false`, as soon as it hears the server.
	 */
	settled({ quiet = true } = {}) {
		return new Promise((resolve, reject) => {
			this.#waiters.push({ quiet, resolve, reject });
			this.#check();
		});
	}

	// Staying connected

	async #stay() {
		let failures = 0;
		while (!this.stopped) {
			let why = "closed";
			try {
				if (this.#needLoad) await this.#load();
				if (this.stopped) break;
				why = await this.#listen();
				if (this.#needLoad) why = "load";
				failures = why === "closed" || why === "failed" ? failures + 1 : 0;
				if (failures === 1 && !this.stopped)
					this.#tell({ kind: "offline", why: this.#notLet ?? "The connection to the server was lost. Your changes stay in this window." });
				this.#notLet = null;
			} catch (error) {
				if (error.kind === "build") return this.#stop("build", error.message);
				if (["damage", "gone", "notOurs", "call"].includes(error.kind)) return this.#stop(error.kind, error.message);
				failures += 1;
				if (failures === 1) this.#tell({ kind: "offline", why: error.message });
			}
			this.online = false;
			if (this.stopped) break;
			if (why === "load" || !failures) continue;
			await this.#sleep(this.retry[Math.min(failures, this.retry.length) - 1]);
		}
	}

	#sleep(wait) {
		return new Promise((resolve) => {
			this.#wake = resolve;
			this.#timer = setTimeout(resolve, wait);
			this.#timer.unref?.();
		});
	}

	async #load() {
		const { head, text } = await this.link.load();
		if (this.link.build && head.build && head.build !== this.link.build) {
			const error = Error("The server runs another version of the editor.");
			error.kind = "build";
			throw error;
		}
		const mine = head.answered.find(([name]) => name === this.writer)?.[1] ?? 0;
		const opened =
			this.host.role === "writer"
				? this.host.reload(text, head.last, mine)
				: this.host.open(text, { as: "writer", writer: this.writer, seen: head.last, next: mine + 1 });
		if (!opened.ok) {
			const error = Error(opened.why ?? "The project can't be opened.");
			error.kind = opened.kind === "damage" ? "damage" : "closed";
			throw error;
		}
		this.line = head.line;
		this.#needLoad = false;
		this.loads += 1;
	}

	/** Listens until no more comes. Answers why: "load", "again", "closed" or "failed". */
	#listen() {
		return new Promise((resolve) => {
			const turn = ++this.#turn;
			let why = "closed";
			this.#endListen = () => resolve(why);
			this.#listening = this.link.listen({ writer: this.writer, after: this.host.seen, line: this.line }, (head, body) => {
				if (turn !== this.#turn) return;
				if (head.e === "closed") {
					this.#turn += 1;
					this.#listening = null;
					resolve(why);
					return;
				}
				if (head.e === "load" || head.e === "again" || head.e === "failed") why = head.e;
				this.#on(head, body);
			});
		});
	}

	#on(head, body) {
		switch (head.e) {
			case "step": {
				const got = this.host.receive(head.number, body);
				if (!got.ok) this.#loadAgain();
				else for (const told of got.told ?? []) this.#tell(told);
				break;
			}
			case "refused":
				this.#refused(head.seq, head.why ?? "The server refused this step.");
				break;
			case "ready": {
				// What the server answered and did not send as a step, it refused.
				for (const seq of [...this.host.pending.keys()].sort((a, b) => a - b)) {
					if (seq > head.answered) break;
					const kept = head.refused?.find((told) => told.seq === seq);
					this.#refused(seq, kept?.why ?? AWAY);
				}
				this.#queue = [...this.host.pending.entries()].sort((a, b) => a[0] - b[0]).map(([, step]) => step);
				this.online = true;
				this.joins += 1;
				this.trouble = head.trouble ?? null;
				if (head.trouble) this.#tell({ kind: "trouble", why: head.trouble });
				for (const note of head.notes ?? []) if (note.kind !== "changedOutside") this.#tell(note);
				this.#pump();
				break;
			}
			case "load":
				this.#needLoad = true;
				this.#tell({ kind: "loaded", why: head.why });
				break;
			case "trouble":
				this.trouble = head.why;
				this.#tell({ kind: "trouble", why: head.why });
				break;
			case "fine":
				this.trouble = null;
				this.#tell({ kind: "fine", why: "The project is written again." });
				break;
			case "build":
				this.#stop("build", "The server runs another version of the editor.");
				break;
			case "failed":
				if (["build", "damage", "gone", "notOurs", "call"].includes(head.kind)) this.#stop(head.kind, head.why);
				// Another server has the project, or this one is in trouble: the seat asks again later.
				else if (head.why && head.kind !== "offline" && head.kind !== "closed") this.#notLet = `${head.why} Your changes stay in this window.`;
				break;
			default:
				break;
		}
		this.#check();
	}

	#refused(seq, why) {
		const got = this.host.refused(seq, why);
		if (!got.ok) return this.#loadAgain();
		for (const told of got.told ?? []) this.#tell(told);
	}

	/** This side can't follow the log any more: take the server's text, and keep what waits. */
	#loadAgain() {
		this.#needLoad = true;
		this.online = false;
		this.#listening?.close();
	}

	// Sending

	async #pump() {
		if (this.#pumping) return;
		this.#pumping = true;
		try {
			while (this.online && this.#queue.length && !this.stopped) {
				const step = this.#queue[0];
				let answer;
				try {
					answer = await this.link.post(step);
				} catch {
					// Listening again finds out what the server has, and sends the rest again.
					if (this.online) {
						this.online = false;
						this.#listening?.close();
					}
					return;
				}
				if (this.#queue[0] !== step) continue;
				if (answer.ok === false) {
					if (answer.kind === "build") this.#stop("build", answer.why);
					else if (this.online) {
						this.online = false;
						this.#listening?.close();
					}
					return;
				}
				if (answer.answer === "gap") {
					// The server misses steps before this one: go back to the first it wants.
					const from = [...this.host.pending.entries()].filter(([seq]) => seq >= answer.want).sort((a, b) => a[0] - b[0]);
					if (from.length && from[0][0] === answer.want) {
						this.#queue = from.map(([, kept]) => kept);
						continue;
					}
					this.#loadAgain();
					return;
				}
				this.#queue.shift();
			}
		} finally {
			this.#pumping = false;
			this.#check();
		}
	}

	// Telling

	#tell(told) {
		this.onTell?.(told);
	}

	#stop(kind, why) {
		if (this.stopped) return;
		this.stopped = { kind, why };
		this.online = false;
		this.#turn += 1;
		const listening = this.#listening;
		this.#listening = null;
		listening?.close();
		this.#endListen?.();
		clearTimeout(this.#timer);
		this.#wake?.();
		if (kind !== "left") this.#tell({ kind, why });
		this.#check();
	}

	#check() {
		if (!this.#waiters.length) return;
		const stopped = this.stopped;
		const here = this.online && !this.#needLoad;
		const quiet = here && !this.#queue.length && !this.host.pending.size;
		this.#waiters = this.#waiters.filter((waiter) => {
			if (stopped) {
				if (stopped.kind === "left") waiter.resolve(this);
				else waiter.reject(Object.assign(Error(stopped.why ?? stopped.kind), { kind: stopped.kind }));
				return false;
			}
			if (waiter.quiet ? quiet : here) {
				waiter.resolve(this);
				return false;
			}
			return true;
		});
	}
}

/** The steps a host still holds, in their order: for a look from outside. */
export const waitingOf = (host) =>
	[...host.pending.values()].map((step) => whoOf(step)?.seq).sort((a, b) => a - b);
