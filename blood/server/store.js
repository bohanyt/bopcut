// One project's folder on disk, as the server keeps it:
//
//   project.json   the project's file: its whole text, put in place in one go by a rename
//   steps.log      what the log took since that text was written, added at the end
//   owner.json     says that this folder is written by this server, and where the project came from
//   lock-<n>       says which server has the project open now (lock.js)
//
// steps.log is records, one after the other. A record is one line of JSON, and when the line has
// "len", that many bytes and a line break after it:
//
//   {"k":"start","v":1,"format":1,"line":"…","last":12,"answered":[["tab-1",9]],"text":"<sha-256 of project.json>"}
//   {"k":"step","len":345,"sum":"<16 hex digits of the sha-256 of the bytes>"}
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
//   - A text that no log names was changed by another program. The text is taken as it is, the
//     log's steps are kept in a file beside it, and the writers are told.
//
// "format" says which version of the editor wrote the text and the log (format.js); before the first step owner.json
// has it. A version that is older than that touches nothing here. So the beginning of that record, up to "format",
// stays as it is in every version to come.

import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { disk as realDisk } from "./disk.js";
import { FORMAT } from "./format.js";
import { Lock } from "./lock.js";
import { Refusal } from "./refusal.js";

export const LOG_FORMAT = 1;
const PROJECT = "project.json";
const LOG = "steps.log";
const OWNER = "owner.json";
const NEW = ".new";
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
	 * Refuses with kind "elsewhere" when another server has the project open. `close` lets go of it.
	 */
	async open() {
		const { disk } = this;
		// A folder that is not this server's gets no lock either: nothing is written there.
		const owner = await disk.read(this.#path(OWNER));
		if (!owner) {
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
			return await this.#read(JSON.parse(decoder.decode(owner)).format ?? 1);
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

	async #read(made) {
		const { disk } = this;
		const text = await disk.read(this.#path(PROJECT));
		if (!text) throw new Refusal("gone", "There is no project in this folder.");
		const notes = [];
		this.#sum = hashOf(text);
		let log = readRecords(await disk.read(this.#path(LOG)));
		const next = log.start?.text === this.#sum ? null : readRecords(await disk.read(this.#path(LOG + NEW)));
		// Before anything gets another name.
		if ([log.start, next?.start, { v: 1, format: made }].some((start) => isAhead(start, this.format))) throw new Refusal("damage", NEWER);
		if (next) {
			if (next.start?.text === this.#sum) {
				// The server stopped between the two renames of a save, or while it made the first log.
				await disk.rename(this.#path(LOG + NEW), this.#path(LOG));
				await disk.syncFolder(this.folder);
				log = next;
			} else {
				if (log.start) {
					const steps = log.records.filter((record) => record.k === "step").length;
					const aside = `steps.aside-${Date.now()}.log`;
					await disk.rename(this.#path(LOG), this.#path(aside));
					notes.push({
						kind: "changedOutside",
						why: steps
							? `The project's file was changed by another program. The ${steps} step${steps === 1 ? "" : "s"} made here since its last save ${steps === 1 ? "is" : "are"} kept in ${aside}.`
							: "The project's file was changed by another program.",
					});
				}
				log = null;
			}
		}
		if (log?.start) {
			this.line = String(log.start.line);
			this.last = log.start.last ?? 0;
			this.answered = log.start.answered ?? [];
			this.#length = log.good;
			if (log.cut)
				notes.push({ kind: "cut", why: `${log.cut} bytes at the end of the step log were not whole and were left out.` });
		} else {
			this.line = newLine();
			this.last = 0;
			this.answered = [];
			this.#length = null;
		}
		this.#unfinished = null;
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

	#start({ last = this.last, answered = this.answered, text = this.#sum } = {}) {
		return { k: "start", v: LOG_FORMAT, format: this.format, line: this.line, last, answered, text };
	}

	async #finish() {
		if (this.#unfinished === null) return;
		await this.disk.rename(this.#path(LOG + NEW), this.#path(LOG));
		await this.disk.syncFolder(this.folder);
		this.#length = this.#unfinished;
		this.#unfinished = null;
	}

	/**
	 * Puts `text` in the place of a file that can't be read, and keeps that one beside it. Answers its
	 * name. `open` then reads the new text, on a new line of steps.
	 */
	async replace(damaged, text) {
		const { disk } = this;
		const aside = `project.damaged-${Date.now()}.json`;
		await disk.write(this.#path(aside), damaged);
		await disk.write(this.#path(PROJECT + NEW), text);
		await disk.rename(this.#path(PROJECT + NEW), this.#path(PROJECT));
		await disk.syncFolder(this.folder);
		return aside;
	}

	/** Adds records at the end of the log. When this answers, they are on the disk. */
	async append(records) {
		const { disk } = this;
		await this.#finish();
		const bytes = writeRecords(records);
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
 * its file then (`original`, when `text` is not it), so that a later look can tell whether the original changed since. A text from elsewhere has no
 * `format`: nobody knows which version wrote it.
 */
export async function makeProject(folder, text, { disk = realDisk, from = null, original = text, format = FORMAT } = {}) {
	const at = folder.replace(/[\\/]+$/, "");
	if (await disk.read(`${at}/${OWNER}`)) throw new Refusal("taken", "There is a project in this folder already.");
	await disk.makeFolder(at);
	await disk.remove(`${at}/${LOG}`);
	await disk.remove(`${at}/${LOG}${NEW}`);
	await disk.write(`${at}/${PROJECT}${NEW}`, text);
	await disk.rename(`${at}/${PROJECT}${NEW}`, `${at}/${PROJECT}`);
	const owner = { v: 1, ...(!from && { format }), owner: "steps", from: from && { ...from, sum: hashOf(original) } };
	// The folder is this server's only when this file is whole: it comes last, and by a rename.
	await disk.write(`${at}/${OWNER}${NEW}`, encoder.encode(`${JSON.stringify(owner)}\n`));
	await disk.rename(`${at}/${OWNER}${NEW}`, `${at}/${OWNER}`);
	await disk.syncFolder(at);
}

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
