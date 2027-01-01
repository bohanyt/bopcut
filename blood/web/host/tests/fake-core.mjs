// A stand-in for the module with the same functions and the same calls and answers, written in
// JavaScript. It lets the checks of the host run where no compiler is at hand. It knows one edit
// (the name or the start of a clip) and keeps a writer's steps in the simplest way that is right:
// the project as the log has it, with the waiting steps applied on top.
//
// Checks that must hold for the real module run against the real module: set CORE_WASM.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PAGE = 65536;
const TRAP_AT = 1024;
const TRAP_NAME = "fake.fall";
const FIELD = { name: "name", start: "startTime" };
const WRITER_CALLS = ["run", "undo", "redo", "turn", "skip", "unskip", "begin", "again", "extend", "end", "cancel", "receive", "refused", "takeUp", "missed"];

const fail = (kind, why, more) => ({ v: 1, ok: false, kind, why, ...more });

function findClip(project, scene, id) {
	const found = project.scenes.find((s) => s.id === scene);
	if (!found) return null;
	const { tracks } = found;
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		const clip = track.elements.find((c) => c.id === id);
		if (clip) return clip;
	}
	return null;
}

/** Applies edits, all or none. Answers the edits that take them back, or throws the reason. */
function apply(project, edits, back, mode) {
	const done = [];
	const over = [];
	try {
		edits.forEach((edit, i) => {
			if (edit.do !== "setClip" || !FIELD[edit.set])
				throw Error(`an edit that is known is needed here, not "${edit.do}"`);
			const clip = findClip(project, edit.scene, edit.id);
			if (!clip) throw Error(`there is no clip "${edit.id}"`);
			const reverse = { ...edit, to: clip[FIELD[edit.set]] };
			const was = back?.[back.length - 1 - i];
			if (was && JSON.stringify(was) !== JSON.stringify(reverse)) {
				const what = `the ${edit.set} of clip "${edit.id}" in "${edit.scene}"`;
				if (mode !== "forced") {
					const error = Error(`${what} changed in the meantime`);
					error.at = i;
					error.now = reverse;
					throw error;
				}
				over.push({ what });
			}
			clip[FIELD[edit.set]] = edit.to;
			done.unshift(reverse);
		});
	} catch (error) {
		for (const edit of done) findClip(project, edit.scene, edit.id)[FIELD[edit.set]] = edit.to;
		throw error;
	}
	return { back: done, over };
}

class Writer {
	history = { done: [], undone: [], skipped: [] };
	waiting = [];
	open = null;

	constructor(text, { writer, seen = 0, next = 1 }, alone) {
		this.base = JSON.parse(text);
		this.writer = writer;
		this.seen = seen;
		this.next = next;
		this.alone = alone;
		this.posted = next;
		this.project = structuredClone(this.base);
	}

	/** The project as the log has it, with the waiting steps and the open step on top. */
	rebuild() {
		const told = [];
		this.project = structuredClone(this.base);
		for (const step of this.waiting) {
			const before = step.applied;
			try {
				apply(this.project, step.edits, step.back, step.mode);
				step.applied = true;
			} catch (error) {
				step.applied = false;
				if (before) told.push({ kind: "setAside", label: step.label, why: error.message });
			}
		}
		if (this.open && !this.open.dead) {
			try {
				apply(this.project, this.open.edits);
			} catch (error) {
				this.open.dead = error.message;
				told.push({ kind: "openLost", label: this.open.label, why: error.message });
			}
		}
		return told;
	}

	keep(label, mode, origin, edits, back) {
		const seq = this.next++;
		const id = `${this.writer}#${seq}`;
		if (!origin.undo && !origin.redo) {
			this.history.done.push({ id, label, edits, back });
			this.history.undone = [];
		}
		if (this.alone) apply(this.base, edits);
		else
			this.waiting.push({ seq, label, mode, ...origin, base: this.seen, edits, back, applied: true });
		return seq;
	}

	step(label, mode, origin, edits, was) {
		const { back } = apply(this.project, edits, was, was ? mode : undefined);
		return this.keep(label, mode, origin, edits, back);
	}

	endQuietly() {
		if (this.open) this.end();
	}

	end() {
		const open = this.open;
		this.open = null;
		if (!open) return undefined;
		if (open.dead) {
			this.rebuild();
			throw Error(open.dead);
		}
		if (!open.edits.length) return undefined;
		return this.keep(open.label, open.mode, {}, open.edits, open.back);
	}

	call(name, head, body) {
		const edits = () => JSON.parse(body);
		switch (name) {
			case "run":
				this.endQuietly();
				return { seq: this.step(head.label, head.mode, {}, edits()) };
			case "undo": {
				this.endQuietly();
				const kept = this.history.done.pop();
				if (!kept) return {};
				try {
					const seq = this.step(kept.label, head.mode, { undo: kept.id }, kept.back, kept.edits);
					this.history.undone.push(kept);
					return { seq };
				} catch (error) {
					this.history.done.push(kept);
					throw error;
				}
			}
			case "redo": {
				this.endQuietly();
				const kept = this.history.undone.pop();
				if (!kept) return {};
				try {
					const seq = this.step(kept.label, head.mode, { redo: kept.id }, kept.edits, kept.back);
					this.history.done.push(kept);
					return { seq };
				} catch (error) {
					this.history.undone.push(kept);
					throw error;
				}
			}
			case "turn":
			case "missed":
				return {};
			case "skip": {
				const kept = this.history.done.pop();
				if (kept) this.history.skipped.push(kept);
				return { done: !!kept };
			}
			case "unskip": {
				const kept = this.history.skipped.pop();
				if (kept) this.history.done.push(kept);
				return { done: !!kept };
			}
			case "begin":
				this.endQuietly();
				this.open = { label: head.label, mode: head.mode, edits: [], back: [] };
				return {};
			case "again":
			case "extend": {
				if (!this.open) this.open = { label: "", mode: "strict", edits: [], back: [] };
				const next = name === "again" ? edits() : [...this.open.edits, ...edits()];
				const before = this.open.edits;
				this.open.edits = [];
				this.rebuild();
				try {
					this.open.back = apply(this.project, next).back;
					this.open.edits = next;
				} catch (error) {
					this.open.edits = before;
					this.rebuild();
					throw error;
				}
				return {};
			}
			case "end":
				return { seq: this.end() };
			case "cancel":
				this.open = null;
				this.rebuild();
				return {};
			case "receive": {
				if (head.number <= this.seen) return {};
				if (head.number !== this.seen + 1)
					return fail("lost", `step ${head.number} came, step ${this.seen + 1} is next`);
				const step = JSON.parse(body);
				try {
					apply(this.base, step.edits);
				} catch (error) {
					return fail("lost", `step ${head.number} doesn't fit here: ${error.message}`);
				}
				this.seen = head.number;
				if (step.writer === this.writer) {
					this.waiting = this.waiting.filter((w) => w.seq !== step.seq);
					if (step.seq >= this.next) this.next = step.seq + 1;
					const id = `${this.writer}#${step.seq}`;
					const known = [...this.history.done, ...this.history.undone, ...this.history.skipped];
					if (!step.undo && !step.redo && !known.some((k) => k.id === id))
						this.history.done.push({ id, label: step.label, edits: step.edits, back: step.back });
				}
				const told = this.rebuild();
				return told.length ? { told } : {};
			}
			case "refused": {
				const gone = this.waiting.find((w) => w.seq === head.seq);
				if (!gone) return {};
				this.waiting = this.waiting.filter((w) => w !== gone);
				const { done, undone } = this.history;
				if (gone.undo) {
					const at = undone.findIndex((k) => k.id === gone.undo);
					if (at >= 0) done.push(...undone.splice(at, 1));
				} else if (gone.redo) {
					const at = done.findIndex((k) => k.id === gone.redo);
					if (at >= 0) undone.push(...done.splice(at, 1));
				} else
					for (const list of Object.values(this.history)) {
						const at = list.findIndex((k) => k.id === `${this.writer}#${gone.seq}`);
						if (at >= 0) list.splice(at, 1);
					}
				const told = [{ kind: "refused", label: gone.label, why: head.why }, ...this.rebuild()];
				return { told };
			}
			case "takeUp": {
				this.endQuietly();
				const step = JSON.parse(body);
				if (step.writer !== this.writer)
					throw Error(`this step is of the writer "${step.writer}", not of "${this.writer}"`);
				if (this.waiting.some((w) => w.seq === step.seq)) return {};
				const origin = step.undo ? { undo: step.undo } : step.redo ? { redo: step.redo } : {};
				const id = `${this.writer}#${step.seq}`;
				const known = [...this.history.done, ...this.history.undone, ...this.history.skipped];
				if (!step.undo && !step.redo && !known.some((k) => k.id === id)) {
					this.history.done.push({ id, label: step.label, edits: step.edits, back: step.back });
					this.history.undone = [];
				}
				if (step.seq >= this.next) this.next = step.seq + 1;
				this.waiting.push({ seq: step.seq, label: step.label, mode: step.mode, ...origin, base: step.base, edits: step.edits, back: step.back, applied: false });
				this.rebuild();
				return {};
			}
			default:
				return fail("call", `this editor knows no "${name}"`);
		}
	}

	stepText(w) {
		const origin = w.undo ? { undo: w.undo } : w.redo ? { redo: w.redo } : {};
		return JSON.stringify({ v: 1, writer: this.writer, seq: w.seq, base: w.base, label: w.label, mode: w.mode, ...origin, edits: w.edits, back: w.back });
	}

	state() {
		const { done, undone } = this.history;
		return {
			writer: this.writer,
			seen: this.seen,
			next: this.next,
			waiting: this.waiting.length,
			open: !!this.open,
			quiet: !this.waiting.length && !this.open,
			...(done.length ? { undo: done.at(-1).label } : {}),
			...(undone.length ? { redo: undone.at(-1).label } : {}),
		};
	}
}

class Log {
	entries = [];
	answered = new Map();

	constructor(text, { last = 0, answered = [] }) {
		this.project = JSON.parse(text);
		this.last = last;
		for (const [writer, seq] of answered) this.answered.set(writer, seq);
	}

	state() {
		return {
			last: this.last,
			first: this.last - this.entries.length,
			answered: [...this.answered].sort(([a], [b]) => (a < b ? -1 : 1)),
		};
	}

	propose(body) {
		let step;
		try {
			step = JSON.parse(body);
		} catch {
			return [{ answer: "bad", why: "this is not JSON" }];
		}
		if (typeof step.writer !== "string" || !(step.seq >= 1) || !Array.isArray(step.edits))
			return [{ answer: "bad", why: "this is no step" }];
		const done = this.answered.get(step.writer);
		if (done !== undefined) {
			if (step.seq <= done) {
				const kept = this.entries.find((e) => e.writer === step.writer && e.seq === step.seq);
				return [{ answer: "known", ...(kept ? { number: kept.number } : {}) }];
			}
			if (step.seq > done + 1) return [{ answer: "gap", want: done + 1 }];
		}
		this.answered.set(step.writer, step.seq);
		try {
			const { back, over } = apply(this.project, step.edits, step.back, step.mode);
			this.last += 1;
			const text = JSON.stringify({ ...step, back });
			this.entries.push({ number: this.last, writer: step.writer, seq: step.seq, text });
			return [{ answer: "accepted", number: this.last, ...(over.length ? { overwrote: over } : {}) }, text];
		} catch (error) {
			return [{ answer: "refused", at: error.at ?? 0, why: error.message, ...(error.now ? { now: error.now } : {}) }];
		}
	}
}

class Session {
	writer = null;
	log = null;
	reply = new Uint8Array(0);

	say(head, body = "") {
		const line = encoder.encode(`${JSON.stringify({ v: 1, ok: true, ...head })}\n`);
		const rest = typeof body === "string" ? encoder.encode(body) : body;
		this.reply = new Uint8Array(line.length + rest.length);
		this.reply.set(line);
		this.reply.set(rest, line.length);
		return this.reply.length;
	}

	call(bytes) {
		let cut = bytes.indexOf(10);
		if (cut < 0) cut = bytes.length;
		let head;
		try {
			head = JSON.parse(decoder.decode(bytes.subarray(0, cut)));
		} catch {
			return this.say(fail("call", "the first line of the call is not JSON (byte 0)"));
		}
		if (!head.v) return this.say(fail("call", '"v" is missing'));
		if (head.v > 1)
			return this.say(fail("call", `this call is from a newer version of the editor (format ${head.v}, up to 1 can be read)`));
		const body = decoder.decode(bytes.subarray(Math.min(cut + 1, bytes.length)));
		const mode = head.mode ?? "strict";
		return this.act(head.do, { ...head, mode }, body);
	}

	act(name, head, body) {
		const { writer, log } = this;
		switch (name) {
			case "open": {
				this.writer = null;
				this.log = null;
				let project;
				try {
					project = JSON.parse(body);
				} catch {
					return this.say(fail("damage", "the text stops being JSON"));
				}
				if (!(project?.version >= 31))
					return this.say(fail("damage", "this project is from an older version of the editor, or is not a project file"));
				if (project.version > 32)
					return this.say(fail("damage", `this project is from a newer version of the editor (format ${project.version}, up to 32 can be opened)`));
				const as = head.as ?? "writer";
				if (as === "log") this.log = new Log(body, head);
				else if (as === "alone") this.writer = new Writer(body, { writer: "alone", next: head.next }, true);
				else if (!head.writer) return this.say(fail("call", 'a writer needs a name: "writer" is missing'));
				else this.writer = new Writer(body, head, false);
				return this.say((this.writer ?? this.log).state());
			}
			case "close":
				this.writer = null;
				this.log = null;
				return this.say({});
			case "state":
				return this.say(writer?.state() ?? log?.state() ?? { closed: true });
			case "save":
				if (writer) return this.say(writer.state(), JSON.stringify(writer.project));
				if (log) return this.say(log.state(), JSON.stringify(log.project));
				return this.say(fail("closed", "no project is open"));
			case "history":
				if (!writer) return this.say(fail("closed", "no project is open here as a writer"));
				return this.say({}, JSON.stringify({ v: 1, ...writer.history }));
			case "setHistory": {
				if (!writer) return this.say(fail("closed", "no project is open here as a writer"));
				const { done = [], undone = [], skipped = [] } = JSON.parse(body);
				writer.history = { done, undone, skipped };
				return this.say(writer.state());
			}
			case "propose": {
				if (!log) return this.say(fail("closed", "no project is open here as the log"));
				const [answer, text] = log.propose(body);
				return this.say(answer, text ?? "");
			}
			case "since": {
				if (!log) return this.say(fail("closed", "no project is open here as the log"));
				const kept = log.entries.filter((e) => e.number > head.number);
				const steps = kept.map((e) => [e.number, encoder.encode(e.text).length]);
				return this.say({ first: log.state().first, steps }, kept.map((e) => e.text).join(""));
			}
			case "forget":
				if (!log) return this.say(fail("closed", "no project is open here as the log"));
				log.entries = log.entries.filter((e) => e.number > head.number);
				return this.say(log.state());
			case "pass":
				if (!log) return this.say(fail("closed", "no project is open here as the log"));
				if ((log.answered.get(head.writer) ?? 0) < head.seq) log.answered.set(head.writer, head.seq);
				return this.say(log.state());
			case undefined:
				return this.say(fail("call", '"do" is missing'));
			default: {
				if (!WRITER_CALLS.includes(name)) return this.say(fail("call", `this editor knows no "${name}"`));
				if (!writer) return this.say(fail("closed", "no project is open here as a writer"));
				let answer;
				try {
					answer = writer.call(name, head, body);
				} catch (error) {
					answer = fail("refused", error.message, error.at === undefined ? {} : { at: error.at, now: error.now });
				}
				const out = writer.waiting.filter((w) => w.seq >= writer.posted).map((w) => [w.seq, writer.stepText(w)]);
				if (out.length) writer.posted = out.at(-1)[0] + 1;
				const send = out.map(([seq, text]) => [seq, encoder.encode(text).length]);
				for (const key of Object.keys(answer)) if (answer[key] === undefined) delete answer[key];
				return this.say({ ...answer, ...(send.length ? { send } : {}), ...writer.state() }, out.map(([, text]) => text).join(""));
			}
		}
	}
}

/** Something with the `exports` of the real module. */
export function fakeInstance() {
	const memory = new WebAssembly.Memory({ initial: 17 });
	const sessions = new Map();
	let top = 4096;
	let nextHandle = 1n;
	const blocks = [];
	const view = () => new Uint8Array(memory.buffer);
	const session = (handle) => {
		const found = sessions.get(handle);
		// As in the real module: after a trap in a call, the session is gone and every call traps.
		if (!found) throw new WebAssembly.RuntimeError("unreachable");
		return found;
	};
	const trap = (handle) => {
		sessions.delete(handle);
		const bytes = encoder.encode(TRAP_NAME);
		view().set(bytes, TRAP_AT + 16);
		new DataView(memory.buffer).setUint32(TRAP_AT, 5, true);
		new DataView(memory.buffer).setUint32(TRAP_AT + 4, 77, true);
		new DataView(memory.buffer).setUint32(TRAP_AT + 8, TRAP_AT + 16, true);
		new DataView(memory.buffer).setUint32(TRAP_AT + 12, bytes.length, true);
		throw new WebAssembly.RuntimeError("unreachable");
	};
	const exports = {
		memory,
		__blood_last_trap_ptr: () => TRAP_AT,
		blood_alloc(size) {
			const at = top;
			top += (size + 15) & ~15;
			// Grows in small steps, as the real one does.
			while (top > memory.buffer.byteLength) memory.grow(1);
			blocks.push(at);
			return at;
		},
		blood_free(at) {
			if (blocks.at(-1) === at) {
				blocks.pop();
				top = at;
			}
		},
		core_format: () => 1,
		core_open() {
			const handle = nextHandle++;
			sessions.set(handle, new Session());
			return handle;
		},
		core_close: (handle) => void sessions.delete(handle),
		core_call: (handle, at, length) => session(handle).call(view().slice(at, at + length)),
		core_answer(handle, at, length) {
			const { reply } = session(handle);
			if (length < reply.length) return 0;
			view().set(reply, at);
			return reply.length;
		},
		check_trap(handle, at, length, when) {
			const found = session(handle);
			if (when === 0) trap(handle);
			const said = found.call(view().slice(at, at + length));
			if (when === 1) trap(handle);
			return said;
		},
		check_bytes: (handle, at, length) =>
			session(handle).say({ of: "check", bytes: length }, view().slice(at, at + length)),
	};
	return { exports, pageBytes: PAGE };
}
