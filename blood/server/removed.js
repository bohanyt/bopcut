// What a person, or an agent for them, threw away. One rule for all of it: nothing is gone at once. It lies aside, can be
// put back, and goes for good when the person clears it or after 30 days (`DAYS`).
//
//   a file of a project    out of its bin and under "removed" in `kept/media.json` (../web/removed-lists.js). Its copy in
//                          `<project>/media`, its words and what was measured of it stay where they are
//   a project              its folder gets the name `.removed-<time>-<id>`. Nothing is written for it, so a full disk allows it
//   a template             `.library/templates/removed/<time>-<id>.json`. The files it plays stay beside the templates
//   a style, a curve, a pose, lights, a rule   under "removed" in the file of its package, `.library/<package>.json`
//
// A file that a clip plays again, as after an undo or with an earlier version, comes back by itself: every step that goes
// out is looked at (`played`). Until it is gone for good no new file gets its id. Two projects with the same file have a
// name for it each, so nothing that goes for good in one is missing in the other.

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { endedIn, LASTS, putBackIn, removedIn } from "../web/removed-lists.js";
import { filesIn, leftOf } from "./bundle.js";
import { renameSoon } from "./disk.js";
import { aboutOf, read } from "./outside.js";
import { REMOVED as PROJECT } from "./removed-name.js";
import { Refusal } from "./refusal.js";
import { namedIn } from "./templates.js";

const TEMPLATE = /^(\d{13})-([a-z0-9-]{1,60})\.json$/;
const PACKS = ["text", "animation", "model", "habits"];
/** What each list has, for the page to name it. */
const WHAT = { styles: "style", gone: "style", curves: "curve", poses: "pose", lights: "lights", rules: "rule" };
/** What is over is looked for so often, in milliseconds. */
const SWEEPS = 6 * 3600_000;

const familyOf = (file) => (file?.kind === "font" && typeof file.family === "string" ? file.family.trim().toLowerCase() : null);

export class Removed {
	/** `now()` is the time, for checks. */
	constructor({ root, rooms, outside, files, templates, now = Date.now }) {
		Object.assign(this, { root: root.replace(/[\\/]+$/, ""), rooms, outside, files, templates, now });
	}

	#swept = 0;

	/** The folders of the projects that were thrown away: `[{ folder, at, id }]`. */
	async #projects() {
		return (await readdir(this.root).catch(() => [])).flatMap((folder) => {
			const [, at, id] = PROJECT.exec(folder) ?? [];
			return id ? [{ folder, at: Number(at), id }] : [];
		});
	}

	#templatesAway() {
		const folder = this.outside.removedTemplates;
		return (existsSync(folder) ? readdirSync(folder) : []).flatMap((file) => {
			const [, at, id] = TEMPLATE.exec(file) ?? [];
			return id ? [{ file, path: `${folder}/${file}`, at: Number(at), id }] : [];
		});
	}

	/**
	 * All of it, what went last first: `[{ key, what, name, at, until, bytes, project }]`. `what` is project, file, template,
	 * style, curve, pose, lights or rule, `bytes` what comes free with it, `project` the one that had the file.
	 */
	async list() {
		const out = [];
		const add = (one) => out.push({ ...one, until: one.at + LASTS });
		for (const { folder, at, id } of await this.#projects()) {
			const all = await filesIn(`${this.root}/${folder}`);
			const name = await readFile(`${this.root}/${folder}/project.json`, "utf8").then((text) => JSON.parse(text).metadata?.name, () => null);
			add({ key: `project/${folder}`, what: "project", name: name || id, at, bytes: all.reduce((sum, { size, others }) => sum + (others ? 0 : size), 0) });
		}
		for (const project of await this.rooms.list()) {
			if (!this.outside.away(project).length) continue;
			for (const { at, name, item } of removedIn(this.outside.kept(project, "media"))) {
				const facts = item.copied ? await stat(item.path).catch(() => null) : null;
				add({ key: `file/${project}/${name}`, what: "file", name: item.name ?? name, at, bytes: facts?.nlink === 1 ? facts.size : 0, project });
			}
		}
		for (const { file, path, at, id } of this.#templatesAway()) add({ key: `template/${file}`, what: "template", name: aboutOf(id, read(path))?.name ?? id, at, bytes: statSync(path, { throwIfNoEntry: false })?.size ?? 0 });
		for (const pack of PACKS) for (const { at, list, name, item } of removedIn(this.outside.library(pack))) add({ key: `list/${pack}/${list}/${name}`, what: WHAT[list] ?? "style", name: item?.text ?? name, at, bytes: 0 });
		return out.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
	}

	/** Puts one of them back. Answers what is there again: `{ what, name, id }`, and of a file its `project`. */
	async back(key) {
		const [what, first, ...rest] = String(key).split("/");
		if (what === "project" && PROJECT.test(first) && !rest.length) return { what, ...(await this.rooms.back(first)) };
		if (what === "file") {
			const [id] = this.filesBack(first, [rest.join("/")]);
			if (id) return { what, project: first, id, name: this.outside.kept(first, "media").files.find((one) => one.id === id)?.name };
		}
		if (what === "template") return this.templates.alone(() => this.#templateBack(first));
		if (what === "list" && PACKS.includes(first)) {
			const [list, ...name] = rest;
			const now = putBackIn(this.outside.library(first) ?? {}, list, name.join("/"));
			if (now) {
				this.outside.setLibrary(first, now, { isWhole: true });
				return { what: WHAT[list], pack: first, name: name.join("/") };
			}
		}
		throw new Refusal("gone", "This is gone for good.");
	}

	#templateBack(file) {
		const one = this.#templatesAway().find((other) => other.file === file);
		if (!one) throw new Refusal("gone", "This is gone for good.");
		const folder = `${this.root}/.library/templates`;
		let { id } = one;
		for (let n = 2; existsSync(`${folder}/${id}.json`); n += 1) id = `${one.id.slice(0, 50)}-${n}`;
		renameSync(one.path, `${folder}/${id}.json`);
		return { what: "template", id, name: aboutOf(id, read(`${folder}/${id}.json`))?.name ?? id };
	}

	/** Puts files of a project back into its bin. Answers the ids of those that were there to put back. */
	filesBack(project, ids) {
		if (!ids.some((id) => this.outside.away(project).includes(id))) return [];
		let bin = this.outside.kept(project, "media");
		const back = ids.filter((id) => {
			const now = putBackIn(bin, "files", id);
			if (now) bin = now;
			return now;
		});
		if (!back.length) return back;
		this.outside.setKept(project, "media", bin, { isWhole: true });
		this.rooms.tell?.(project, { e: "files" });
		return back;
	}

	/** Puts the files back that the clips of a project play, or wear as their font, and that were thrown away. */
	async played(project) {
		if (!this.outside.away(project).length) return [];
		const { text } = await (await this.rooms.open(project)).load();
		const { ids, families } = namedIn(JSON.parse(Buffer.from(text).toString("utf8")).scenes);
		const all = removedIn(this.outside.kept(project, "media"));
		return this.filesBack(project, all.filter(({ name, item }) => ids.has(name) || families.has(familyOf(item))).map(({ name }) => name));
	}

	#looks = new Map();

	/** A step went out. When it speaks of a file that was thrown away, whether a clip plays that again is looked at after it. */
	stepped(project, step) {
		const away = this.outside.away(project);
		if (!away.length || this.#looks.has(project)) return;
		const text = Buffer.from(step).toString("utf8");
		const fonts = removedIn(this.outside.kept(project, "media")).flatMap(({ item }) => familyOf(item) ?? []);
		if (!away.some((id) => text.includes(id)) && !(fonts.length && fonts.some((family) => text.toLowerCase().includes(family)))) return;
		const look = new Promise((done) => setImmediate(done))
			.then(() => (this.#looks.delete(project), this.played(project)))
			.catch((error) => console.warn(`The files that ${project} plays again were not looked for: ${error.message}`));
		this.#looks.set(project, look);
	}

	/** Takes away for good what `isOver({ key, at })` says. Answers how many bytes that made free. */
	async end(isOver) {
		let bytes = 0;
		for (const { folder, at } of await this.#projects()) {
			if (!isOver({ key: `project/${folder}`, at })) continue;
			// Its name says from here on that it is half gone, whenever this stops.
			const away = `${this.root}/.deleted-${randomUUID()}`;
			await renameSoon(`${this.root}/${folder}`, away);
			bytes += await leftOf(away);
		}
		for (const project of await this.rooms.list()) {
			if (!this.outside.away(project).length || (await this.rooms.isNewer?.(project))) continue;
			bytes += await this.#endFiles(project, (one) => isOver({ key: `file/${project}/${one.name}`, at: one.at }));
		}
		let isTemplate = false;
		for (const { file, path, at } of this.#templatesAway()) {
			if (!isOver({ key: `template/${file}`, at })) continue;
			bytes += statSync(path, { throwIfNoEntry: false })?.size ?? 0;
			rmSync(path, { force: true });
			isTemplate = true;
		}
		// The files that no template names any more go too.
		if (isTemplate) await this.templates.alone(() => {});
		for (const pack of PACKS) {
			const kept = this.outside.library(pack);
			const all = removedIn(kept);
			const now = all.length ? endedIn(kept, (one) => isOver({ key: `list/${pack}/${one.list}/${one.name}`, at: one.at })) : null;
			if (now && (now.removed?.length ?? 0) < all.length) this.outside.setLibrary(pack, now, { isWhole: true });
		}
		return bytes;
	}

	async #endFiles(project, isOver) {
		if (!removedIn(this.outside.kept(project, "media")).some(isOver)) return 0;
		// What a clip plays is none of it, however it got here.
		await this.played(project);
		const bin = this.outside.kept(project, "media");
		const over = removedIn(bin).filter(isOver);
		if (!over.length) return 0;
		this.outside.setKept(project, "media", endedIn(bin, (one) => over.includes(one)), { isWhole: true });
		const stays = new Set([...(bin.files ?? []), ...removedIn(bin).filter((one) => !over.includes(one)).map(({ item }) => item)].map((file) => file.path));
		let bytes = 0;
		for (const { name, item } of over) {
			this.outside.forgetFile(project, name);
			if (!item.copied || stays.has(item.path)) continue;
			const facts = await stat(item.path).catch(() => null);
			await this.files.drop(project, item.path).catch(() => {});
			if (facts?.nlink === 1 && !existsSync(item.path)) bytes += facts.size;
		}
		return bytes;
	}

	/** Takes away what is over, now and then: whoever looks at the projects or throws something away has it done. */
	async sweep() {
		const now = this.now();
		if (now - this.#swept < SWEEPS) return 0;
		this.#swept = now;
		return this.end(({ at }) => at + LASTS <= now);
	}
}
