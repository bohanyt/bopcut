// The folder `versions` beside the starter: which versions of the editor are there, which one starts, and how one goes.
//
//   versions/current.json      what choose.js goes by
//   versions/12-1a2b3c…/       a version: `blood/…`, `notices/…`, `made.json`, and `node.exe` when an update brought it.
//                              Without one the starter's own runs it
//   versions/.new-12-1a2b3c…/  one that is being unpacked, with the list of what comes in it
//   versions/.gone-12-1a2b3c…/ one that is being deleted
//
// `made.json`: { "v": 1, "id", "format", "files": { "blood/core.wasm": [bytes, "sha256"], … } }: the format of the
// projects it writes (server/format.js), and every file but itself. One that was fetched has its `news` too. A folder gets its name when all of it is there, so what has a name is whole.
//
// Deleting is done by that list: a folder with anything else in it, a file, a folder or a link, stays as it is.

import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { isId, readCurrent } from "./choose.js";

export const NODE_NAMES = { windows: "node.exe", linux: "node" };
export const NODE = process.platform === "win32" ? NODE_NAMES.windows : NODE_NAMES.linux;
/** What Windows says while a virus scanner or the search reads there. */
const HELD = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"]);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Only for the checks: the process is gone at this place, as when the power fails. */
export function fault(place) {
	if (process.env.BOPCUT_NEXT_FAULT === place) {
		process.kill(process.pid, "SIGKILL");
		sleep(10000);
	}
}

/** Does it again for a moment while something else reads there. */
function patiently(work) {
	for (const wait of [20, 50, 100, 200, 400, 800]) {
		try {
			return work();
		} catch (error) {
			if (process.platform !== "win32" || !HELD.has(error.code)) throw error;
		}
		sleep(wait);
	}
	return work();
}

/** Makes what was renamed in a folder last through a power cut, where the system can do that. */
export function syncFolder(path) {
	if (process.platform === "win32") return;
	const folder = openSync(path, "r");
	try {
		fsyncSync(folder);
	} finally {
		closeSync(folder);
	}
}

const kindOf = (path) => {
	const about = lstatSync(path, { throwIfNoEntry: false });
	return !about ? null : about.isSymbolicLink() ? "link" : about.isDirectory() ? "folder" : "file";
};

/** A path inside a version, as its list may say it: plain names with a slash between, none of them up, hidden or a name Windows keeps for itself. */
const PART = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[A-Za-z0-9_@+-][A-Za-z0-9_@+.-]*(?<!\.)$/i;
export const isPath = (path) => typeof path === "string" && path.length <= 200 && path !== "made.json" && path.split("/").every((part) => PART.test(part));

/** Whether this can be a list of files: `{ path: [bytes, sha256] }`. */
export function isList(files) {
	if (!files || typeof files !== "object" || Array.isArray(files)) return false;
	const all = Object.entries(files);
	const small = new Set(all.map(([path]) => path.toLowerCase()));
	// Two names that Windows takes for one, and a file where another needs a folder.
	if (!all.length || small.size !== all.length) return false;
	return all.every(([path, about]) => isPath(path) && Array.isArray(about) && Number.isSafeInteger(about[0]) && about[0] >= 0 && /^[0-9a-f]{64}$/.test(about[1]) && !parentsOf(path).some((one) => small.has(one.toLowerCase())));
}

/** The folders a path goes through: "a/b/c" has "a" and "a/b". */
const parentsOf = (path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

/** What a version says of itself, or null. */
export function madeIn(folder) {
	try {
		const made = JSON.parse(readFileSync(join(folder, "made.json"), "utf8"));
		return made.v === 1 && isId(made.id) && isList(made.files) ? made : null;
	} catch {
		return null;
	}
}

export class Shelf {
	/** `home`: the folder of the program, with `app` and `versions` in it. */
	constructor(home) {
		this.home = home;
		this.folder = join(home, "versions");
	}

	#names() {
		try {
			return readdirSync(this.folder);
		} catch {
			return [];
		}
	}

	at(id, ...inside) {
		return join(this.folder, id, ...inside);
	}

	/** The versions that can start. */
	whole() {
		return this.#names().filter((name) => isId(name) && kindOf(this.at(name)) === "folder" && madeIn(this.at(name))?.id === name && existsSync(this.at(name, "blood", "app", "app.js")));
	}

	/** The program that runs a version. */
	nodeOf(id) {
		const own = this.at(id, NODE);
		return existsSync(own) ? own : join(this.home, "app", NODE);
	}

	current() {
		try {
			return readCurrent(readFileSync(join(this.folder, "current.json"), "utf8"));
		} catch {
			return null;
		}
	}

	/** Puts it in the place of the old one in one go: whenever the power fails there is the old one or the new one. */
	say(current) {
		const part = join(this.folder, "current.json.part");
		const text = Buffer.from(`${JSON.stringify(current)}\n`);
		const file = openSync(part, "w");
		try {
			const half = text.length >> 1;
			writeSync(file, text, 0, half);
			fault("current-half");
			writeSync(file, text, half);
			fsyncSync(file);
		} finally {
			closeSync(file);
		}
		fault("current-written");
		patiently(() => renameSync(part, join(this.folder, "current.json")));
		syncFolder(this.folder);
		fault("current-there");
	}

	/** What is in the folder of a version that its list does not name, the first of it, or null. No link is followed. */
	stranger(name) {
		const folder = this.at(name);
		const made = madeIn(folder);
		const files = new Set(Object.keys(made?.files ?? {}));
		const folders = new Set([...files].flatMap(parentsOf));
		const look = (inside) => {
			for (const one of readdirSync(join(folder, inside))) {
				const path = inside ? `${inside}/${one}` : one;
				const kind = kindOf(join(folder, path));
				if (kind === "folder" && folders.has(path)) {
					const found = look(path);
					if (found) return found;
				} else if (kind !== "file" || !(files.has(path) || path === "made.json" || path === "made.json.part")) return path;
			}
			return null;
		};
		return look("");
	}

	/**
	 * Deletes a version, or what is left of one: `name` is a version's, or that with `.new-` or `.gone-` before it. Answers
	 * null when it is gone, or why it stays.
	 */
	remove(name) {
		if (!isId(name.replace(/^\.(?:new|gone)-/, ""))) return "it is not one of ours";
		const kind = kindOf(this.at(name));
		if (kind === null) return null;
		if (kind !== "folder") return "it is no folder";
		if (!name.startsWith(".") && madeIn(this.at(name))?.id !== name) return "it does not say which version it is";
		const stranger = this.stranger(name);
		if (stranger) return `there is something else in it: ${stranger}`;
		let gone = name;
		if (!name.startsWith(".gone-")) {
			gone = `.gone-${name.replace(/^\.new-/, "")}`;
			const before = this.remove(gone);
			if (before) return before;
			patiently(() => renameSync(this.at(name), this.at(gone)));
		}
		fault("gone-named");
		// Each file by its name, and a folder only when it is empty. The list goes last: a next start goes on by it.
		const files = Object.keys(madeIn(this.at(gone))?.files ?? {});
		files.forEach((path, i) => {
			if (i === files.length >> 1) fault("gone-half");
			if (existsSync(this.at(gone, path))) patiently(() => unlinkSync(this.at(gone, path)));
		});
		for (const path of [...new Set(files.flatMap(parentsOf))].sort((a, b) => b.length - a.length)) if (existsSync(this.at(gone, path))) patiently(() => rmdirSync(this.at(gone, path)));
		for (const one of ["made.json.part", "made.json"]) if (existsSync(this.at(gone, one))) patiently(() => unlinkSync(this.at(gone, one)));
		patiently(() => rmdirSync(this.at(gone)));
		return null;
	}

	/** What an update or a deletion that was cut off left behind. */
	leftovers() {
		return this.#names().filter((name) => /^\.(?:new|gone)-/.test(name) && isId(name.replace(/^\.(?:new|gone)-/, "")));
	}

	/** Archives of an update that was cut off, by their sums (updates.js). */
	fetched() {
		return this.#names().filter((name) => /^\.get-[0-9a-f]{64}$/.test(name) && kindOf(this.at(name)) === "file");
	}

	/** Deletes these, and says of each that stays why. Answers whether one only stays because something reads in it. */
	clear(names, say = () => {}) {
		let isHeld = false;
		for (const name of names) {
			let why;
			try {
				why = this.remove(name);
			} catch (error) {
				why = error.code ?? error.message;
				isHeld ||= HELD.has(error.code);
			}
			if (why) say(`The old version ${name} stays: ${why}.`);
		}
		return isHeld;
	}

	/**
	 * Takes away all that is ours, for who removes the editor. The folder goes when nothing else is in it. There is no next
	 * start that goes on with it, so it waits until Windows lets go of an editor that just ended.
	 */
	removeAll(say, patience = process.platform === "win32" ? 20000 : 0) {
		for (const until = Date.now() + patience; this.clear([...this.leftovers(), ...this.#names().filter(isId)], say) && Date.now() < until; ) sleep(500);
		for (const name of [...this.fetched(), "current.json", "current.json.part"]) if (kindOf(this.at(name)) === "file") unlinkSync(this.at(name));
		if (kindOf(this.folder) === "folder" && !this.#names().length) rmdirSync(this.folder);
	}
}
