// The host of one project: it owns the module, keeps the journal outside wasm memory, and makes the
// project again when the module traps.
//
//   const host = await Host.load(wasmBytes, { onTell, onCrash });
//   host.open(fileBytes, { as: "writer", writer: "tab-1", seen: 12 });
//   const did = host.run("Rename", edits, "forced");     // did.send: steps to send to the log
//   host.receive(13, stepBytes);                           // a step of the log, in its order
//
// The same host serves a server (`as: "log"`: propose, since, save, saved) and a tool
// (`as: "alone"`). Every answer is the first line of the module's answer as an object: `ok`, and when
// not, a `kind` and a `why`.
//
// After a trap:
//   - a step the log took is never left out. `receive` and `refused` hold the log's word: when one of
//     them traps, the answer is `lost` and the caller loads the log's text with `reload`.
//   - a call of the person that trapped while it was applied is left out, and only that one. The
//     answer has `kind: "trap"`, `leftOut: true` and a line to show (`tell`).
//   - a trap in anything else (a read, drawing in an interface module) leaves out nothing.
// Each trap makes a crash file (crash.js) and hands it to `onCrash`.

import { makeCrash } from "./crash.js";
import { Journal } from "./journal.js";
import { withoutThose } from "./keep.js";
import { decode, encodeCall, failure, pieces, toBytes, toText } from "./message.js";
import { compile, Module, OPEN_FACTOR, Trap } from "./module.js";

/** Calls that change nothing. They are not kept. */
const READS = new Set(["state", "save", "history", "since"]);
/** Calls that hold the log's word. */
const LOG_WORD = new Set(["receive", "refused"]);
/** A failed call of these kinds changed nothing, and is not kept. */
const NOTHING_DONE = new Set(["call", "closed", "busy", "broken", "trap", "lost"]);
const NO_BYTES = new Uint8Array(0);
const MB = 1024 * 1024;

const TELL = {
	leftOut: (label) =>
		label
			? `"${label}" was left out: the editor failed on it. Nothing else is lost.`
			: "The last change was left out: the editor failed on it. Nothing else is lost.",
	again: "The editor started again. Nothing is lost.",
	lost: "The editor loads the project again.",
	file: "This file makes the editor fail.",
	broken: "The editor can't go on with this project. Load it again.",
};

export class Host {
	journal = new Journal();
	/** A writer's steps the log has not answered, by their count. They are bytes outside the module. */
	pending = new Map();
	role = null;
	writer = "";
	seen = 0;
	next = 1;
	quiet = true;
	traps = 0;
	lastCrash = null;
	/** Set when the journal itself doesn't play. Only `open` and `reload` go on from here. */
	broken = null;
	/** A promise while a new module starts, when `start` can't answer at once. */
	ready = null;
	/** The count and the name of the last `turn`. */
	#turn = "";
	/** For checks: the next call goes through this export, with these numbers after the bytes. */
	via = null;

	/**
	 * `compiled` comes from `compile`. `start` makes a module: at once, or as a promise where the
	 * page may not start one at once. `checkpointAfter`: a writer's journal is cut after this many
	 * calls, when nothing waits for the log (0: never by itself).
	 */
	constructor(compiled, { start, onTell, onCrash, checkpointAfter = 256 } = {}) {
		this.build = compiled.hash;
		this.start = start ?? (() => Module.start(compiled));
		this.onTell = onTell;
		this.onCrash = onCrash;
		this.checkpointAfter = checkpointAfter;
		const module = this.start();
		if (typeof module?.then === "function")
			this.ready = module.then((started) => {
				this.module = started;
				this.ready = null;
				return null;
			});
		else this.module = module;
	}

	static async load(bytes, options) {
		return new Host(await compile(bytes), options);
	}

	// Opening and closing

	/**
	 * Opens the text of a project file. `as`: "writer" (with `writer`, the number `seen` of the log's
	 * last step in the text, and `next`), "alone", or "log" (with `last` and `answered`). A file
	 * that can't be opened answers `kind: "damage"` and the reason.
	 *
	 * A project that was open stays open when the file does not open: its journal, its history and
	 * its unsent steps are as before, and the answer has `stays: true`.
	 *
	 * With `history`, `gap` says that the text has steps which that history knows nothing of: what is in it is undone
	 * exactly then, or not at all.
	 */
	open(text, options = {}) {
		const { as = "writer", history, gap = false } = options;
		this.#turn = "";
		const bytes = toBytes(text);
		const busy = this.#notNow();
		if (busy && busy.kind !== "broken") return busy;
		const before = this.module;
		const stays = Boolean(this.role) && !this.broken && !before.dead;
		if (bytes.length > before.largestFile)
			return failure(
				"damage",
				`this project file has ${Math.ceil(bytes.length / MB)} MB; this editor opens files up to ${Math.floor(before.largestFile / MB)} MB`,
				stays ? { stays } : undefined,
			);
		if (this.broken || before.dead || this.#tooLargeFor(bytes.length))
			this.#startFresh();
		this.module.reserveForOpen(bytes.length);
		const fields =
			as === "log"
				? { as, last: options.last ?? 0, answered: options.answered ?? [] }
				: as === "alone"
					? { as, next: options.next ?? 1 }
					: {
							as,
							writer: options.writer ?? "",
							seen: options.seen ?? 0,
							next: options.next ?? 1,
						};
		const call = encodeCall("open", fields, bytes);
		const { head } = this.#ask("open", call);
		if (!head.ok) {
			if (stays) return this.#back(before, head);
			this.journal.clear();
			this.pending.clear();
			this.role = null;
			return head;
		}
		this.journal.clear();
		this.pending.clear();
		const start = [{ name: "open", bytes: call, ok: true }];
		this.role = as;
		this.#noted(head);
		if (history && as !== "log") {
			const kept = encodeCall("setHistory", gap ? { gap } : {}, history);
			const set = this.#ask("setHistory", kept);
			if (set.head.ok) {
				start.push({ name: "setHistory", bytes: kept, ok: true });
				this.#noted(set.head);
			}
		}
		this.journal.begin(start);
		return this.state();
	}

	/**
	 * Closes the project. The module stays for the next one. While the module starts again the answer
	 * is `busy` and nothing changes: the journal is being played, and the unsent steps stay.
	 */
	close() {
		const not = this.#notNow();
		if (not?.kind === "busy") return not;
		this.journal.clear();
		this.pending.clear();
		this.role = null;
		if (not) return failure("closed", "no project is open");
		return this.#ask("close", encodeCall("close")).head;
	}

	/** Lets go of the module too. Only `open` brings this host back. */
	dispose() {
		this.journal.clear();
		this.pending.clear();
		this.role = null;
		try {
			this.module?.close();
		} catch {
			// It was dead already.
		}
		this.broken = "this host was let go";
	}

	/**
	 * After a file that did not open: the project that was open before is there again. The module it
	 * was in was left alone when the file went to a new one; otherwise the module let go of it when
	 * it began to open, and the journal is played again.
	 */
	#back(before, head) {
		const answer = { ...head, stays: true };
		if (this.module !== before) {
			try {
				this.module.close();
			} catch {
				// It stopped on the file.
			}
			this.module = before;
			this.broken = null;
			return answer;
		}
		this.broken = null;
		const failed = before.dead ? this.#playAgain() : this.#play(before);
		if (failed) {
			this.pending.clear();
			this.role = null;
			return { ...head, also: failed.why };
		}
		if (this.ready) answer.ready = this.ready;
		return answer;
	}

	/** Memory never shrinks inside a module: a much smaller file gets a new one. */
	#tooLargeFor(fileBytes) {
		const needs = this.module.emptyBytes + fileBytes * OPEN_FACTOR;
		return this.module.memoryBytes > Math.max(needs * 4, 256 * MB);
	}

	#startFresh() {
		const module = this.start();
		if (typeof module?.then === "function")
			throw Error("this host can't start a module at once: await host.restart() first");
		this.module = module;
		this.broken = null;
	}

	/** A new, empty module, for a host whose `start` answers later. */
	async restart() {
		this.module = await this.start();
		this.broken = null;
		this.ready = null;
		this.journal.clear();
		this.pending.clear();
		this.role = null;
	}

	// Reads

	state() {
		return this.#read("state").head;
	}

	/**
	 * The text of the project's file as `text`. For the log, give the answer to `saved` once the
	 * text is safely stored: the journal and the log then let go of the steps the text holds.
	 * `length: true` asks for the text with the length of the project worked out, as the one who
	 * stores the file wants it: no edit keeps that length, so the text every writer has says the
	 * one the file was opened with. `settled: true` is the project without the step that is open.
	 */
	save({ length = false, settled = false } = {}) {
		const { head, body } = this.#read("save", length || settled ? { ...(length && { length }), ...(settled && { settled }) } : undefined);
		if (!head.ok) return head;
		return { ...head, text: body, place: this.journal.place };
	}

	/** The log's steps after `number`, as `{ number, step }`. A writer that saw less than `first` loads the text. */
	since(number) {
		const { head, body } = this.#read("since", { number });
		if (!head.ok) return head;
		const texts = pieces(
			body,
			head.steps.map(([, length]) => length),
		);
		return {
			...head,
			steps: head.steps.map(([at], i) => ({ number: at, step: texts[i] })),
		};
	}

	#read(name, fields) {
		return this.#ask(name, encodeCall(name, fields));
	}

	// A writer's calls

	/** Applies `edits` (a JSON list, or its text) as one step. `send` holds the steps to send to the log. */
	run(label, edits, mode = "strict") {
		return this.#change("run", { label, mode }, editsBytes(edits), label);
	}

	/** Takes the last step back, or the one whose count is `step`: then `later` in a refusal is the step that changed the same since. */
	undo(mode = "strict", step = undefined) {
		return this.#change("undo", { mode, ...(step && { step }) }, undefined, "Undo");
	}

	/** The steps undo and redo take, the next one first: `{ done, undone }`, each `{ step, label, about }`, and `by` for what a program did. */
	past() {
		return this.#read("past").head;
	}

	redo(mode = "strict") {
		return this.#change("redo", { mode }, undefined, "Redo");
	}

	/** A call of a program that is called `by` begins: its steps are one thing to undo for the person it works for. */
	turn(by = "") {
		if (this.#turn === `${this.next} ${by}`) return;
		this.#change("turn", { label: by });
		this.#turn = `${this.next} ${by}`;
	}

	/** Puts the step that undo would take aside, so that older ones can be undone. */
	skip() {
		return this.#change("skip");
	}

	unskip() {
		return this.#change("unskip");
	}

	/** Starts a step that is made over time, as a drag. It is sent when it ends. */
	begin(label, mode = "strict") {
		this.openLabel = label;
		return this.#change("begin", { label, mode }, undefined, label);
	}

	/** Applies `edits` in place of all the open step did so far. */
	again(edits) {
		return this.#change("again", {}, editsBytes(edits), this.openLabel);
	}

	/** Applies `edits` as more of the open step. */
	extend(edits) {
		return this.#change("extend", {}, editsBytes(edits), this.openLabel);
	}

	end() {
		return this.#change("end", {}, undefined, this.openLabel);
	}

	cancel() {
		return this.#change("cancel", {}, undefined, this.openLabel);
	}

	/**
	 * A message of a feature package, as "example.nudge", with its fields and what follows the first
	 * line. `got` holds the values of the answer. One that changed nothing says `same`, is not kept
	 * in the journal, and has what follows its first line as `text`; a change is one step, as `run`.
	 * contracts/features.md is the contract.
	 */
	message(name, fields = {}, body, mode = "strict") {
		if (!/^[a-z][a-z0-9]*\.\w+$/.test(name))
			return failure("call", `a message is named "package.name", not "${name}"`);
		for (const taken of ["v", "do", "mode"])
			if (taken in fields) return failure("call", `"${taken}" is no name for a field of a message`);
		return this.#change(name, { ...fields, mode }, body, name);
	}

	/** Applies step `number` of the log. `told` holds what the person has to hear about their own steps. */
	receive(number, step) {
		const bytes = toBytes(step);
		const answer = this.#change("receive", { number }, bytes);
		if (answer.ok && this.pending.size) {
			const who = whoSent(bytes);
			if (who?.writer === this.writer) this.pending.delete(who.seq);
		}
		return answer;
	}

	/** The log's word that it refused this writer's step `seq`. */
	refused(seq, why) {
		const answer = this.#change("refused", { seq, why });
		if (answer.ok) this.pending.delete(seq);
		return answer;
	}

	/**
	 * Cuts the journal: the text as it is now, the counts and the history become its start. Only when
	 * nothing waits for the log and no step is open; false otherwise.
	 */
	checkpoint() {
		if (this.role !== "writer" && this.role !== "alone") return false;
		const saved = this.#read("save");
		if (!saved.head.ok || !saved.head.quiet) return false;
		// Half a megabyte for each cut that closes up a long film: packed, as only a module of this build gets it back.
		const history = this.#read("history", { packed: true });
		if (!history.head.ok) return false;
		const { seen, next } = saved.head;
		const fields =
			this.role === "alone"
				? { as: "alone", next }
				: { as: "writer", writer: this.writer, seen, next };
		this.journal.checkpoint([
			{ name: "open", bytes: encodeCall("open", fields, saved.body), ok: true },
			{
				name: "setHistory",
				bytes: encodeCall("setHistory", {}, history.body),
				ok: true,
			},
		]);
		return true;
	}

	/**
	 * What a writer takes along when its page loads again: its name, the last step of the log it has, its count, its
	 * history and the steps the log has not answered. keep.js stores it.
	 */
	leave() {
		let history = null;
		if (!this.#notNow() && this.role && this.role !== "log") {
			const read = this.#read("history");
			if (read.head.ok) history = toText(read.body);
		}
		if (history === null) {
			const kept = this.journal.start.find((call) => call.name === "setHistory");
			if (kept) history = toText(decode(kept.bytes).body);
		}
		return {
			writer: this.writer,
			seen: this.seen,
			next: this.next,
			history,
			steps: [...this.pending.values()],
		};
	}

	/**
	 * Loads the log's text at its step `seen`, in place of this writer's own. Its history stays, and
	 * its unanswered steps wait again: `send` holds them, to send again as they are. `answered` is
	 * the count of this writer's last step the log answered, as the log's save says it: steps up to
	 * it are in the text, or were refused, and don't wait.
	 */
	reload(text, seen, answered = 0) {
		const left = this.leave();
		const gap = seen !== left.seen;
		const opened = this.open(text, {
			as: "writer",
			writer: left.writer,
			seen,
			next: left.next,
			history: gap ? withoutThose(left.history, left.steps, answered) : left.history,
			gap,
		});
		if (!opened.ok) return opened;
		return this.takeUp(left.steps, answered);
	}

	/**
	 * The steps of the log that came between the history this project was opened with and its text: the history learns of
	 * them. After `takeUp`.
	 */
	missed(steps) {
		return this.#change("missed", {}, `[${steps.map(toText).join(",")}]`);
	}

	/**
	 * Takes up steps this writer made before it was loaded again, in their order, but for those the
	 * log answered already (`answered`, as in `reload`).
	 */
	takeUp(steps, answered = 0) {
		const send = [];
		const dropped = [];
		for (const step of steps) {
			const bytes = toBytes(step);
			const who = whoOf(bytes);
			if (who && who.seq <= answered) continue;
			const answer = this.#change("takeUp", {}, bytes);
			if (answer.ok && who) {
				this.pending.set(who.seq, bytes);
				send.push(bytes);
			} else dropped.push(answer.why ?? "this is no step");
		}
		return { ...this.state(), send, dropped };
	}

	/**
	 * A call the module made itself, with the answer it gave: an interface module changes the project
	 * from the inside when the person edits, and those calls never passed this host. It is kept as one
	 * of the host's own: in the journal, with the steps to send on as `send`. `call` and `answer` are
	 * their bytes, in the order the module made them.
	 */
	made(call, answer) {
		const bytes = toBytes(call).slice();
		const name = decode(bytes).head.do;
		const { head, body } = decode(toBytes(answer));
		if (typeof name !== "string" || READS.has(name)) return head;
		const kept = this.#keep(name, bytes, head, body);
		this.#cut();
		return kept;
	}

	/**
	 * Several such calls as a module lists them: a line `[[call, answer], …]` with their lengths, a
	 * line break, and their bytes in that order. Answers what `made` answers for each.
	 */
	madeList(bytes) {
		const all = toBytes(bytes);
		let cut = all.indexOf(10);
		if (cut < 0) cut = all.length;
		let sizes;
		try {
			sizes = JSON.parse(toText(all.subarray(0, cut)));
		} catch {
			sizes = null;
		}
		const whole = (size) => Number.isInteger(size) && size >= 0;
		if (!Array.isArray(sizes) || !sizes.every((pair) => Array.isArray(pair) && whole(pair[0]) && whole(pair[1])))
			return [failure("call", "the list of the module's own calls has no line of lengths")];
		const answers = [];
		let at = cut + 1;
		for (const [callSize, answerSize] of sizes) {
			if (at + callSize + answerSize > all.length) {
				answers.push(failure("call", "the list of the module's own calls ends early"));
				break;
			}
			answers.push(this.made(all.subarray(at, at + callSize), all.subarray(at + callSize, at + callSize + answerSize)));
			at += callSize + answerSize;
		}
		return answers;
	}

	/** A call that changes the project: kept in the journal when the module took it. */
	#change(name, fields, body, label) {
		const bytes = encodeCall(name, fields, body);
		const { head, body: rest } = this.#ask(name, bytes, label);
		const answer = this.#keep(name, bytes, head, rest);
		this.#cut();
		return answer;
	}

	/** Keeps a call the module took: the journal, the counts, and the steps its answer says to send. */
	#keep(name, bytes, head, rest) {
		if (!head.ok && NOTHING_DONE.has(head.kind)) return head;
		// A message of a feature package that changed nothing.
		if (head.same) return rest.length ? { ...head, text: rest.slice() } : head;
		this.journal.add(name, bytes, head.ok === true);
		this.#noted(head);
		const answer = { ...head, send: [] };
		if (head.send) {
			const texts = pieces(
				rest,
				head.send.map(([, length]) => length),
			);
			head.send.forEach(([seq], i) => {
				this.pending.set(seq, texts[i]);
				answer.send.push(texts[i]);
			});
		}
		return answer;
	}

	/** Cuts the journal when it is long and nothing waits for the log. */
	#cut() {
		if (
			this.checkpointAfter &&
			this.quiet &&
			this.journal.calls.length >= this.checkpointAfter
		)
			this.checkpoint();
	}

	#noted(head) {
		if (head.seen === undefined) return;
		this.writer = head.writer;
		this.seen = head.seen;
		this.next = head.next;
		this.quiet = head.quiet;
	}

	// The log's calls

	/**
	 * Takes a step a writer proposes. `answer` is "accepted" (with `number`, and `step`: the bytes
	 * every writer gets), "known", "refused", "gap" or "bad".
	 */
	propose(step) {
		const bytes = encodeCall("propose", {}, step);
		const { head, body } = this.#ask("propose", bytes);
		if (head.kind === "trap") {
			// The step is left out. It counts as answered, so that its writer goes on after it.
			const who = whoOf(toBytes(step));
			if (who) this.pass(who.writer, who.seq);
			return {
				v: head.v,
				ok: true,
				answer: "bad",
				why: "this step made the editor fail and was left out",
				trap: head.trap,
				...who,
			};
		}
		if (!head.ok) return head;
		if (head.answer !== "known" && head.answer !== "gap")
			this.journal.add("propose", bytes, true);
		return head.answer === "accepted" ? { ...head, step: body } : head;
	}

	/**
	 * The step `seq` of `writer` counts as answered without being taken, so that the writer goes on
	 * after it. `propose` does this for a step that made the module trap; a server that plays its
	 * stored steps again after a start does it for the same steps.
	 */
	pass(writer, seq) {
		const bytes = encodeCall("pass", { writer, seq });
		const { head } = this.#ask("pass", bytes);
		if (head.ok) this.journal.add("pass", bytes, true);
		return head;
	}

	/**
	 * The text of `save` is safely stored: it becomes the journal's start, and the journal and the
	 * log let go of the steps it holds, by number.
	 */
	saved(save) {
		if (this.role !== "log") return failure("call", "only the log is told about saves");
		const start = encodeCall(
			"open",
			{ as: "log", last: save.last, answered: save.answered },
			save.text,
		);
		this.journal.checkpoint(
			[{ name: "open", bytes: start, ok: true }],
			save.place,
		);
		return this.#read("forget", { number: save.last }).head;
	}

	// Traps

	#notNow() {
		if (this.ready) return failure("busy", "the editor is starting again");
		if (this.broken) return failure("broken", this.broken, { tell: TELL.broken });
		return null;
	}

	#ask(name, bytes, label) {
		const not = this.#notNow();
		if (not) return { head: not, body: NO_BYTES };
		const via = this.via;
		this.via = null;
		try {
			const answer = via
				? this.module.call(bytes, via.export, ...via.more)
				: this.module.call(bytes);
			return decode(answer);
		} catch (error) {
			if (!(error instanceof Trap)) throw error;
			return { head: this.#afterTrap(name, bytes, label, error), body: NO_BYTES };
		}
	}

	/**
	 * A trap outside this host's calls, as in an interface module's drawing: the module is made
	 * again from the journal, and nothing is left out.
	 */
	recover(error) {
		const trap = error instanceof Trap ? error : new Trap(null, error);
		return this.#afterTrap(null, null, null, trap);
	}

	#afterTrap(name, bytes, label, trap) {
		this.traps += 1;
		const more = { trap: trap.record, message: trap.message };
		this.lastCrash = makeCrash({
			build: this.build,
			role: this.role,
			trap: trap.record,
			message: trap.message,
			journal: this.journal,
			during: bytes,
		});
		this.onCrash?.(this.lastCrash);
		if (name === "open") {
			// The next `open` starts a new module. A project that was open comes back in `open`.
			this.broken = "the module stopped while it opened a file";
			return this.#tell(failure("trap", "this file makes the editor fail", { ...more, leftOut: true }), TELL.file);
		}
		const failed = this.#playAgain();
		if (failed) return this.#tell({ ...failed, ...more }, TELL.broken);
		if (name === null || READS.has(name))
			return this.#tell(failure("trap", "the editor started again", { ...more, leftOut: false }), TELL.again);
		if (LOG_WORD.has(name))
			return this.#tell(failure("lost", "the editor failed on a step of the log", more), TELL.lost);
		return this.#tell(
			failure("trap", "the editor failed on this and left it out", { ...more, leftOut: true }),
			TELL.leftOut(label),
		);
	}

	#tell(head, line) {
		if (this.ready) head.ready = this.ready;
		head.tell = line;
		this.onTell?.(line, head);
		return head;
	}

	/** A new module, and the journal played into it. Null when that worked, or when it goes on later. */
	#playAgain() {
		let module;
		try {
			module = this.start();
		} catch (error) {
			this.broken = `no new module starts: ${error.message}`;
			return failure("broken", this.broken);
		}
		if (typeof module?.then === "function") {
			this.ready = module.then(
				(started) => {
					this.ready = null;
					return this.#play(started);
				},
				(error) => {
					this.ready = null;
					this.broken = `no new module starts: ${error.message}`;
					return failure("broken", this.broken);
				},
			);
			return null;
		}
		return this.#play(module);
	}

	#play(module) {
		this.module = module;
		const calls = this.journal.all();
		try {
			if (calls.length) module.reserveForOpen(calls[0].bytes.length);
			for (const call of calls) module.call(call.bytes);
		} catch (error) {
			if (!(error instanceof Trap)) throw error;
			this.broken = `the journal doesn't play: ${error.message}`;
			return failure("broken", this.broken);
		}
		return null;
	}
}

const editsBytes = (edits) =>
	typeof edits === "string" || edits instanceof Uint8Array
		? toBytes(edits)
		: toBytes(JSON.stringify(edits));

/** How a step of the log begins (`step_text` in project/wire.blood). */
const STEP_HEAD = /^\{"v":\d+,"writer":("(?:[^"\\]|\\.)*"),"seq":(\d+)[,}]/;

/**
 * The same of a step that is known to be one, because the module read it: what it begins with is enough. A cut that
 * closes up a long film is half a megabyte.
 */
export function whoSent(step) {
	const [, writer, seq] = STEP_HEAD.exec(toText(toBytes(step).subarray(0, 400))) ?? [];
	return writer ? { writer: JSON.parse(writer), seq: Number(seq) } : whoOf(step);
}

/** The writer and the count of a step, from its JSON. Null when it is none. */
export function whoOf(step) {
	try {
		const { writer, seq } = JSON.parse(toText(step));
		return typeof writer === "string" && Number.isInteger(seq) ? { writer, seq } : null;
	} catch {
		return null;
	}
}
