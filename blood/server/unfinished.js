// What a server that was ended hard leaves half done in a project's folder, and what becomes of it when the next one
// comes. Only what that server was still doing goes, and only when its process is gone; a file that nothing knows of
// for another reason stays until the person clears it (bundle.js).
//
//   kept/media.json.PID-N.new, lock-N.PID-….new    a small file that had not got its name yet
//   media/.sent-PID-HOST-….part                    a file that was being sent or made
//   media/.coming-PID-HOST-NAME.part               empty. NAME lies in the folder already and is not in the list of the
//                                                  files yet: whoever brought it in had no answer, and brings it again.
//                                                  Or it is not in the list any more, and was about to be taken away
//
// A process number may belong to another program by now. Then it stays until a later start. HOST stands for the computer:
// in a folder that two of them share, as on a network drive or in one that is synchronised, nobody here can ask whether
// a process of the other one is there. What is not of this computer stays.

import { createHash } from "node:crypto";
import { existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { thisProcess } from "./lock.js";

const DRAFT = /\.(\d+)-[0-9a-z]+\.new$/;
const SENT = /^\.sent-(\d+)-([0-9a-f]{8})-[0-9a-f-]{36}\.part$/;
const COMING = /^\.coming-(\d+)-([0-9a-f]{8})-(.+)\.part$/;
/** The folders of a project with small files in them. Those of versions/ go by themselves (versions.js). */
const SMALL = ["", "kept/", "words/", "loud/", "measured/", "chat/"];

/** A computer in the name of a file. */
export const hostMark = (host) => createHash("sha256").update(host).digest("hex").slice(0, 8);
const isGone = (pid, owner) => Number(pid) !== owner.pid && !owner.alive(Number(pid));
const isGoneHere = (pid, host, owner) => host === hostMark(owner.host) && isGone(pid, owner);
const away = (path) => rm(path, { force: true }).catch(() => {});

/** Takes away the small files in a project's folder that a server was still writing when it ended. */
export async function clearDrafts(folder, owner = thisProcess) {
	for (const at of SMALL)
		for (const name of await readdir(`${folder}/${at}`).catch(() => [])) {
			const pid = DRAFT.exec(name)?.[1];
			if (pid && isGone(pid, owner)) await away(`${folder}/${at}${name}`);
		}
}

/** The name of a file that is being sent, in the project's folder for files. `id` is another one each time. */
export const sentName = (id) => `.sent-${process.pid}-${hostMark(thisProcess.host)}-${id}.part`;

/** The files that have their name and are in no list yet, of this process: marks by the project and the name. */
export class Coming {
	#marks = new Map();
	/** The projects that were looked through since this process began. */
	#seen = new Map();

	/** `outside` has the lists of the files. When one is written, what it names has arrived. */
	constructor(outside, owner = thisProcess) {
		this.outside = outside;
		this.owner = owner;
		outside.hears?.push((project, pack) => void (pack === "media" && this.#marks.has(project) && this.#arrived(project)));
	}

	#listed(project) {
		const { files } = this.outside.kept(project, "media") ?? {};
		return Array.isArray(files) ? new Set(files.map(({ path }) => String(path).split(/[\\/]/).at(-1))) : null;
	}

	/** In the same breath: who brought the file in hears of it right after, and finds no mark. */
	#arrived(project) {
		const listed = this.#listed(project);
		for (const name of [...this.#marks.get(project)]) if (listed?.has(name)) this.ends(project, name);
	}

	#markOf = (project, name) => `${this.outside.copies(project)}/.coming-${this.owner.pid}-${hostMark(this.owner.host)}-${name}.part`;

	/** Whether a file is just getting this name. */
	has(project, name) {
		return !!this.#marks.get(project)?.has(name);
	}

	/** Before a file gets its name, which is taken from this call on. A disk that takes no mark is no reason to refuse the file. */
	async begins(project, name) {
		if (!this.#marks.has(project)) this.#marks.set(project, new Set());
		this.#marks.get(project).add(name);
		await writeFile(this.#markOf(project, name), "").catch(() => {});
	}

	/** Before the list lets go of a file that goes too: what is not in it then is taken away, by the next server if not by this one. */
	leaves(project, path) {
		const name = basename(path);
		try {
			if (!existsSync(path) || realpathSync(dirname(path)) !== realpathSync(this.outside.copies(project))) return;
			if (!this.#marks.has(project)) this.#marks.set(project, new Set());
			this.#marks.get(project).add(name);
			writeFileSync(this.#markOf(project, name), "");
		} catch {
			// The list can't be written either then.
		}
	}

	/** It is in the list, or gone again. */
	ends(project, name) {
		const marks = this.#marks.get(project);
		if (!marks?.delete(name)) return;
		if (!marks.size) this.#marks.delete(project);
		try {
			rmSync(this.#markOf(project, name), { force: true });
		} catch {
			// The next server looks at it and finds the file in the list.
		}
	}

	/** Takes away what a server before this one had not finished in the folder for files, once for each project. */
	clear(project) {
		if (!this.#seen.has(project)) this.#seen.set(project, this.#clear(project).catch(() => {}));
		return this.#seen.get(project);
	}

	async #clear(project) {
		const folder = this.outside.copies(project);
		const names = await readdir(folder).catch(() => []);
		for (const name of names) {
			const sent = SENT.exec(name);
			if (sent && isGoneHere(sent[1], sent[2], this.owner)) await away(`${folder}/${name}`);
			const [, pid, host, file] = COMING.exec(name) ?? [];
			if (!pid || !isGoneHere(pid, host, this.owner)) continue;
			// Without a list nobody knows whether it is in it.
			const listed = this.#listed(project);
			if (!listed && this.outside.hasKept(project, "media")) continue;
			if (names.includes(file) && !listed?.has(file)) await away(`${folder}/${file}`);
			// What a copy is called while it is made (same.js).
			await away(`${folder}/${file}.part`);
			await away(`${folder}/${name}`);
		}
	}
}
