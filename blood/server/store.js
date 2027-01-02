// One project's folder on disk, as the server keeps it:
//
//   project.json   the project's file: its whole text, put in place in one go by a rename
//   steps.log      what the log took since that text was written, added at the end
//   project.before.json, steps.before.log
//                  the pair before this one: what project.json was made of. Together they give its text again
//   owner.json     says that this folder is written by this server, and where the project came from
//   lock-<n>       says which server has the project open now (lock.js)
//
// steps.log is records, one after the other. A record is one line of JSON, and when the line has
// "len", that many bytes and a line break after it:
//
//   {"k":"start","v":1,"format":1,"line":"…","last":12,"answered":[["tab-1",9]],"text":"<sha-256 of project.json>"}
//   {"k":"step","at":1798849345602,"len":345,"sum":"<16 hex digits of the sha-256 of the bytes>"}
//   …345 bytes: a step as a writer proposed it…
//   {"k":"pass","writer":"tab-1","seq":4}
//
// The first record says which text the log goes on from, by its hash, and where the log stood then.
// A step is in the log before its writer gets an answer, so the file and the log together always
// hold every answered step:
//
//   - A record is added and waited for (fdatasync). A crash in the middle leaves a record that is
//     not whole at the end; it was never answered, and is cut off.
//   - A save writes project.json.new and steps.log.new (a start record for the new text), then
//     renames the first, then the second. After a crash at any place the folder has a text and a
//     log whose start names that text: the old pair, or the new text with steps.log.new, which
//     `open` then puts in place.
//   - Before that the old text gets a second name, and the old log gets one after: a text that can't be read, as after a
//     power cut or on a bad disk, is played again from that pair (`before`). A version of the editor that knows of no
//     pair leaves it as it is: then the log of now does not go on from it, and the pair is only an older state.
//   - A text that no log names was changed by another program. The text is taken as it is, the
//     log's steps are kept in a file beside it, and the writers are told.
//
// "format" says which version of the editor wrote the text and the log (format.js); before the first step owner.json
// has it. A version that is older than that touches nothing here. So the beginning of that record, up to "format",
// stays as it is in every version to come.

import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { dirname } from "node:path";
import { disk as realDisk } from "./disk.js";
import { FORMAT } from "./format.js";
import { Lock } from "./lock.js";
import { Refusal } from "./refusal.js";

export const LOG_FORMAT = 1;
const PROJECT = "project.json";
const LOG = "steps.log";
const OWNER = "owner.json";
const NEW = ".new";
const BEFORE = { project: "project.before.json", log: "steps.before.log" };
const DRAFTS = new Set([PROJECT, LOG, OWNER, ...Object.values(BEFORE)].map((name) => name + NEW));
const LINE_BREAK = 10;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sumOf = (bytes) => hashOf(bytes).slice(0, 16);

export { Refusal };

/** What another version of the editor says of a project that a newer one wrote. */
const NEWER = "This project was last changed in a newer version of the editor. That version opens it.";

/** Whether a start record is one this version can't read. */
const isAhead = (start, format) => !!start && !(start.v <= LOG_FORMAT && (start.format ?? 1) <= format);

/** Whether a newer version of the editor wrote the project in `folder`. It is only looked at. */
export async function isNewer(folder, format = FORMAT) {
	for (const name of [LOG, LOG + NEW, OWNER]) {
		const file = await open(`${folder}/${name}`).catch(() => null);
		if (!file) continue;
		try {
			const { buffer, bytesRead } = await file.read(Buffer.alloc(200), 0, 200, 0);
			const said = /^\{"(?:k":"start","v|v)":(\d+)(?:,"format":(\d+))?/.exec(buffer.toString("latin1", 0, bytesRead));
			if (said && isAhead({ v: name === OWNER ? 1 : Number(said[1]), format: Number(said[2] ?? 1) }, format)) return true;
		} finally {
			await file.close();
		}
	}
	return false;
}

function concat(parts) {
	let length = 0;
	for (const part of parts) length += part.length;
	const out = new Uint8Array(length);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/** The bytes of records: `{ k, …fields, body? }`. */
export function writeRecords(records) {
	const parts = [];
	for (const { body, ...fields } of records) {
		if (body) {
			parts.push(encoder.encode(`${JSON.stringify({ ...fields, len: body.length, sum: sumOf(body) })}\n`));
			parts.push(body, encoder.encode("\n"));
		} else parts.push(encoder.encode(`${JSON.stringify(fields)}\n`));
	}
	return concat(parts);
}

/**
 * Reads a log: its start record, the records after it, and how many bytes were whole (`good`). It
 * stops at the first record that is not whole.
 */
export function readRecords(bytes) {
	const out = { start: null, records: [], good: 0, cut: 0 };
	if (!bytes) return out;
	let at = 0;
	while (at < bytes.length) {
		const end = bytes.indexOf(LINE_BREAK, at);
		if (end < 0) break;
		let head;
		try {
			head = JSON.parse(decoder.decode(bytes.subarray(at, end)));
		} catch {
			break;
		}
		if (!head || typeof head !== "object" || typeof head.k !== "string") break;
		let next = end + 1;
		if (head.len !== undefined) {
			const { len, sum, ...fields } = head;
			if (!Number.isInteger(len) || len < 0 || next + len + 1 > bytes.length) break;
			const body = bytes.slice(next, next + len);
			if (bytes[next + len] !== LINE_BREAK || sumOf(body) !== sum) break;
			head = { ...fields, body };
			next += len + 1;
		}
		if (!out.start) {
			if (head.k !== "start") break;
			out.start = head;
		} else out.records.push(head);
		at = next;
	}
	out.good = at;
	out.cut = bytes.length - at;
	return out;
}

/** Whether these bytes can be a project at all. One of a newer version, or with a wrong value in it, is JSON: it is told, and never replaced. */
function isJson(bytes) {
	try {
		return typeof JSON.parse(decoder.decode(bytes)) === "object";
	} catch {
		return false;
	}
}

/** What owner.json says, or null when it can't be read: that it is there is enough to know whose folder it is. */
function ownerOf(bytes) {
	try {
		const said = JSON.parse(decoder.decode(bytes));
		return said && typeof said === "object" ? said : null;
	} catch {
		return null;
	}
}

const newLine = () => createHash("sha256").update(`${Date.now()} ${Math.random()} ${process.pid}`).digest("hex").slice(0, 12);

export class Store {
	/** The names of this line of steps, of the last step in the text on disk, and the writers' counts there. */
	line = "";
	last = 0;
	answered = [];
	/** The hash of project.json as it is on disk. */
	#sum = "";
	/** The bytes of steps.log that are whole. Null: there is no log yet. */
	#length = null;
	/** Set when project.json is new and steps.log.new still has to take the log's place. */
	#unfinished = null;
	/** Whether the text before this one is kept: only then the log before this one belongs beside it. */
	#isKept = false;
	/** Held from `open` to `close`: no other server writes this folder meanwhile. */
	#lock = null;

	/** `owner` is who takes the folder's lock (lock.js): this process, when it is left out. `format` is what this version writes. */
	constructor(folder, { disk = realDisk, owner, format = FORMAT } = {}) {
		this.folder = folder.replace(/[\\/]+$/, "");
		this.disk = disk;
		this.owner = owner;
		this.format = format;
	}

	#path(name) {
		return `${this.folder}/${name}`;
	}

	/**
	 * Takes the folder's lock and reads the folder. Answers the text, where its log stood (`line`,
	 * `last`, `answered`), the records to play after it, `notes` for the writers, `{ kind, why }`, and the `format` it has.
	 * A text that can't be read, or is gone, is answered as `{ damaged }` and nothing else: see `before` and `replace`.
	 * Refuses with kind "elsewhere" when another server has the project open. `close` lets go of it.
	 */
	async open() {
		const { disk } = this;
		// A folder that is not this server's gets no lock either: nothing is written there.
		const owner = await disk.read(this.#path(OWNER));
		if (!owner) {
			// Somebody pulled the disk out: it may come back, and so may the project.
			if ((await disk.isThere?.(dirname(this.folder))) === false) throw new Refusal("trouble", "The disk with the project does not answer.");
			if (!(await disk.read(this.#path(PROJECT)))) throw new Refusal("gone", "There is no project in this folder.");
			throw new Refusal(
				"notOurs",
				"This project belongs to the editor before this one. It is opened as a copy, and the folder it is in is not written to.",
			);
		}
		// Nor does one that a newer version of the editor has.
		if (!this.#lock && (await isNewer(this.folder, this.format))) throw new Refusal("damage", NEWER);
		this.#lock ??= await Lock.take(this.folder, { disk, owner: this.owner });
		try {
			const said = ownerOf(owner);
			if (!said) await this.#owned();
			return await this.#read(said?.format ?? 1);
		} catch (error) {
			await this.close();
			throw error;
		}
	}

	/** Lets go of the folder's lock. Nothing is written after this. */
	async close() {
		const lock = this.#lock;
		this.#lock = null;
		await lock?.free();
	}

	/** Writes owner.json anew, for one that could not be read. */
	async #owned() {
		await this.disk.write(this.#path(OWNER + NEW), encoder.encode(`${JSON.stringify({ v: 1, owner: "steps", from: null })}\n`));
		await this.disk.rename(this.#path(OWNER + NEW), this.#path(OWNER));
	}

	async #read(made) {
		const { disk } = this;
		const text = await disk.read(this.#path(PROJECT));
		if (!text) return { damaged: new Uint8Array(0) };
		const notes = [];
		this.#sum = hashOf(text);
		const logged = await disk.read(this.#path(LOG));
		let log = readRecords(logged);
		const coming = log.start?.text === this.#sum ? null : await disk.read(this.#path(LOG + NEW));
		const next = log.start?.text === this.#sum ? null : readRecords(coming);
		/** The file with what could not be read of the log, when one is made. */
		let aside = "";
		// Before anything gets another name.
		if ([log.start, next?.start, { v: 1, format: made }].some((start) => isAhead(start, this.format))) throw new Refusal("damage", NEWER);
		if (next && next.start?.text !== this.#sum && !isJson(text)) return { damaged: text };
		if (next) {
			if (next.start?.text === this.#sum) {
				// The server stopped between the two renames of a save, or while it made the first log.
				const before = log.start && (await disk.read(this.#path(BEFORE.project)));
				await this.#turnLog(!!before && hashOf(before) === log.start.text);
				log = next;
			} else {
				if (log.start) {
					const steps = log.records.filter((record) => record.k === "step").length;
					aside = `steps.aside-${Date.now()}.log`;
					await disk.rename(this.#path(LOG), this.#path(aside));
					notes.push({
						kind: "changedOutside",
						why: steps
							? `The project's file was changed by another program. The ${steps} step${steps === 1 ? "" : "s"} made here since its last save ${steps === 1 ? "is" : "are"} kept in ${aside}.`
							: "The project's file was changed by another program.",
					});
				}
				else if (logged?.length) {
					aside = await this.#aside(logged);
					notes.push({ kind: "cut", why: `The last changes could not be read. What is left of them is kept as ${aside}.` });
				}
				log = null;
			}
		}
		if (log?.start) {
			this.line = String(log.start.line);
			this.last = log.start.last ?? 0;
			this.answered = log.start.answered ?? [];
			this.#length = log.good;
			if (log.cut) {
				const rest = (log === next ? coming : logged).subarray(log.good);
				// One that was cut off had no answer yet. When others stand behind it the disk damaged what was kept.
				const isMore = Buffer.from(rest).includes('\n{"k":"') || !rest.includes(LINE_BREAK);
				if (isMore && rest.length > 400) aside = await this.#aside(rest);
				notes.push({ kind: "cut", why: aside ? `The last changes could not be read. What is left of them is kept as ${aside}.` : "The last change was cut off while it was written." });
				// It goes from the log at once: so it is told once, and kept once.
				await disk.writeAt(this.#path(LOG), log.good, new Uint8Array(0)).catch((error) => this.#without(aside, error));
			}
		} else {
			this.line = newLine();
			this.last = 0;
			this.answered = [];
			this.#length = null;
			// There is one since the first save.
			const isGone = !logged?.length && (logged || (await disk.read(this.#path(BEFORE.log))));
			if (isGone) notes.push({ kind: "cut", why: "The last changes are gone. The project is as it was saved last." });
			// A new one begins at once: what was wrong is told once, and what could not be read is kept once.
			const isKept = aside.startsWith("steps.damaged-");
			if (logged || isGone) await this.#begin(made).catch((error) => this.#without(isKept ? aside : "", error));
		}
		this.#unfinished = null;
		// What a server that stopped had not given its name yet. Everything that counts was read above.
		const drafts = (await disk.list(this.folder)).filter((name) => DRAFTS.has(name));
		for (const name of drafts) await disk.remove(this.#path(name)).catch(() => {});
		return {
			text,
			line: this.line,
			last: this.last,
			answered: this.answered,
			records: log?.records ?? [],
			notes,
			format: log?.start ? (log.start.format ?? 1) : made,
		};
	}

	/** Makes a log with nothing in it, for a text that a version with this `format` wrote. */
	async #begin(format) {
		const start = writeRecords([{ ...this.#start(), format }]);
		await this.disk.write(this.#path(LOG + NEW), start);
		await this.#turnLog(false);
		this.#length = start.length;
	}

	/** Keeps what can't be read of the log beside it, and answers its name. */
	async #aside(bytes) {
		const name = `steps.damaged-${Date.now()}.log`;
		await this.disk.write(this.#path(name), bytes).catch((error) => this.#without(name, error));
		return name;
	}

	/**
	 * Something did not work, as on a full disk, and will be tried again every few seconds: what this try wrote goes, or all
	 * the tries would take the last room. Without a file `name` that was kept nothing has to be tried again.
	 */
	async #without(name, error) {
		for (const one of [name, LOG + NEW, PROJECT + NEW]) if (one) await this.disk.remove(this.#path(one)).catch(() => {});
		if (name) throw error;
	}

	/**
	 * What the project's text was made of, for when that can't be read: `{ text, last, answered, parts, at }`. The `records`
	 * of `parts` are played one part after the other, and a part only when the log stood at its `last` by then. `isNow`:
	 * it is the log of now; `isCut`: not all of it can be read. `at` is when it was written, in milliseconds: a
	 * version of the editor that knows of no pair may have saved after that. Without a log that goes with the text it has no
	 * `parts`: then it is an older state, and better than none. Null when there is no such text.
	 */
	async before() {
		const { disk } = this;
		const text = await disk.read(this.#path(BEFORE.project));
		if (!text || !isJson(text)) return null;
		const sum = hashOf(text);
		const names = [BEFORE.log, LOG, LOG + NEW];
		const logs = [];
		for (const name of names) logs.push(readRecords(await disk.read(this.#path(name))));
		const now = logs[1].start ? logs[1] : logs[2];
		const first = logs.find(({ start }) => start?.text === sum);
		if (!first) return { text, last: 0, answered: [], at: await disk.changed(this.#path(BEFORE.project)), parts: [] };
		if (isAhead(first.start, this.format)) return null;
		const { line, last = 0, answered = [] } = first.start;
		const at = await disk.changed(this.#path(names[logs.indexOf(first)]));
		const parts = [first, ...logs.filter((log) => log !== first && log.start && String(log.start.line) === String(line))];
		return { text, last, answered, at, parts: parts.map((log) => ({ last: log.start.last ?? 0, records: log.records, isNow: log === now, isCut: log.cut > 0, at: log.records.at(-1)?.at ?? log.start.at })) };
	}

	/**
	 * The newest steps that the text has and the log before this one still holds, as `{ number, step }`, up to the step
	 * `last`. They are for a window that was away while the text was stored. The log of the disk has a step as it was
	 * proposed: one that somebody else's came before, unheard, went out with another way back. So they begin after the last of those.
	 */
	async earlier() {
		const { start, records, cut } = readRecords(await this.disk.read(this.#path(BEFORE.log)));
		if (!start || cut || String(start.line) !== this.line || isAhead(start, this.format)) return [];
		const before = start.last ?? 0;
		const steps = records.filter(({ k }) => k === "step").map(({ body }, i) => ({ number: before + 1 + i, step: body, ...JSON.parse(decoder.decode(body)) }));
		// Some were refused, or the text has others.
		if (before + steps.length !== this.last) return [];
		const isAsSent = ({ number, writer, base }) => base >= before && steps.slice(base - before, number - before - 1).every((one) => one.writer === writer);
		return steps.slice(steps.findLastIndex((one) => !isAsSent(one)) + 1).map(({ number, step }) => ({ number, step }));
	}

	#start({ last = this.last, answered = this.answered, text = this.#sum } = {}) {
		return { k: "start", v: LOG_FORMAT, format: this.format, line: this.line, last, answered, text, at: Date.now() };
	}

	/** The new log takes the place of the old one. With `keeps` that one stays beside it: with the text before this one it gives this one again. */
	async #turnLog(keeps) {
		const { disk } = this;
		if (keeps) await disk.keepAs(this.#path(LOG), this.#path(BEFORE.log)).catch(() => {});
		await disk.rename(this.#path(LOG + NEW), this.#path(LOG));
		await disk.syncFolder(this.folder);
	}

	async #finish() {
		if (this.#unfinished === null) return;
		await this.#turnLog(this.#length !== null && this.#isKept);
		this.#length = this.#unfinished;
		this.#unfinished = null;
	}

	/**
	 * Puts `text` in the place of a file that can't be read, and keeps that one beside it, and the log too unless the text
	 * has all of its steps (`isAll`). Answers `{ aside, log }`, their names, "" for one that had nothing in it. `open` then
	 * reads the new text, on a new line of steps. A bad disk does it again: the text lies there twice from here on, and is
	 * what `before` begins with. `isOurs`: this version wrote it.
	 */
	async replace(damaged, text, { isAll = false, isOurs = false } = {}) {
		const { disk } = this;
		const aside = damaged.length ? `project.damaged-${Date.now()}.json` : "";
		try {
			if (aside) await disk.write(this.#path(aside), damaged);
			await disk.write(this.#path(PROJECT + NEW), text);
			await disk.rename(this.#path(PROJECT + NEW), this.#path(PROJECT));
		} catch (error) {
			await this.#without(aside, error);
			throw error;
		}
		const log = !isAll && (await disk.read(this.#path(LOG)))?.length ? `steps.aside-${Date.now()}.log` : "";
		if (log) await disk.rename(this.#path(LOG), this.#path(log));
		if (isOurs) {
			const start = { k: "start", v: LOG_FORMAT, format: this.format, line: newLine(), last: 0, answered: [], text: hashOf(text), at: Date.now() };
			await disk.write(this.#path(LOG + NEW), writeRecords([start]));
			await disk.rename(this.#path(LOG + NEW), this.#path(LOG));
		} else if (!log) await disk.remove(this.#path(LOG));
		await disk.write(this.#path(BEFORE.project + NEW), text);
		await disk.rename(this.#path(BEFORE.project + NEW), this.#path(BEFORE.project));
		await disk.remove(this.#path(BEFORE.log));
		await disk.syncFolder(this.folder);
		return { aside, log };
	}

	/** Adds records at the end of the log. When this answers, they are on the disk. */
	async append(records) {
		const { disk } = this;
		await this.#finish();
		// When it was made goes along: a file that is copied has another time.
		const at = Date.now();
		const bytes = writeRecords(records.map(({ k, ...rest }) => ({ k, at, ...rest })));
		if (this.#length === null) {
			const all = concat([writeRecords([this.#start()]), bytes]);
			try {
				await disk.write(this.#path(LOG + NEW), all);
			} catch (error) {
				await disk.remove(this.#path(LOG + NEW)).catch(() => {});
				throw error;
			}
			this.#unfinished = all.length;
			await this.#finish();
			return;
		}
		// After a write that failed, this cuts off what it left behind.
		await disk.writeAt(this.#path(LOG), this.#length, bytes);
		this.#length += bytes.length;
	}

	/**
	 * Stores the text of the project as of the log's step `last`. Give it only when every record up
	 * to that step is appended. After a crash there is the old text or this one, never a part.
	 */
	async save(text, { last, answered }) {
		const { disk } = this;
		await this.#finish();
		const sum = hashOf(text);
		const start = writeRecords([this.#start({ last, answered, text: sum })]);
		try {
			await disk.write(this.#path(PROJECT + NEW), text);
			await disk.write(this.#path(LOG + NEW), start);
		} catch (error) {
			// The old text and the old log are untouched. Make room again.
			await disk.remove(this.#path(PROJECT + NEW)).catch(() => {});
			await disk.remove(this.#path(LOG + NEW)).catch(() => {});
			throw error;
		}
		// Only a help for a bad day: a disk that has no room for it does not hold up the save.
		this.#isKept = await disk.keepAs(this.#path(PROJECT), this.#path(BEFORE.project)).then(
			() => true,
			() => false,
		);
		await disk.rename(this.#path(PROJECT + NEW), this.#path(PROJECT));
		// From here the new text counts, and steps.log.new is its log.
		this.#sum = sum;
		this.last = last;
		this.answered = answered;
		this.#unfinished = start.length;
		await this.#finish();
	}
}

/**
 * Makes a folder that this server keeps, with `text` as its project. `from` says where the text
 * came from: for a copy of a project of the editor before this one, its name there and the hash of
 * its file then (`sum`, where the text is another one now), so that a later look can tell whether the original changed since. A text from elsewhere has no
 * `format`: nobody knows which version wrote it.
 */
export async function makeProject(folder, text, { disk = realDisk, from = null, format = FORMAT } = {}) {
	const at = folder.replace(/[\\/]+$/, "");
	if (await disk.read(`${at}/${OWNER}`)) throw new Refusal("taken", "There is a project in this folder already.");
	await disk.makeFolder(at);
	await disk.remove(`${at}/${LOG}`);
	for (const name of [LOG + NEW, BEFORE.project, BEFORE.log]) await disk.remove(`${at}/${name}`);
	await disk.write(`${at}/${PROJECT}${NEW}`, text);
	await disk.rename(`${at}/${PROJECT}${NEW}`, `${at}/${PROJECT}`);
	const owner = { v: 1, ...(!from && { format }), owner: "steps", from: from && { sum: hashOf(text), ...from } };
	// The folder is this server's only when this file is whole: it comes last, and by a rename.
	await disk.write(`${at}/${OWNER}${NEW}`, encoder.encode(`${JSON.stringify(owner)}\n`));
	await disk.rename(`${at}/${OWNER}${NEW}`, `${at}/${OWNER}`);
	await disk.syncFolder(at);
}

/**
 * Whether a project came in a file, by what its owner.json says it is `from`: somebody else may have written it. So may a
 * copy of one (`sent`). One of the editor before this one that came so says no folder (`before` in bundle.js).
 */
export const isSent = (from) => from?.what === "file" || from?.sent === true || (from?.what === "copy" && !!from.kept && !from.folder);

/** Whether `folder` holds a project that this server keeps. */
export async function isProject(folder, { disk = realDisk } = {}) {
	return Boolean(await disk.read(`${folder.replace(/[\\/]+$/, "")}/${OWNER}`));
}

/**
 * Copies a project of the editor before this one into a folder of this server. The original is read
 * once and never written: the two editors don't write one file.
 */
export async function adoptProject(sourceFile, folder, { disk = realDisk, name = "" } = {}) {
	const text = await disk.read(sourceFile);
	if (!text) throw new Refusal("gone", "There is no project file to copy.");
	await makeProject(folder, text, { disk, from: { what: "copy", of: name } });
	return { sum: hashOf(text), bytes: text.length };
}

/** Whether the original of a copy changed since it was copied. Null when the folder is no copy. */
export async function originalChanged(folder, sourceFile, { disk = realDisk } = {}) {
	const owner = await disk.read(`${folder.replace(/[\\/]+$/, "")}/${OWNER}`);
	if (!owner) return null;
	const { from } = JSON.parse(decoder.decode(owner));
	if (!from?.sum) return null;
	const now = await disk.read(sourceFile);
	return !now || hashOf(now) !== from.sum;
}
