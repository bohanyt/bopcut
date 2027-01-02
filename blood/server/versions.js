// The earlier versions of the projects: the text of a project as it was at some time, kept in the
// project's folder.
//
//   <project>/versions/list.json   what there is, the newest first: [{ "id", "at", "kind", "label",
//                                  "seconds", "clips", "draft": { "at", "changes" } }]
//   <project>/versions/v7.json     the project's file as it was then. Never its media
//
// Which are kept, and for how long, are the rules of the package `review` (review/versions.blood);
// agents.js asks it. A text is written before the list that names it, and goes after it: a list never
// names a version that is not there, whenever the server stops. A list that is gone or can't be read, nor its copy
// (outside.js), is made anew from the texts, and those that its copy did not know yet come into it. No text is ever taken away for that a list does not name it.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { put, read } from "./outside.js";
import { Refusal } from "./refusal.js";

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const ID = /^v[1-9][0-9]{0,8}$/;

/** Whether a text is whole: one that no list names may be from a server that stopped while it wrote. */
function isText(file) {
	try {
		return !!JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return false;
	}
}

export class Versions {
	constructor({ root }) {
		this.root = root.replace(/[\\/]+$/, "");
	}

	#in(project) {
		if (!PROJECT.test(String(project))) throw new Refusal("call", `"${project}" is no project.`);
		return `${this.root}/${project}/versions`;
	}

	/** The versions of a project, the newest first. */
	list(project) {
		const folder = this.#in(project);
		let isBack = false;
		const all = read(`${folder}/list.json`, () => (isBack = true));
		if (!Array.isArray(all)) return this.#found(folder);
		const known = all.filter((one) => ID.test(one?.id));
		const more = isBack ? this.#found(folder).filter(({ id }) => !known.some((one) => one.id === id) && isText(`${folder}/${id}.json`)) : [];
		if (!more.length) return known;
		const whole = [...more, ...known].sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)));
		try {
			put(`${folder}/list.json`, JSON.stringify(whole), { copy: true });
		} catch {
			// The next look finds them too.
		}
		return whole;
	}

	/** The texts that are there, for a list that is gone or can't be read: when each was written is what is known of it. */
	#found(folder) {
		if (!existsSync(folder)) return [];
		const ids = readdirSync(folder).flatMap((name) => /^(v[1-9][0-9]{0,8})\.json$/.exec(name)?.[1] ?? []);
		return ids.sort((a, b) => Number(b.slice(1)) - Number(a.slice(1))).map((id) => ({ id, at: statSync(`${folder}/${id}.json`).mtime.toISOString(), kind: "saved" }));
	}

	/** The text of one, as bytes. */
	text(project, id) {
		const file = `${this.#in(project)}/${id}.json`;
		if (!ID.test(String(id)) || !this.list(project).some((one) => one.id === id) || !existsSync(file))
			throw new Refusal("gone", `There is no version "${id}". review.versions lists them.`);
		return readFileSync(file);
	}

	/** Keeps `text` as the newest version, and lets go of those named in `gone`. Answers its id. */
	add(project, facts, text, gone = []) {
		const folder = this.#in(project);
		const all = this.list(project);
		const taken = existsSync(folder) ? readdirSync(folder).map((name) => Number(/^v(\d+)\.json$/.exec(name)?.[1] ?? 0)) : [];
		const id = `v${Math.max(0, ...taken, ...all.map((one) => Number(one.id.slice(1)))) + 1}`;
		put(`${folder}/${id}.json`, text);
		// One of a server that stopped before it came to the list comes in now, when it is whole.
		const missed = this.#found(folder).filter((one) => one.id !== id && !gone.includes(one.id) && !all.some((other) => other.id === one.id) && isText(`${folder}/${one.id}.json`));
		const older = [...missed, ...all.filter((one) => !gone.includes(one.id))].sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)));
		const stay = [{ id, ...facts }, ...older];
		put(`${folder}/list.json`, JSON.stringify(stay), { copy: true });
		// What a server that stopped left half written goes too.
		const old = gone.filter((one) => ID.test(String(one)) && one !== id).map((one) => `${one}.json`);
		for (const name of readdirSync(folder)) if (name.endsWith(".new") || old.includes(name)) rmSync(`${folder}/${name}`, { force: true });
		return id;
	}

	/** Changes what the list says of one: `change(facts)` answers the new facts. */
	change(project, id, change) {
		const all = this.list(project);
		if (!all.some((one) => one.id === id)) return;
		put(`${this.#in(project)}/list.json`, JSON.stringify(all.map((one) => (one.id === id ? { ...one, ...change(one), id } : one))), { copy: true });
	}
}
