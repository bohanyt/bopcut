// What is kept outside a project's text, as small JSON files under the folder of the projects:
//
//   <project>/kept/<package>.json    what a feature package keeps beside the project (the bin of `media`)
//   <project>/words/<file id>.json   the words of a recording
//   <project>/loud/<file id>.json    how loud a recording is as it goes on (hear.js)
//   <project>/measured/<file id>.json  the way of a point, the shake, scene changes: what was measured before (measure.js)
//   <project>/exports/                 what an agent had written for another program: a timeline, captions
//   <project>/chat/<file id>.json    how much was written beside it, for one of a stream (chat.js)
//   <project>/versions/              the earlier versions (versions.js)
//   .library/<package>.json          what a package keeps for the person, for every project
//
// A file is written whole beside its place and renamed into it, so a reader never sees half of
// one. They are read and written in one go, without waiting: they are small, and a call that is
// given one is made in the same breath (agents.js).

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Refusal } from "./refusal.js";

const PACKAGE = /^[a-z][a-z0-9]*$/;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** An id of a file: letters and digits of any writing, dashes and lines below. */
const FILE = /^[\p{L}\p{N}_-]{1,60}$/u;

let writes = 0;

/** The value in a small JSON file, or null. */
export function read(file) {
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		// Half a file can't be there (see above): this one was changed by hand. It counts as none.
		return null;
	}
}

function write(file, value) {
	if (value === null || value === undefined) {
		rmSync(file, { force: true });
		return;
	}
	put(file, JSON.stringify(value));
}

/** Writes a file whole beside its place and renames it into it. */
export function put(file, text) {
	mkdirSync(dirname(file), { recursive: true });
	writes += 1;
	const beside = `${file}.${process.pid}-${writes}.new`;
	writeFileSync(beside, text);
	renameSync(beside, file);
}

export class Outside {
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
		return read(this.#in(project, "kept", pack, PACKAGE));
	}

	setKept(project, pack, value) {
		write(this.#in(project, "kept", pack, PACKAGE), value);
	}

	library(pack) {
		return read(this.#library(pack));
	}

	setLibrary(pack, value) {
		write(this.#library(pack), value);
	}

	/** The words of a file, or null. */
	words(project, file) {
		const list = read(this.#in(project, "words", file, FILE));
		return Array.isArray(list) && list.length ? list : null;
	}

	setWords(project, file, list) {
		write(this.#in(project, "words", file, FILE), Array.isArray(list) && list.length ? list : null);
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
		const plain = String(name).replace(/[\\/:*?"<>|\u0000-\u001f\s]+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(-120) || "file.txt";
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
