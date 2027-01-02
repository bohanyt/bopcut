// One open project in the server: the module as the log, the project's folder, and who listens.
//
// What leaves a room is on the disk first. A step is proposed, the module takes or refuses it in
// memory, the answer's record is added to steps.log, and only then the writer gets its answer and
// the others get the step. So a server that stops at any moment has lost nothing it answered, and
// a writer never holds a step the disk does not.
//
// There is one line of work for the disk (`#loop`): records are added in the order the module took
// them, several at once when they come fast, and a save runs between them, never beside them.
//
// Timers exist only while something is owed: one after the last step until the text is saved, one
// while a write failed until it works again, one while nobody listens until the project is closed.
// A project that is open and quiet has none, and nothing is asked again and again.

import { whoOf, whoSent } from "../web/host/host.js";
import { failure, idsIn, spokenOf, TAKEN, toBytes, toText } from "../web/host/message.js";
import { disk as realDisk, renameSoon, whyNotWritten } from "./disk.js";
import { FORMAT } from "./format.js";
import { Lock } from "./lock.js";
import { isAgent } from "./people.js";
import { Refusal } from "./refusal.js";
import { idOfRemoved, removedName } from "./removed-name.js";
import { isNewer, isProject, makeProject, Store } from "./store.js";
import { clearDrafts } from "./unfinished.js";
import { Versions } from "./versions.js";

const HELD = "Your changes stay in this window and are written as soon as that works again.";
const REFUSALS_KEPT = 256;
/** So many of the last steps, and bytes of them, a room keeps when the text is stored. */
const RECENT = { steps: 512, bytes: 4 << 20 };

const later = (run, after) => {
	const timer = setTimeout(run, after);
	timer.unref?.();
	return timer;
};

function sameBytes(a, b) {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
	return true;
}

/**
 * A step put something in under an id that somebody else gave first, so it was refused. Until its writer heard of that,
 * the steps it makes speak of its own clip by that id, and here it is the other one's: `clashes` has those ids by the
 * writer, and the number of the step up to which it did not hear of them.
 */
function noteClash(clashes, host, bytes, answer) {
	if (answer.answer !== "refused" || !TAKEN.test(answer.why ?? "")) return;
	const { writer, edits } = JSON.parse(toText(bytes));
	const ids = idsIn(edits);
	if (ids.length) clashes.set(writer, { ids: new Set([...(clashes.get(writer)?.ids ?? []), ...ids]), until: host.state().last });
}

export class Room {
	listeners = new Set();
	/** The number of the last step that is on the disk and went out. */
	delivered = 0;
	/** For each writer the count of its last step whose answer went out. */
	heard = new Map();
	/** The last refusals of each writer, for one that could not hear them. */
	refusals = new Map();
	/** Set while a write fails: `{ why, tries }`. */
	trouble = null;
	/** A promise from the moment the room starts to close. */
	closing = null;
	/** How often the text was stored. */
	saves = 0;

	#owed = [];
	/** The last steps that went out, for a window that was away for a moment: the module lets go of those the stored text has. */
	#recent = [];
	#recentBytes = 0;
	/** See `noteClash`. */
	#clashes;
	/** The save of a file that was put right or that an older version wrote, until the first step. `old`: what that one wrote. */
	#right = null;
	#working = null;
	#wantSave = false;
	#sinceSave = 0;
	#savedPlace;
	#failed = false;
	#saveTimer = null;
	#retryTimer = null;
	#closeTimer = null;

	constructor({ id, host, store, opened, place, build, options, onClose, versions, clashes }) {
		this.#clashes = clashes;
		this.onClose = onClose;
		this.versions = versions;
		this.id = id;
		this.host = host;
		this.store = store;
		this.build = build;
		this.line = opened.line;
		this.notes = opened.notes;
		this.options = options;
		this.#savedPlace = place;
		const state = host.state();
		this.delivered = state.last;
		this.heard = new Map(state.answered);
		this.#sinceSave = opened.records.length;
		// Those of the log before this one, and those that came since the text was stored: a window may come back to another server.
		for (const { number, step } of [...opened.earlier, ...(host.since(opened.last).steps ?? [])]) this.#remember(number, step);
		this.touch();
	}

	/** Reads the folder, opens its text in a new module, and plays the steps the log has since. */
	static async open({ id, store, makeHost, build, options, onClose, versions, recovered, replaced }) {
		const opened = await store.open();
		if (opened.damaged) {
			const why = recovered ? "" : await Room.#putTogether({ id, store, makeHost, versions }, opened.damaged);
			if (why) return Room.open({ id, store, makeHost, build, options, onClose, versions, replaced, recovered: { kind: "recovered", why } });
			await store.close();
			throw opened.damaged.length ? new Refusal("damage", "This project's file is damaged, and there is no copy of it that opens.") : new Refusal("gone", "There is no project in this folder.");
		}
		// The folder is this server's now: what one before it was writing is nobody's.
		await clearDrafts(store.folder);
		if (replaced) opened.notes.push({ kind: "changedOutside", why: replaced });
		if (recovered) opened.notes = [recovered];
		const host = makeHost();
		if (host.ready) await host.ready;
		const at = host.open(opened.text, { as: "log", last: opened.last, answered: opened.answered });
		if (!at.ok) {
			host.dispose();
			await store.close();
			throw new Refusal(at.kind === "damage" ? "damage" : "broken", at.why ?? "This project can't be opened.");
		}
		opened.earlier = await store.earlier().catch(() => []);
		// A file the module put right when it opened it. Its text is not the one on the disk.
		const first = host.save();
		const repaired = first.ok && !sameBytes(first.text, opened.text);
		const isOlder = opened.format < options.format;
		let place = host.journal.place;
		const clashes = new Map();
		for (const record of opened.records) {
			const done = played(host, record);
			if (record.k === "step" && done.ok) noteClash(clashes, host, record.body, done);
			if (!done.ok) {
				host.dispose();
				await store.close();
				throw new Refusal("broken", `The step log of this project can't be played: ${done.why}`);
			}
		}
		if (!repaired && !isOlder) return new Room({ id, host, store, opened, place, build, options, onClose, versions, clashes });
		// Somebody who only looks at a project does not change its file. The text that was put right
		// waits, and goes to the disk just before the first step does.
		const right = host.save({ length: true });
		place = right.place;
		const room = new Room({ id, host, store, opened: { ...opened, records: [] }, place, build, options, onClose, versions, clashes });
		room.#right = { ...right, old: isOlder ? { text: opened.text, format: opened.format } : null };
		return room;
	}

	/**
	 * Puts a project together again whose file can't be read, as after a power cut: from what the file was made of
	 * (`before` of store.js), or else from its latest version that opens. Answers the line for the person, or "" when there is neither.
	 */
	static async #putTogether({ id, store, makeHost, versions }, damaged) {
		const host = makeHost();
		try {
			if (host.ready) await host.ready;
			const before = await store.before();
			/** What the pair gives: `{ text, at, isNow, isWhole }`. `isNow`: the log of now goes on from it. */
			let pair = null;
			if (before && host.open(before.text, { as: "log", last: before.last, answered: before.answered }).ok) {
				let [isNow, isWhole, at] = [false, true, null];
				for (const part of before.parts) {
					if (host.state().last !== part.last) continue;
					isWhole = part.records.every((record) => played(host, record).ok) && !part.isCut && isWhole;
					isNow ||= part.isNow;
					at = part.at ?? at;
				}
				const saved = host.broken ? { ok: false } : host.save({ length: true });
				if (saved.ok) pair = { text: saved.text, at: at ?? before.at, isNow, isWhole };
			}
			// A version of the editor that knows of no pair may have saved since: then the newest of all there is counts.
			const version = pair?.isNow ? null : newestThatOpens(makeHost, versions, id);
			if (!pair && !version) return "";
			const isVersion = !pair || (!!version && Date.parse(version.at) > pair.at);
			const isAll = !isVersion && pair.isNow && pair.isWhole;
			const at = isVersion ? version.at : new Date(pair.at).toISOString();
			const back = isAll ? "Everything in it is back." : !isVersion && pair.isNow ? "It is back as it was saved last." : `This is the version of ${at.slice(0, 16).replace("T", " ")} (UTC).`;
			const { aside, log } = await store.replace(damaged, isVersion ? version.text : pair.text, { isAll, isOurs: !isVersion });
			if (aside) return `The project's file was damaged. ${back} The damaged file is kept as ${aside}${log && `, the changes since then as ${log}`}.`;
			return `The project's file was gone. ${back}${log && ` The changes since then are kept as ${log}.`}`;
		} catch (error) {
			await store.close();
			if (error?.name === "Refusal") throw error;
			throw new Refusal("trouble", `This project's file is damaged, and it can't be put right now: ${whyNotWritten(error)}`);
		} finally {
			host.dispose();
		}
	}

	/** Set while the project's file is one that was put right when it opened, or an older version's, and is not stored so yet. */
	get repaired() {
		return this.#right !== null;
	}

	get unsaved() {
		return this.host.journal.place !== this.#savedPlace;
	}

	get held() {
		return this.#owed.length;
	}

	/** The timers that are set now, by what they wait for. A quiet project has none. */
	get waiting() {
		const out = [];
		if (this.#saveTimer) out.push("save");
		if (this.#retryTimer) out.push("retry");
		if (this.#closeTimer) out.push("close");
		return out;
	}

	// What a writer asks

	/**
	 * Takes a step a writer proposes. The answer comes when the step is on the disk: "accepted"
	 * with its number, "refused" with the reason, "known", "gap", "bad"; or "held" when the disk
	 * can't take it now. A held step is not lost: it goes out when the disk works again, and its
	 * writer keeps it until then.
	 */
	propose(step) {
		if (this.closing) return Promise.resolve(failure("again", "This project is closing here: ask again."));
		this.touch();
		const bytes = toBytes(step);
		const clash = this.#clashes.size ? this.#clashOf(bytes) : null;
		const answer = clash ?? this.host.propose(bytes);
		if (this.host.broken) {
			this.#fail();
			return Promise.resolve(failure("again", "The project is loaded again here: ask again."));
		}
		if (!answer.ok || answer.answer === "known" || answer.answer === "gap") return Promise.resolve(answer);
		const who = answer.answer === "accepted" ? whoSent(bytes) : whoOf(bytes);
		// A step nobody could read changed nothing.
		if (!who) return Promise.resolve(answer);
		// A step that made the module fail was left out there, and counts as answered.
		if (!clash) noteClash(this.#clashes, this.host, bytes, answer);
		const record = answer.trap || clash
			? { k: "pass", writer: who.writer, seq: who.seq }
			: { k: "step", body: bytes };
		return new Promise((resolve) => {
			this.#owed.push({ record, answer, who, resolve });
			this.#work();
		});
	}

	/** The refusal of a step that speaks of a clip of its writer by an id which is somebody else's here (`noteClash`), or null. */
	#clashOf(bytes) {
		const who = whoOf(bytes);
		const clash = who && this.#clashes.get(who.writer);
		if (!clash) return null;
		const { base, edits } = JSON.parse(toText(bytes));
		if (!(base < clash.until)) {
			this.#clashes.delete(who.writer);
			return null;
		}
		const id = spokenOf(edits, clash.ids);
		const answered = this.host.state().answered.find(([name]) => name === who.writer)?.[1] ?? 0;
		// One that comes again, or too early, is the module's to answer.
		if (id === null || who.seq !== answered + 1 || !this.host.pass(who.writer, who.seq).ok) return null;
		return { v: 1, ok: true, answer: "refused", why: `"${id}" is there already` };
	}

	/**
	 * The text as of the last step that went out, for a writer that starts or starts again. It
	 * waits for the steps that are on their way to the disk.
	 */
	async load() {
		this.touch();
		while (this.#owed.length) {
			if (this.closing) throw new Refusal("again", "This project is closing here: ask again.");
			if (this.trouble) throw new Refusal("trouble", `${this.trouble.why} The project can't be loaded until that works again.`);
			await this.#work();
		}
		if (this.closing) throw new Refusal("again", "This project is closing here: ask again.");
		const save = this.host.save();
		if (!save.ok) {
			if (this.host.broken) this.#fail();
			throw new Refusal("again", "The project is loaded again here: ask again.");
		}
		return {
			head: { v: 1, build: this.build, ...(this.options.builds?.length > 1 && { builds: this.options.builds }), line: this.line, last: save.last, answered: save.answered },
			text: save.text,
		};
	}

	/**
	 * A writer starts to listen. `send(head, body)` gets what happens, in its order:
	 *   { e: "step", number }, with the step's bytes
	 *   { e: "refused", seq, why, … }   this writer's own step was not taken
	 *   { e: "ready", last, answered, refused, … }   it has every step up to `last` now
	 *   { e: "load", why }     it can't follow from where it is: load the text, then listen again
	 *   { e: "trouble", why } and { e: "fine" }   the disk
	 *   { e: "note", why }     a line for the person
	 *   { e: "files" }         the files of the bin changed: ask for their list again
	 *   { e: "versions" }      the earlier versions changed: the same
	 *   { e: "script" }        the script of the project changed: the same
	 *   { e: "brief" }         what the person wants to make, and its sources, changed: the same
	 *   { e: "ai" }            a program with an AI began something here, or is done with it: the same (present.js)
	 *   { e: "asks", got }     an agent's message needs what only a page can make: `got` is what it answered (a cutout)
	 *   { e: "again" }         the project closes here: listen again
	 * `after` is the number of the last step the writer has, `line` the line of steps it follows.
	 * Answers a function that ends the listening.
	 */
	join({ writer, after = 0, line, send }) {
		if (this.closing) {
			send({ e: "again" });
			return () => {};
		}
		this.touch();
		const since = line === this.line && after <= this.delivered ? this.#since(after) : null;
		if (!since?.ok || after < since.first) {
			const changed = line !== this.line && this.notes.find((note) => note.kind === "changedOutside" || note.kind === "recovered");
			send({ e: "load", why: changed ? changed.why : "This window was away for too long to follow step by step." });
			return () => {};
		}
		// A listener that fails is let go. It never stops the room's work.
		const listener = {
			writer,
			at: after,
			send: (head, body) => {
				try {
					send(head, body);
				} catch {
					gone();
				}
			},
		};
		const gone = () => {
			if (!this.listeners.delete(listener)) return;
			if (!isAgent(writer)) this.options.left?.set(this.id, Date.now());
			this.touch();
		};
		for (const { number, step } of since.steps) {
			if (number > this.delivered) break;
			this.#sendStep(listener, number, step);
		}
		listener.send({
			e: "ready",
			line: this.line,
			last: listener.at,
			answered: this.heard.get(writer) ?? 0,
			refused: this.refusals.get(writer) ?? [],
			...(this.trouble && { trouble: `${this.trouble.why} ${HELD}` }),
			...(this.notes.length && { notes: this.notes }),
		});
		this.listeners.add(listener);
		clearTimeout(this.#closeTimer);
		this.#closeTimer = null;
		return gone;
	}

	/** The steps after the number `after`, as the module's `since`: also those it let go of, as far as they are here. */
	#since(after) {
		const since = this.host.since(after);
		const first = this.#recent[0]?.number - 1;
		if (!since.ok || after >= since.first || !(after >= first)) return since;
		return { ok: true, first, steps: this.#recent.filter(({ number }) => number > after) };
	}

	#remember(number, step) {
		this.#recent.push({ number, step: step.slice() });
		this.#recentBytes += step.length;
		const { steps, bytes } = this.options.recent;
		while (this.#recent.length > steps || this.#recentBytes > bytes) this.#recentBytes -= this.#recent.shift().step.length;
	}

	/** Tells every listener something that is no step. */
	tell(head) {
		for (const listener of [...this.listeners]) listener.send(head);
	}

	/** Stores the text now, and answers when it is on the disk: `{ ok, last }`, or the trouble. */
	async flush() {
		for (let round = 0; round < 8; round += 1) {
			if (this.closing) return failure("again", "This project is closing here.");
			if (!this.#owed.length && !this.unsaved) return { ok: true, last: this.delivered };
			this.#wantSave = true;
			await this.#work();
			if (this.trouble) return failure("trouble", this.trouble.why);
		}
		return failure("trouble", "The project keeps changing faster than it is stored.");
	}

	/** A sign of life: a project nobody listens to is closed some time after the last one. */
	touch() {
		clearTimeout(this.#closeTimer);
		this.#closeTimer = null;
		if (this.closing || this.listeners.size) return;
		const { closeAfter } = this.options;
		if (closeAfter === null || closeAfter === undefined || closeAfter === Infinity) return;
		this.#closeTimer = later(() => {
			this.#closeTimer = null;
			if (this.listeners.size) return;
			if (this.options.people?.has(this.id)) this.#learnt();
			else this.close();
		}, closeAfter);
	}

	/** Has what people did here learnt from before the project closes: some time after that it does. */
	async #learnt() {
		const { people, learn } = this.options;
		await learn(this.id).catch(() => {});
		// What could not be learnt from does not keep a project open.
		if (!this.listeners.size) people.take(this.id);
		this.touch();
	}

	/**
	 * Stores what is owed, tells the listeners to come again, and lets go of the module. What the
	 * disk does not take now stays with its writers, who send it again.
	 */
	close() {
		if (this.closing) return this.closing;
		clearTimeout(this.#saveTimer);
		clearTimeout(this.#retryTimer);
		clearTimeout(this.#closeTimer);
		this.#saveTimer = null;
		this.#retryTimer = null;
		this.#closeTimer = null;
		let done;
		this.closing = new Promise((resolve) => {
			done = resolve;
		});
		(async () => {
			try {
				if (this.#working) await this.#working;
				for (let round = 0; round < 4 && !this.#failed; round += 1) {
					if (!this.#owed.length && !this.unsaved) break;
					this.#wantSave = true;
					await this.#run();
					if (this.trouble) break;
				}
			} finally {
				for (const entry of this.#owed.splice(0))
					entry.resolve(failure("again", "This project closed here before the step was written: send it again."));
				for (const listener of [...this.listeners]) listener.send({ e: "again" });
				this.listeners.clear();
				this.host.dispose();
				// The folder is free for the next server, or for this one's next opening, from here.
				await this.store.close().catch(() => {});
				this.onClose?.(this);
				done();
			}
		})();
		return this.closing;
	}

	// The disk

	#work() {
		if (this.closing) return this.#working ?? Promise.resolve();
		return this.#run();
	}

	#run() {
		clearTimeout(this.#retryTimer);
		this.#retryTimer = null;
		// The work starts in a turn of its own, so it is known as running before it can end.
		this.#working ??= Promise.resolve().then(() => this.#loop());
		return this.#working;
	}

	async #loop() {
		try {
			for (;;) {
				if (this.#failed) return;
				if (this.#owed.length) {
					const batch = this.#owed.slice();
					try {
						await this.#storeRight();
						await this.store.append(batch.map((entry) => entry.record));
					} catch (error) {
						this.#troubled(error, batch);
						return;
					}
					this.#owed.splice(0, batch.length);
					this.#fine();
					for (const entry of batch) this.#deliver(entry);
					continue;
				}
				if (!this.#wantSave) return;
				// Nothing is owed: the module holds exactly what the disk has.
				if (!this.unsaved) {
					this.#wantSave = false;
					continue;
				}
				// The stored file says how long the project is now, for the list of projects.
				const save = this.host.save({ length: true });
				if (!save.ok) {
					this.#fail();
					return;
				}
				try {
					await this.store.save(save.text, { last: save.last, answered: save.answered });
				} catch (error) {
					this.#troubled(error, []);
					return;
				}
				this.host.saved(save);
				this.#savedPlace = save.place;
				this.#sinceSave = 0;
				this.#wantSave = false;
				this.saves += 1;
				clearTimeout(this.#saveTimer);
				this.#saveTimer = null;
				this.#fine();
			}
		} finally {
			// At the work's end and not a turn later: a step that comes right after the last answer
			// starts new work, and is not left to wait for work that is over.
			this.#working = null;
			this.#after();
		}
	}

	/**
	 * The text on the disk has to be the one every stored step was made on, also for a later version
	 * that puts such a file right another way. What an older version wrote is kept as an earlier version first: it can't
	 * read what is written from here on.
	 */
	async #storeRight() {
		const right = this.#right;
		if (!right) return;
		if (right.old && this.versions) {
			const [last] = this.versions.list(this.id);
			// A server that stopped right here kept it already.
			const isKept = last?.kind === "update" && sameBytes(right.old.text, new Uint8Array(this.versions.text(this.id, last.id)));
			if (!isKept) this.versions.add(this.id, { at: new Date().toISOString(), kind: "update", format: right.old.format }, right.old.text);
			this.tell({ e: "versions" });
		}
		await this.store.save(right.text, { last: right.last, answered: right.answered });
		this.host.saved(right);
		this.#right = null;
		this.saves += 1;
	}

	#after() {
		if (this.closing || this.#failed) return;
		if (this.trouble) {
			const waits = this.options.retry;
			const wait = waits[Math.min(this.trouble.tries, waits.length) - 1];
			// Something is owed to the disk: this timer keeps the server going until it is written.
			this.#retryTimer = setTimeout(() => {
				this.#retryTimer = null;
				this.#work();
			}, wait);
		} else if (this.#owed.length || this.#wantSave) this.#work();
	}

	#deliver({ answer, who, resolve }) {
		const { step, ...rest } = answer;
		this.heard.set(who.writer, Math.max(this.heard.get(who.writer) ?? 0, who.seq));
		if (answer.answer === "accepted") {
			this.delivered = answer.number;
			this.#remember(answer.number, step);
			this.options.people?.add(this.id, who.writer, step);
			this.options.stepped?.(this.id, step);
			for (const listener of this.listeners) this.#sendStep(listener, answer.number, step);
		} else {
			const { v, ok, answer: said, trap, writer, ...why } = rest;
			const told = { seq: who.seq, ...why };
			const kept = this.refusals.get(who.writer) ?? [];
			kept.push(told);
			this.refusals.set(who.writer, kept.slice(-REFUSALS_KEPT));
			for (const listener of this.listeners)
				if (listener.writer === who.writer) listener.send({ e: "refused", ...told });
		}
		this.#sinceSave += 1;
		if (this.#sinceSave >= this.options.saveEvery) this.#wantSave = true;
		else this.#saveLater();
		resolve(rest);
	}

	#sendStep(listener, number, step) {
		if (number <= listener.at) return;
		listener.at = number;
		listener.send({ e: "step", number }, step);
	}

	#saveLater() {
		const { saveAfter } = this.options;
		clearTimeout(this.#saveTimer);
		this.#saveTimer = null;
		if (this.closing || saveAfter === null || saveAfter === undefined || saveAfter === Infinity) return;
		this.#saveTimer = later(() => {
			this.#saveTimer = null;
			this.#wantSave = true;
			this.#work();
		}, saveAfter);
	}

	#troubled(error, batch) {
		const why = whyNotWritten(error);
		for (const entry of batch) {
			if (entry.held) continue;
			entry.held = true;
			const { resolve } = entry;
			entry.resolve = () => {};
			resolve({ v: 1, ok: true, answer: "held", why: `${why} ${HELD}` });
		}
		const news = this.trouble?.why !== why;
		this.trouble = { why, tries: (this.trouble?.tries ?? 0) + 1, error };
		if (news) for (const listener of this.listeners) listener.send({ e: "trouble", why: `${why} ${HELD}` });
	}

	#fine() {
		if (!this.trouble) return;
		this.trouble = null;
		for (const listener of this.listeners) listener.send({ e: "fine" });
	}

	/** The module can't go on with this project. Everything answered is on the disk: close, and the next call opens it from there. */
	#fail() {
		this.#failed = true;
		this.close();
	}
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

/** Does again what a record of the log says. */
const played = (host, record) => (record.k === "step" ? host.propose(record.body) : record.k === "pass" ? host.pass(record.writer, record.seq) : { ok: true });

/** The newest earlier version (versions.js) that opens: `{ at, text }`, or null. */
function newestThatOpens(makeHost, versions, id) {
	for (const { id: version, at } of versions?.list(id) ?? []) {
		const host = makeHost();
		try {
			const text = new Uint8Array(versions.text(id, version));
			if (host.open(text, { as: "log", last: 0, answered: [] }).ok) return { at: String(at), text };
		} catch {
			// This one is gone or damaged too.
		} finally {
			host.dispose();
		}
	}
	return null;
}

/** The open projects of a server, each in its folder under `root`. */
export class Rooms {
	#rooms = new Map();
	/** The projects that are being deleted right now. */
	#going = new Set();
	/** Those that lie closed for a moment, each with the promise of its end (`within`). */
	#shut = new Map();
	/** What a window that had a project open is told once it was replaced by another text. */
	#replaced = new Map();

	/**
	 * `makeHost()` answers a new host for one project (web/host/host.js); `build` is the hash of
	 * its module. `builds`: the hashes of other modules made from the same rules, as an interface
	 * module that has this one in it; a writer that runs one of them is let in too. Times are in
	 * milliseconds:
	 *   saveAfter   the text is stored this long after the last step (the steps themselves are on
	 *               the disk at once), and at the latest after `saveEvery` steps
	 *   closeAfter  a project nobody listens to is closed this long after its last call
	 *   retry       the waits between tries while a write fails; the last one repeats
	 * `disk` stands in for the files (disk.js), and `owner` for this process as the holder of the
	 * folders' locks (lock.js), and `format` for what this version writes (format.js), for checks.
	 */
	constructor({ root, makeHost, build, builds = [], disk = realDisk, owner, saveAfter = 1500, saveEvery = 512, closeAfter = 30000, retry = [250, 500, 1000, 2000, 5000, 10000], format = FORMAT, recent = RECENT }) {
		this.root = root.replace(/[\\/]+$/, "");
		this.makeHost = makeHost;
		this.build = build;
		/** The builds whose steps this server takes: its own, and those of modules that have the same rules in them. */
		this.builds = [...new Set([build, ...builds])];
		this.disk = disk;
		this.owner = owner;
		this.versions = new Versions({ root: this.root });
		this.format = format;
		this.makeStore = (folder) => new Store(folder, { disk, owner, format });
		/** When a person had each project open last, in milliseconds: what an agent does after it is new to them. */
		this.left = new Map();
		this.options = { saveAfter, saveEvery, closeAfter, retry, builds: this.builds, format, recent, left: this.left };
	}

	/** Holds what people do in `people` (people.js). `learn(id)` takes it from there, before a project closes. */
	learnWith(people, learn) {
		Object.assign(this.options, { people, learn });
	}

	/** Whether a writer with this build of the module may send steps. */
	knows(build) {
		return this.builds.includes(build);
	}

	folderOf(id) {
		if (typeof id !== "string" || !ID.test(id)) throw new Refusal("call", "This is no name of a project.");
		return `${this.root}/${id}`;
	}

	/** The room of a project, opened when it is not open. */
	async open(id) {
		const folder = this.folderOf(id);
		for (;;) {
			if (this.#going.has(id)) throw new Refusal("gone", "This project was deleted.");
			while (this.#shut.has(id)) await this.#shut.get(id);
			let pending = this.#rooms.get(id);
			if (!pending) {
				const forget = () => {
					if (this.#rooms.get(id) === made) this.#rooms.delete(id);
				};
				const made = Room.open({
					id,
					store: this.makeStore(folder),
					makeHost: this.makeHost,
					build: this.build,
					options: this.options,
					onClose: forget,
					versions: this.versions,
					replaced: this.#replaced.get(id),
				});
				this.#replaced.delete(id);
				pending = made;
				this.#rooms.set(id, made);
				made.catch(forget);
			}
			const room = await pending;
			if (!room.closing) return room;
			await room.closing;
			if (this.#rooms.get(id) === pending) this.#rooms.delete(id);
		}
	}

	/** Tells who listens to a project something that is no step. A project that is not open has no listener. */
	tell(id, head) {
		this.#rooms.get(id)?.then(
			(room) => room.tell(head),
			() => {},
		);
	}

	/** Tells the people of a project a line, now or when they come: `why` in English, as every line of the server. */
	note(id, why) {
		this.#rooms.get(id)?.then(
			(room) => {
				room.notes.push({ kind: "note", why });
				room.tell({ e: "note", why });
			},
			() => {},
		);
	}

	/** Tells it to all who listen to any project. */
	tellAll(head) {
		for (const id of this.#rooms.keys()) this.tell(id, head);
	}

	/** Whether a newer version of the editor wrote a project: this one leaves it as it is. */
	isNewer(id) {
		return isNewer(this.folderOf(id), this.format);
	}

	/** The names of the projects under `root`, in the order of their letters. */
	async list() {
		const out = [];
		for (const name of (await this.disk.list(this.root)).sort()) {
			// A file among the folders is no project.
			const is = ID.test(name) && (await isProject(`${this.root}/${name}`, { disk: this.disk }).catch(() => false));
			if (is) out.push(name);
		}
		return out;
	}

	/** Makes the project `id` with `text` as its file. Refused when there is one of that name. */
	async create(id, text) {
		await makeProject(this.folderOf(id), typeof text === "string" ? new TextEncoder().encode(text) : text, { disk: this.disk, format: this.format });
	}

	/**
	 * Throws a project away with everything in its folder. Its room is closed first, and who listens to it
	 * hears that it is gone. The folder only gets another name, as which it lies there until it is put back or goes for
	 * good (removed.js): refused when another server or program has it. Answers that name.
	 */
	async remove(id) {
		const folder = this.folderOf(id);
		if (this.#going.has(id)) throw new Refusal("gone", "This project was deleted.");
		this.#going.add(id);
		try {
			await (await this.#rooms.get(id)?.catch(() => null))?.close();
			this.options.people?.take(id);
			// A full disk takes no lock. Who holds one is told of before that.
			const lock = await Lock.take(folder, { disk: this.disk, owner: this.owner }).catch((error) => {
				if (error?.code !== "ENOSPC" && error?.code !== "EDQUOT") throw error;
			});
			const away = removedName(id);
			await lock?.free();
			try {
				await renameSoon(folder, `${this.root}/${away}`);
			} catch (error) {
				throw new Refusal("trouble", `A file of this project is in use, so nothing was deleted (${error.code}). Close what plays it and try again.`);
			}
			return away;
		} finally {
			this.#going.delete(id);
		}
	}

	/** Puts a project back that was thrown away, `away` as `remove` answered it. Another one that has its id by now keeps that. Answers `{ id, name }`. */
	async back(away) {
		const was = idOfRemoved(away);
		const all = new Set(await this.disk.list(this.root));
		if (!was || !all.has(away)) throw new Refusal("gone", "This is gone for good.");
		let id = was;
		for (let n = 2; all.has(id) || this.#going.has(id); n += 1) id = `${was.slice(0, 74)}-${n}`;
		await renameSoon(`${this.root}/${away}`, this.folderOf(id));
		const text = await this.disk.read(`${this.root}/${id}/project.json`).catch(() => null);
		let name = id;
		try {
			name = JSON.parse(toText(text)).metadata.name || id;
		} catch {
			// It is there by its id.
		}
		return { id, name };
	}

	/** `listener(id, step)` hears of every step that went out, as its bytes. */
	hearSteps(listener) {
		this.options.stepped = listener;
	}

	/**
	 * Closes a project, has `work(folder)` change what lies in its folder, and answers what that answers. Who asks for the
	 * project meanwhile waits, and who listened to it comes again by itself. When the work answers something, they hear `why`.
	 */
	async within(id, work, why) {
		const folder = this.folderOf(id);
		while (this.#shut.has(id)) await this.#shut.get(id);
		let open;
		this.#shut.set(id, new Promise((done) => (open = done)));
		try {
			await (await this.#rooms.get(id)?.catch(() => null))?.close();
			const lock = await Lock.take(folder, { disk: this.disk, owner: this.owner });
			try {
				const answer = await work(folder);
				if (answer && why) this.#replaced.set(id, why);
				return answer;
			} finally {
				await lock.free();
			}
		} finally {
			this.#shut.delete(id);
			open();
		}
	}

	/** Whether a project is open now. */
	isOpen(id) {
		return this.#rooms.has(id);
	}

	/** How many projects are open. */
	get size() {
		return this.#rooms.size;
	}

	/** Stores and closes every open project. */
	async close() {
		const all = [...this.#rooms.values()];
		this.#rooms.clear();
		await Promise.all(
			all.map(async (pending) => {
				const room = await pending.catch(() => null);
				await room?.close();
			}),
		);
	}
}
