// What is kept outside a project's text, as small JSON files under the folder of the projects:
//
//   <project>/kept/<package>.json    what a feature package keeps beside the project (the bin of `media`)
//   <project>/kept/staged.json       which steps an edit is that waits for the person, by its note (agents.js)
//   <project>/words/<file id>.json   the words of a recording
//   <project>/loud/<file id>.json    how loud a recording is as it goes on (hear.js)
//   <project>/measured/<file id>.json  the way of a point, the shake, scene changes: what was measured before (measure.js)
//   <project>/removed.json, removed/  files that were thrown away, as an earlier version kept them: they are taken over (`#withBefore`)
//   <project>/exports/                 what an agent had written for another program: a timeline, captions
//   <project>/chat/<file id>.json    how much was written beside it, for one of a stream (chat.js)
//   <project>/versions/              the earlier versions (versions.js)
//   .library/<package>.json          what a package keeps for the person, for every project
//   .library/fonts/<family>/         fonts that were fetched, each family with its licence (fonts.js)
//   .library/templates/<id>.json     the person's own templates, a file each. One that somebody copies there counts too
//   .library/templates/removed/<time>-<id>.json   those that were thrown away (removed.js)
//
// What goes out of a list in them stays in the same file under "removed" (../web/removed-lists.js), so nobody who writes
// one can lose what a person had.
//
// A file is written whole beside its place, waited for until it is on the disk, and renamed into it, so a reader never
// sees half of one. What nobody could make again (the bin above all) has a copy beside it, `<name>.copy`: when a bad
// disk or a power cut spoilt the file all the same, or it is gone, the copy takes its place, and the spoilt one stays as
// `<name>.damaged-<time>`. They are read and written in one go, without waiting: they are small, and a call that is
// given one is made in the same breath (agents.js).

import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { isDevice, line, safeName } from "./names.js";
import { carried, removedIn } from "../web/removed-lists.js";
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
export function put(file, text, how = {}) {
	try {
		putOnce(file, text, how);
	} catch (error) {
		// Throwing something away has to work on a full disk too: the room of the copy is enough for the file, which is
		// whole all the time, and the copy is made again after it.
		if (!isFull(error) || !how.copy || !existsSync(`${file}${COPY}`) || !isWhole(file)) throw error;
		rmSync(`${file}${COPY}`, { force: true });
		putOnce(file, text, how);
	}
}

/** Whether a file can be read by itself. Else its copy is all there is. */
function isWhole(file) {
	try {
		JSON.parse(readFileSync(file, "utf8"));
		return true;
	} catch {
		return false;
	}
}

const isFull = (error) => error?.code === "ENOSPC" || error?.code === "EDQUOT";

function putOnce(file, text, { copy = false, flush = copy }) {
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
	const now = (file) => {
		if (!file?.copied || typeof file.path !== "string") return file;
		const path = file.path.replaceAll("\\", "/");
		const here = own + path.slice(path.lastIndexOf("/") + 1);
		if (path.startsWith(own) || here === own || !existsSync(here) || realOf(path) === here) return file;
		moved = true;
		return { ...file, path: here };
	};
	const files = bin.files.map(now);
	const removed = removedIn(bin).map((one) => ({ ...one, item: now(one.item) }));
	return moved ? { ...bin, files, ...(removed.length && { removed }) } : bin;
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
		return pack === "media" ? atHome(this.#bin(project), `${this.root}/${project}`) : read(this.#in(project, "kept", pack, PACKAGE));
	}

	/** The projects where nothing lies beside the list of the files any more that belongs in it. */
	#joined = new Set();

	/** The list of the files of a project as it is written down. */
	#bin(project) {
		const file = this.#in(project, "kept", "media", PACKAGE);
		const value = read(file, (since) => this.#back(file, since));
		if (!value || this.#joined.has(project)) return value;
		const beside = `${this.root}/${project}/removed.json`;
		const before = [beside, `${beside}${COPY}`].some((one) => existsSync(one)) ? read(beside) : null;
		const known = new Map();
		const now = Array.isArray(before) ? this.#withBefore(project, value, before, known) : value;
		try {
			if (now !== value) {
				for (const [id, { words, loud }] of known) {
					if (words && !this.words(project, id)) this.setWords(project, id, words);
					if (loud && !this.loud(project, id)) this.setLoud(project, id, loud);
				}
				write(file, now, { copy: true });
				write(beside, null);
				rmSync(`${this.root}/${project}/removed`, { recursive: true, force: true });
			}
			this.#joined.add(project);
		} catch {
			// A full disk: it counts all the same, and is written down another time.
		}
		return now;
	}

	/**
	 * The list with the files that were thrown away while that had a list of its own, `removed.json`: `[{ at, file }]` with
	 * their places, the oldest first. Their days begin now. `known` gets the words and the loudness of each, which lie in
	 * `removed/<id>.json`, by the id it has here.
	 */
	#withBefore(project, bin, before, known) {
		const there = removedIn(bin);
		const files = [...(Array.isArray(bin.files) ? bin.files : []), ...there.map(({ name: id, item }) => ({ ...item, id }))];
		const ids = new Set(files.map((file) => file?.id));
		// The folder of a project may be another one by now.
		const placeOf = (file) => (file?.copied ? basename(String(file.path).replaceAll("\\", "/")) : file?.path);
		const places = new Set(files.map(placeOf));
		const came = [];
		for (const { at: place, file } of before.filter((one) => typeof one?.file?.id === "string")) {
			// It is back, or was written down here and the other list could not be taken away any more.
			if (places.has(placeOf(file))) continue;
			let { id } = file;
			for (let n = 2; ids.has(id); n += 1) id = `${file.id.slice(0, 50)}-${n}`;
			ids.add(id);
			if (isFileId(file.id) && isFileId(id)) known.set(id, read(this.#in(project, "removed", file.id, FILE)) ?? {});
			came.unshift({ at: Date.now(), list: "files", name: id, item: { ...file, id }, place: Number(place) || 0 });
		}
		return { ...bin, ...(came.length + there.length && { removed: [...came, ...there] }) };
	}

	/** `isFinal(id)` says of what goes out of a list with this that it goes for good. `isWhole`: `value` says itself what was thrown away. */
	setKept(project, pack, value, { isFinal, isWhole = pack !== "media" } = {}) {
		const file = this.#in(project, "kept", pack, PACKAGE);
		const now = isWhole ? value : carried(pack, this.#bin(project), value, { isFinal });
		write(file, now, { copy: true });
		if (pack === "media") this.#away.set(project, removedIn(now).map(({ name }) => name));
		for (const heard of this.hears) heard(project, pack);
	}

	/** The ids of the files that were taken out of each project, as long as they are kept. */
	#away = new Map();
	away(project) {
		if (!this.#away.has(project)) this.#away.set(project, removedIn(this.kept(project, "media")).map(({ name }) => name));
		return this.#away.get(project);
	}

	/** Forgets what was known of a project: another one may come under its name. */
	forget(project) {
		this.#away.delete(project);
		this.#joined.delete(project);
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

	library(pack) {
		return read(this.#library(pack));
	}

	setLibrary(pack, value, { isWhole = false } = {}) {
		const file = this.#library(pack);
		write(file, isWhole ? value : carried(pack, read(file), value), { copy: true });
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

	/** Where the templates lie that were thrown away. */
	get removedTemplates() {
		return `${this.root}/.library/templates/removed`;
	}

	/** Keeps a template, or with null throws it away: it only gets another name, which a full disk allows too. `replaces`: the one that has the id is thrown away. */
	setTemplate(id, file, { replaces = false } = {}) {
		if (typeof id !== "string" || !isTemplate(id)) throw new Refusal("call", `A template can't be kept as "${String(id).slice(0, 60)}". Send another name.`);
		if (file && Buffer.byteLength(JSON.stringify(file)) > LARGEST_TEMPLATE) throw new Refusal("call", `This template is larger than ${LARGEST_TEMPLATE >> 10} kB. Save fewer clips.`);
		const path = `${this.root}/.library/templates/${id}.json`;
		if ((!file || replaces) && existsSync(path)) {
			// A spoilt one comes back from its copy first. Then that goes: left alone it would bring the template back.
			read(path);
			rmSync(`${path}${COPY}`, { force: true });
			mkdirSync(this.removedTemplates, { recursive: true });
			const away = `${this.removedTemplates}/${Date.now()}-${id}.json`;
			if (!file) renameSync(path, away);
			else
				try {
					linkSync(path, away);
				} catch {
					copyFileSync(path, away);
				}
		}
		if (file) write(path, file, { copy: true });
	}

	/** The words of a file, or null. */
	words(project, file) {
		const list = read(this.#in(project, "words", file, FILE));
		return Array.isArray(list) && list.length ? list : null;
	}

	setWords(project, file, list) {
		write(this.#in(project, "words", file, FILE), Array.isArray(list) && list.length ? list : null, { copy: true, flush: false });
	}

	/** Takes away what is kept of a file that is gone for good: its words, its chat and what was measured of it. */
	forgetFile(project, file) {
		if (isFileId(file)) for (const folder of ["words", "loud", "chat", "measured"]) write(this.#in(project, folder, file, FILE), null);
	}

	/** How loud a file is, once it was measured, or null. */
	loud(project, file) {
		return read(this.#in(project, "loud", file, FILE));
	}

	setLoud(project, file, value) {
		write(this.#in(project, "loud", file, FILE), value);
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
