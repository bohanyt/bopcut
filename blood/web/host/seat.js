// A writer's place at a project of the server: its host (host.js) and a link (link.js).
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
// A page that loads again goes on where it was: before it goes it stores its history and the steps
// the server has not answered, and the seat of the new page starts from them.
//
//   addEventListener("pagehide", () => seat.keep(sessionStorage, id));
//   const kept = take(sessionStorage, id);                        // keep.js; null when nothing was kept
//   const seat = new Seat({ host, link, writer: kept?.writer ?? "tab-1", kept });
//
// What the seat tells (`onTell`), by `kind`: "offline" once when it stops hearing the server and
// "online" once when it hears it again; "trouble" and "fine" while the server can't write; "loaded"
// when it took the server's text again; "refused" and what else the host tells of a step; "dropped"
// for a kept step that can't be done any more; "files" when the files of the project's bin changed, or
// may have while the server was not heard: ask for their list again; "versions" the same for the
// earlier versions of the project; "update" when the editor changes to another version now, and "newer" when there is
// one to change to; and the kind it stopped for.
//
// What is sure after a lost connection: a step has an id (writer and count), so sending it twice
// does no harm. The seat listens again from the last step it has, hears what it missed, and learns
// how far the server answered its own steps: what is answered and did not come as a step was
// refused; the rest is sent again.
//
// This file runs in a page and in the server: it uses nothing of the server but the link it is given.

import { whoOf, whoSent } from "./host.js";
import { keep, putBack, withoutThose } from "./keep.js";
import { idsIn, renamed, TAKEN, toBytes, toText } from "./message.js";

const AWAY = "The server refused this step while this window could not hear it.";
const LOST = "The connection to the server was lost. Your changes stay in this window.";
const BACK = "The server is heard again. Nothing is lost.";

/** So often is a step done again under other ids, when those are taken too. */
const AGAIN = 4;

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
	/** How often in a row it could not listen. Hearing the server ends the row. */
	#failures = 0;
	/** Why it is away, as it was told last. */
	#said = "";
	/** Whether "offline" was told and "online" not yet. */
	#away = false;
	/** What a page before this one kept, until the project is loaded. */
	#kept = null;
	/** The kept steps the server answered while no page was there, as `{ seq, step, isOut }`: with `isOut` the history has none of its own. */
	#answeredAway = [];
	/**
	 * What this writer put in under an id that somebody else gave first, by that one: `{ name, until }`, its id now and the
	 * step of the log up to which this writer meant its own by the old one. From then on that id is the other's.
	 */
	#names = new Map();

	/**
	 * `mode`: "forced" for a person, "strict" for an agent. `onTell({ kind, why, label })` gets what
	 * the person or the agent has to hear. `onStep({ writer, body })` gets each step of the log before it is done here,
	 * `onSend()` is called when steps of this writer begin to wait for the server.
	 * `retry`: the waits in milliseconds before listening again.
	 * `line` and a host that is open already: the seat goes on from there instead of loading.
	 * `kept`: what `take` of keep.js gave, when it is of this writer.
	 */
	constructor({ host, link, writer, mode = "forced", onTell, onStep, onSend, retry = [200, 500, 1000, 2000, 5000], line = "", kept = null }) {
		this.host = host;
		this.link = link;
		this.writer = writer;
		this.mode = mode;
		this.onTell = onTell;
		this.onStep = onStep;
		this.onSend = onSend;
		this.retry = retry;
		this.line = line;
		this.#needLoad = !(line && host.role === "writer");
		this.#kept = kept && kept.writer === writer && Array.isArray(kept.steps) ? kept : null;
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

	/**
	 * Stores the history and the unanswered steps before the page goes (keep.js). False when
	 * the storage refused. A seat that never loaded the project keeps what it was given.
	 */
	keep(storage, project) {
		return this.#kept ? putBack(storage, project, this.#kept) : keep(storage, project, this.host, this.line);
	}

	// The person's or the agent's calls

	run(label, edits) {
		return this.sent(this.host.run(label, edits, this.mode));
	}

	/** A message of a feature package: the host's `message`. */
	message(name, fields, body) {
		return this.sent(this.host.message(name, fields, body, this.mode));
	}

	undo(mode = this.mode, step = undefined) {
		return this.sent(this.host.undo(mode, step));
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
		if (answer.send?.length) this.onSend?.();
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
		this.#failures = 0;
		while (!this.stopped) {
			let why = "closed";
			try {
				if (this.#needLoad) await this.#load();
				if (this.stopped) break;
				why = await this.#listen();
				if (this.#needLoad) why = "load";
				this.#failures = why === "closed" || why === "failed" ? this.#failures + 1 : 0;
				// The server may be there again and the project still not, for another reason.
				if (!this.stopped && (this.#failures === 1 || (this.#notLet && this.#failures && this.#notLet !== this.#said))) this.#offline(this.#notLet ?? LOST);
				this.#notLet = null;
			} catch (error) {
				if (error.kind === "build") return this.#stop("build", error.message);
				if (["damage", "gone", "notOurs", "call"].includes(error.kind)) return this.#stop(error.kind, error.message);
				this.#failures += 1;
				const why = error.kind === "offline" ? LOST : `${error.message} Your changes stay in this window.`;
				if (this.#failures === 1 || (error.kind !== "offline" && why !== this.#said)) this.#offline(why);
			}
			this.online = false;
			if (this.stopped) break;
			if (why === "load" || !this.#failures) continue;
			await this.#sleep(this.retry[Math.min(this.#failures, this.retry.length) - 1]);
		}
	}

	#offline(why) {
		this.#away = true;
		this.#said = why;
		this.#tell({ kind: "offline", why });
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
		// The server's own build, or one of those it says it takes steps of.
		const known = head.builds ?? (head.build ? [head.build] : []);
		if (this.link.build && known.length && !known.includes(this.link.build)) {
			const error = Error("The server runs another version of the editor.");
			error.kind = "build";
			throw error;
		}
		const mine = head.answered.find(([name]) => name === this.writer)?.[1] ?? 0;
		const kept = this.host.role === "writer" ? null : this.#kept;
		const how = { as: "writer", writer: this.writer, seen: head.last, next: Math.max(mine + 1, kept?.next ?? 0) };
		// The history of another state of the project, as one that was changed outside or put back, is of no use.
		const isOther = !!kept?.line && (kept.line !== head.line || kept.seen > head.last);
		let history = isOther ? undefined : (kept?.history ?? undefined);
		// What came while no page was there belongs into that history, as far as the server still has it.
		const missed = history && kept.line && kept.seen < head.last ? await this.#between(kept, head.last) : null;
		const gap = (kept ? kept.seen : this.host.seen) !== head.last && !missed;
		if (history && gap) history = withoutThose(history, kept.steps, mine);
		const steps = (kept ? kept.steps.map(toBytes) : [...this.host.pending.values()]).map((step) => ({ seq: whoOf(step)?.seq, step, isOut: gap }));
		let opened = this.host.role === "writer" ? this.host.reload(text, head.last, mine) : this.host.open(text, { ...how, history, gap });
		// Another version of the editor may have kept a history that this one can't read. The project counts more.
		if (!opened.ok && history) opened = this.host.open(text, how);
		if (!opened.ok) {
			const error = Error(opened.why ?? "The project can't be opened.");
			error.kind = opened.kind === "damage" ? "damage" : "closed";
			throw error;
		}
		if (kept) {
			// The steps the page before this one had not heard of: they wait again, in their order.
			this.#kept = null;
			const taken = this.host.takeUp(kept.steps, mine);
			for (const why of taken.dropped ?? []) this.#tell({ kind: "dropped", why: `A change made before this page loaded again can't be done any more: ${why}` });
			if (missed) this.host.missed(missed);
		}
		this.#answeredAway = [...this.#answeredAway, ...steps.filter(({ seq }) => seq <= mine)];
		this.line = head.line;
		this.#needLoad = false;
		this.loads += 1;
	}

	/** The steps of the log after those a page before this one had, up to the number `last`; null when the server let go of some. */
	#between({ line, seen }, last) {
		return new Promise((resolve) => {
			const steps = [];
			let listening = null;
			let isOver = false;
			const end = (all) => {
				if (isOver) return;
				isOver = true;
				resolve(all);
				listening?.close();
			};
			listening = this.link.listen({ writer: this.writer, after: seen, line }, (head, body) => {
				if (isOver) return;
				if (head.e !== "step") return end(head.e === "ready" && seen + steps.length === last ? steps : null);
				steps.push(body.slice());
				if (head.number === last) end(steps);
			});
			if (isOver) listening.close();
		});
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
				this.onStep?.({ writer: whoSent(body)?.writer, body });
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
				// And what it refused while no page was there to hear it.
				for (const { seq, step, isOut } of this.#answeredAway) {
					const kept = head.refused?.find((told) => told.seq === seq);
					if (!kept || this.host.pending.has(seq)) continue;
					const { label, edits, base, undo, redo } = JSON.parse(toText(step));
					if (isOut && !undo && !redo) {
						if (this.mode === "forced" && this.#again({ label, edits, base }, kept.why)) continue;
						this.#tell({ kind: "refused", seq, label, why: kept.why ?? AWAY });
						continue;
					}
					// The history has it as done, or undone. Taken up once more and refused, as it would have been, it is right.
					this.host.takeUp([step]);
					this.#refused(seq, kept.why ?? AWAY);
				}
				this.#answeredAway = [];
				this.#queue = [...this.host.pending.entries()].sort((a, b) => a[0] - b[0]).map(([, step]) => step);
				this.online = true;
				this.joins += 1;
				this.#failures = 0;
				if (this.#away) {
					this.#away = false;
					this.#tell({ kind: "online", why: BACK });
					this.#tell({ kind: "files" });
					this.#tell({ kind: "versions" });
					this.#tell({ kind: "script" });
				}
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
			case "files":
			case "versions":
			case "script":
			case "brief":
			case "ai":
			case "update":
			case "newer":
				this.#tell({ kind: head.e });
				break;
			case "note":
				this.#tell({ kind: "note", why: head.why });
				break;
			case "asks":
				this.#tell({ kind: "asks", got: head.got });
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
		const step = this.host.pending.get(seq);
		const got = this.host.refused(seq, why);
		if (!got.ok) return this.#loadAgain();
		const isBack = this.mode === "forced" && step && this.#again(JSON.parse(toText(step)), why);
		for (const told of got.told ?? []) if (!(isBack && told.kind === "refused")) this.#tell(told);
	}

	/**
	 * Two people put something in at the same moment, and it got the same id in both windows: the step that came later is
	 * done again under ids of this writer, and so are its steps after that, which the log refuses for the same reason
	 * (room.js): else they would change what the other one put in. Answers whether it was that, and is done.
	 */
	#again({ label, edits, base = 0 }, why) {
		const [, other] = TAKEN.exec(why ?? "") ?? [];
		if (!Array.isArray(edits) || !other) return false;
		const until = this.host.seen;
		const own = new Set(idsIn(edits));
		for (const id of own) this.#names.set(id, { name: `${id}-${this.writer}`, until });
		// A page that loaded again has not heard of it: the name is the same.
		if (!own.has(other) && !(base < this.#names.get(other)?.until)) this.#names.set(other, { name: `${other}-${this.writer}`, until });
		own.add(other);
		for (let tries = 0; tries < AGAIN; tries += 1) {
			const meant = [...this.#names].filter(([id, one]) => own.has(id) || base < one.until);
			const done = this.run(label, renamed(edits, new Map(meant.map(([id, { name }]) => [id, name]))));
			if (done.ok) return true;
			const [, taken] = TAKEN.exec(done.why ?? "") ?? [];
			const mine = meant.filter(([, { name }]) => name === taken);
			if (!mine.length) return false;
			for (const [id, one] of mine) this.#names.set(id, { ...one, name: `${one.name}-${this.writer}` });
		}
		return false;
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
		// It waits for the log's word, and is done again then (`#again`).
		if (told.kind === "setAside" && this.mode === "forced" && TAKEN.test(told.why ?? "")) return;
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
