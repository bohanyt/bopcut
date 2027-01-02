// What is kept outside a project's text, as small JSON files under the folder of the projects:
//
//   <project>/kept/<package>.json    what a feature package keeps beside the project (the bin of `media`)
//   <project>/kept/staged.json       which steps an edit is that waits for the person, by its note (agents.js)
//   <project>/words/<file id>.json   the words of a recording
//   <project>/loud/<file id>.json    how loud a recording is as it goes on (hear.js)
//   <project>/measured/<file id>.json  the way of a point, the shake, scene changes: what was measured before (measure.js)
//   <project>/exports/                 what an agent had written for another program: a timeline, captions
//   <project>/chat/<file id>.json    how much was written beside it, for one of a stream (chat.js)
//   <project>/versions/              the earlier versions (versions.js)
//   <project>/removed.json           the files the person took out of the bin, as they stood in it, the oldest first. Their
//                                    copies lie in <project>/media until the space is cleared (bundle.js)
//   <project>/removed/<file id>.json   what was known of such a file: its words, how loud it is
//   .library/<package>.json          what a package keeps for the person, for every project
//   .library/fonts/<family>/         fonts that were fetched, each family with its licence (fonts.js)
//   .library/templates/<id>.json     the person's own templates, a file each. One that somebody copies there counts too
//
// A file is written whole beside its place, waited for until it is on the disk, and renamed into it, so a reader never
// sees half of one. What nobody could make again (the bin above all) has a copy beside it, `<name>.copy`: when a bad
// disk or a power cut spoilt the file all the same, or it is gone, the copy takes its place, and the spoilt one stays as
// `<name>.damaged-<time>`. They are read and written in one go, without waiting: they are small, and a call that is
// given one is made in the same breath (agents.js).

import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isDevice, line, safeName } from "./names.js";
import { Refusal } from "./refusal.js";

const PACKAGE = /^[a-z][a-z0-9]*$/;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** An id of a file: letters and digits of any writing, dashes and lines below. */
const FILE = /^[\p{L}\p{N}_-]{1,60}$/u;

/** Whether something may be kept under this id of a file. One that comes from a project of somebody else can be anything, also a way into another folder. */
export const isFileId = (id) => typeof id === "string" && FILE.test(id) && !isDevice(id);

const isTemplate = (id) => /^[a-z0-9-]{1,60}$/.test(String(id)) && !isDevice(id);
/** It travels with the call that places it, into the journal: so large it may be, in bytes. */
export const LARGEST_TEMPLATE = 256 << 10;
/** So many are listed. */
const MOST_TEMPLATES = 300;

const COPY = ".copy";
const BACK = ".back";
/** Two times of a disk within this are one moment: a stick counts in steps of two seconds. Milliseconds. */
const NEAR = 2000;
let writes = 0;

/** What is known of a list that came back from its copy (`Outside.cameBack`), or null. */
function backOf(file) {
	try {
		return JSON.parse(readFileSync(`${file}${BACK}`, "utf8"));
	} catch {
		return null;
	}
}

/** Whether a file came to the disk while a list was written down that is lost now: after its copy, and before that took its place. */
export function cameIn({ since, until }, path) {
	const about = statSync(path, { throwIfNoEntry: false });
	if (!about?.isFile()) return false;
	// A file that was copied or got a second name can have the time of the one it came from: any of its times counts.
	const { mtimeMs, ctimeMs, birthtimeMs } = about;
	return Math.max(mtimeMs, ctimeMs, birthtimeMs) >= since - NEAR && Math.min(mtimeMs, birthtimeMs || Infinity) <= until + NEAR;
}

/**
 * The value in a small JSON file, or null. `back(since)` is called when it can't be read and its copy counts, written at
 * `since`, in milliseconds: what came into the file after that is not in it. Without a copy that is 0.
 */
export function read(file, back = () => {}) {
	const bytes = existsSync(file) ? readFileSync(file) : null;
	if (bytes)
		try {
			const value = JSON.parse(bytes.toString("utf8"));
			if (!looked.has(file)) renewCopy(file, bytes);
			return value;
		} catch {
			// Its copy, below.
		}
	const has = existsSync(`${file}${COPY}`);
	const value = has ? fromCopy(file, bytes, back) : null;
	if (value === null && (bytes || has)) back(0);
	return value;
}

/** The files whose copies were looked at since this process began. */
const looked = new Set();

/** A server that was ended between a file and its copy, or in the middle of that one, left a copy that is older or half of one. */
function renewCopy(file, bytes) {
	looked.add(file);
	try {
		if (existsSync(`${file}${COPY}`) && !readFileSync(`${file}${COPY}`).equals(bytes)) writeFileSync(`${file}${COPY}`, bytes);
	} catch {
		// The file itself is there. It is written again with the next change.
	}
}

/** What the copy of a file says that is spoilt (`bytes`) or gone. It takes its place. Null when it can't be read either. */
function fromCopy(file, bytes, back) {
	let text;
	let value;
	try {
		text = readFileSync(`${file}${COPY}`, "utf8");
		value = JSON.parse(text);
	} catch {
		return null;
	}
	back(statSync(`${file}${COPY}`).mtimeMs);
	// The spoilt one gets a second name first, and its own goes over to the good one in one go: at no moment is there none.
	const aside = `${file}.damaged-${Date.now()}`;
	try {
		if (bytes)
			try {
				linkSync(file, aside);
			} catch {
				writeFileSync(aside, bytes);
			}
		put(file, text, { flush: true });
		console.warn(`${file} could not be read. Its copy took its place.`);
	} catch {
		// Nothing can be written now. What was read counts all the same, and the next look tries again.
		if (bytes) rmSync(aside, { force: true });
	}
	return value;
}

function write(file, value, has = {}) {
	if (value === null || value === undefined) {
		// The copy first: one that is left alone would come back.
		for (const one of [`${file}${COPY}`, file]) rmSync(one, { force: true });
		return;
	}
	put(file, JSON.stringify(value), has);
}

/**
 * Writes a file whole beside its place and renames it into it. With `copy` the same is written once more, for `read`.
 * `flush` waits for the disk, and everybody waits along: for what is small and nobody could make again. Another one is
 * given to the disk right after, and nobody waits.
 */
export function put(file, text, { copy = false, flush = copy } = {}) {
	mkdirSync(dirname(file), { recursive: true });
	writes += 1;
	const beside = `${file}.${process.pid}-${writes}.new`;
	try {
		writeFileSync(beside, text, { flush });
		for (let i = 0; ; i++) {
			try {
				renameSync(beside, file);
				break;
			} catch (error) {
				// Windows lets nobody take a name that a virus scanner reads at that moment (disk.js).
				if (process.platform !== "win32" || i === 10 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
			}
		}
	} catch (error) {
		// On a full disk what came of it would only take room.
		rmSync(beside, { force: true });
		throw error;
	}
	if (!flush) void (process.platform === "win32" ? inOneGo(file) : toDisk(file));
	if (!copy) return;
	try {
		writeFileSync(`${file}${COPY}`, text);
	} catch {
		// The file itself is there, and the next look at it writes the copy.
		looked.delete(file);
	}
}

/** Those that are given to the disk in a moment. */
const soon = new Set();
/**
 * As `toDisk`, for Windows: it gives nobody the name of a file that is open, and the next `put` of it, which waits there,
 * would keep this from closing it. So it is open only as long as nothing else can happen.
 */
function inOneGo(file) {
	if (soon.has(file)) return;
	soon.add(file);
	setImmediate(() => {
		soon.delete(file);
		let one;
		try {
			one = openSync(file, "r+");
			fsyncSync(one);
		} catch {
			// It is gone again, or another one.
		} finally {
			if (one !== undefined) closeSync(one);
		}
	});
}

async function toDisk(file) {
	let one = null;
	try {
		one = await open(file, "r+");
		await one.sync();
	} catch {
		// It is gone again, or another one.
	} finally {
		await one?.close().catch(() => {});
	}
}

/** The one name of a file or folder that files.js answers too. */
function realOf(path) {
	try {
		return realpathSync.native(path).replaceAll("\\", "/");
	} catch {
		return resolve(path).replaceAll("\\", "/");
	}
}

/**
 * The bin of a project with its own files where they are now: `folder` is the project's. Whoever moves all projects to
 * another disk or computer, or makes a copy of them, takes the files along, and the bin still names the old place. A
 * file that is meant already keeps its name: one folder has several (a link to it, a small letter for the disk), and
 * whoever has just written the file knows it by that one.
 */
export function atHome(bin, folder) {
	if (!Array.isArray(bin?.files)) return bin;
	const own = `${realOf(folder)}/media/`;
	let moved = false;
	const files = bin.files.map((file) => {
		if (!file?.copied || typeof file.path !== "string") return file;
		const path = file.path.replaceAll("\\", "/");
		const here = own + path.slice(path.lastIndexOf("/") + 1);
		if (path.startsWith(own) || here === own || !existsSync(here) || realOf(path) === here) return file;
		moved = true;
		return { ...file, path: here };
	});
	return moved ? { ...bin, files } : bin;
}

/** What a list says of a template, or null when the file is none. */
export function aboutOf(id, file) {
	if (!file || typeof file !== "object" || Array.isArray(file)) return null;
	const { name, group, seconds, fields } = file.about ?? {};
	const word = (value) => line(value, 100) || undefined;
	const plays = Object.keys(file.files ?? {}).length;
	const known = (Array.isArray(fields) ? fields : []).filter((one) => word(one?.id)).slice(0, 40);
	return { id, name: word(name) ?? id, ...(word(group) && { group: word(group) }), ...(seconds > 0 && Number.isFinite(seconds) && { seconds }), ...(plays && { plays }), fields: known.map((one) => ({ id: word(one.id), name: word(one.name) ?? word(one.id) })) };
}

export class Outside {
	/** Who is told when something was kept: `heard(project, pack)`. */
	hears = [];

	constructor({ root }) {
		this.root = root.replace(/[\\/]+$/, "");
	}

	#in(project, folder, name, rule) {
		if (!PROJECT.test(String(project)) || !rule.test(String(name))) throw new Refusal("call", `"${name}" is no name to keep something under.`);
		return `${this.root}/${project}/${folder}/${name}.json`;
	}

	#library(pack) {
		if (!PACKAGE.test(String(pack))) throw new Refusal("call", `"${pack}" is no name of a package.`);
		return `${this.root}/.library/${pack}.json`;
	}

	kept(project, pack) {
		const file = this.#in(project, "kept", pack, PACKAGE);
		const value = read(file, pack === "media" ? (since) => this.#back(file, since) : undefined);
		return pack === "media" ? atHome(value, `${this.root}/${project}`) : value;
	}

	/** Writes down that the list of the files came back from its copy, before it does: who stops here finds it spoilt again. */
	#back(file, since) {
		const was = backOf(file);
		try {
			writeFileSync(`${file}${BACK}`, JSON.stringify({ since: Math.min(since, was?.since ?? Infinity), until: Date.now() }));
		} catch {
			// Nothing can be written: then the copy does not take its place either.
		}
	}

	/**
	 * Whether the list of the files of a project came back from its copy: `{ since, until, done }`, else null. Files that came
	 * into the folder in that time may be named nowhere (`cameIn`): agents.js takes them up again, then it is `done`.
	 */
	cameBack(project) {
		const file = this.#in(project, "kept", "media", PACKAGE);
		if (!existsSync(file) && !existsSync(`${file}${COPY}`)) return null;
		this.kept(project, "media");
		return backOf(file);
	}

	/** They were looked at. What could not be taken up still is no loose file. */
	lookedAfter(project) {
		const file = this.#in(project, "kept", "media", PACKAGE);
		const was = backOf(file);
		if (was) put(`${file}${BACK}`, JSON.stringify({ ...was, done: true }));
	}

	setKept(project, pack, value) {
		write(this.#in(project, "kept", pack, PACKAGE), value, { copy: true });
		for (const heard of this.hears) heard(project, pack);
	}

	/** Whether there is such a file, also one that can't be read. */
	hasKept(project, pack) {
		return existsSync(this.#in(project, "kept", pack, PACKAGE));
	}

	library(pack) {
		return read(this.#library(pack));
	}

	setLibrary(pack, value) {
		write(this.#library(pack), value, { copy: true });
	}

	/** What the list says of each template file, as long as the file is the same: `{ stamp, about }` by id. */
	#templates = new Map();

	/** The person's own templates, by their names: `[{ id, name, group, seconds, plays, fields: [{ id, name }] }]`, as `"about"` in each file says. `plays`: so many files come with it. */
	templates() {
		const folder = `${this.root}/.library/templates`;
		const out = [];
		for (const file of existsSync(folder) ? readdirSync(folder).sort() : []) {
			const id = file.replace(/\.json$/, "");
			if (id === file || !isTemplate(id)) continue;
			const { size, mtimeMs } = statSync(`${folder}/${file}`, { throwIfNoEntry: false }) ?? {};
			if (!(size <= LARGEST_TEMPLATE)) continue;
			const stamp = `${size} ${mtimeMs}`;
			if (this.#templates.get(id)?.stamp !== stamp) this.#templates.set(id, { stamp, about: aboutOf(id, read(`${folder}/${file}`)) });
			const { about } = this.#templates.get(id);
			if (about) out.push(about);
			if (out.length === MOST_TEMPLATES) break;
		}
		return out.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
	}

	/** One of them whole, or null. */
	template(id) {
		const path = `${this.root}/.library/templates/${id}.json`;
		if (!isTemplate(id) || !(statSync(path, { throwIfNoEntry: false })?.size <= LARGEST_TEMPLATE)) return null;
		return read(path);
	}

	/** Whether a template can have this id. */
	canKeep(id) {
		return isTemplate(id);
	}

	/** Keeps a template, or with null takes it away. */
	setTemplate(id, file) {
		if (typeof id !== "string" || !isTemplate(id)) throw new Refusal("call", `A template can't be kept as "${String(id).slice(0, 60)}". Send another name.`);
		if (file && Buffer.byteLength(JSON.stringify(file)) > LARGEST_TEMPLATE) throw new Refusal("call", `This template is larger than ${LARGEST_TEMPLATE >> 10} kB. Save fewer clips.`);
		write(`${this.root}/.library/templates/${id}.json`, file, { copy: true });
	}

	/** The words of a file, or null. */
	words(project, file) {
		const list = read(this.#in(project, "words", file, FILE));
		return Array.isArray(list) && list.length ? list : null;
	}

	setWords(project, file, list) {
		write(this.#in(project, "words", file, FILE), Array.isArray(list) && list.length ? list : null, { copy: true, flush: false });
	}

	/** How loud a file is, once it was measured, or null. */
	loud(project, file) {
		return read(this.#in(project, "loud", file, FILE));
	}

	setLoud(project, file, value) {
		write(this.#in(project, "loud", file, FILE), value);
	}

	/** What was taken out of the bin and can come back, the oldest first: `[{ at, file }]`, `file` as the bin had it in the place `at`. */
	removed(project) {
		const list = read(this.#removed(project));
		if (!Array.isArray(list)) return [];
		const there = list.filter((one) => one?.file && typeof one.file.id === "string");
		const { files } = atHome({ files: there.map(({ file }) => file) }, `${this.root}/${project}`);
		return there.map(({ at }, i) => ({ at: Number(at) || 0, file: files[i] }));
	}

	#removed(project) {
		return `${this.copies(project).replace(/media$/, "")}removed.json`;
	}

	#setRemoved(project, list) {
		write(this.#removed(project), list.length ? list : null, { copy: true });
	}

	/** Keeps what brings a file back. Its words and its loudness go there from their own places: another file can get its id. */
	keepRemoved(project, { at, file }) {
		this.#setRemoved(project, [...this.removed(project).filter((one) => one.file.id !== file.id), { at, file }]);
		if (!isFileId(file.id)) return;
		const [words, loud] = [this.words(project, file.id), this.loud(project, file.id)];
		write(this.#in(project, "removed", file.id, FILE), words || loud ? { words, loud } : null);
		this.setWords(project, file.id, null);
		this.setLoud(project, file.id, null);
	}

	/** These files are in the bin again: what was known of them goes back to its place. */
	putBack(project, ids) {
		for (const id of ids.filter(isFileId)) {
			const was = this.#in(project, "removed", id, FILE);
			const { words, loud } = read(was) ?? {};
			if (words) this.setWords(project, id, words);
			if (loud) this.setLoud(project, id, loud);
			write(was, null);
		}
		this.#setRemoved(project, this.removed(project).filter(({ file }) => !ids.includes(file.id)));
	}

	/** Forgets the removed files whose copies are gone: nothing brings them back. */
	forgetCleared(project) {
		const all = this.removed(project);
		const left = all.filter(({ file }) => !file.copied || existsSync(file.path));
		if (left.length === all.length) return;
		for (const { file } of all) if (!left.some((one) => one.file === file) && isFileId(file.id)) write(this.#in(project, "removed", file.id, FILE), null);
		this.#setRemoved(project, left);
	}

	/** The chat of the stream a file was fetched from, counted (chat.js); `{}` when it has none, null when nobody asked yet. */
	chat(project, file) {
		return read(this.#in(project, "chat", file, FILE));
	}

	setChat(project, file, value) {
		write(this.#in(project, "chat", file, FILE), value);
	}

	/** What was measured in the pictures of a file (measure.js), the newest first, or null. */
	measured(project, file) {
		return read(this.#in(project, "measured", file, FILE));
	}

	setMeasured(project, file, list) {
		write(this.#in(project, "measured", file, FILE), list);
	}

	/**
	 * Writes a text for another program into the project's folder `exports`, and answers where it is. One of that name
	 * that says something else stays, and the new one gets a number.
	 */
	exported(project, name, text) {
		const folder = `${this.copies(project).replace(/media$/, "")}exports`;
		const plain = safeName(String(name).slice(-120));
		const at = plain.lastIndexOf(".") > 0 ? plain.lastIndexOf(".") : plain.length;
		mkdirSync(folder, { recursive: true });
		for (let count = 1; ; count++) {
			const path = `${folder}/${plain.slice(0, at)}${count > 1 ? ` ${count}` : ""}${plain.slice(at)}`;
			try {
				writeFileSync(path, text, { flag: "wx" });
				return path;
			} catch (error) {
				if (error.code !== "EEXIST") throw error;
				if (Buffer.from(text).equals(readFileSync(path))) return path;
			}
		}
	}

	/** The folder of the copies a project holds. */
	copies(project) {
		if (!PROJECT.test(String(project))) throw new Refusal("call", `"${project}" is no project.`);
		return `${this.root}/${project}/media`;
	}
}
