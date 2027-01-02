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
import { fileAt, filesIn, leftOf } from "./bundle.js";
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

/** The files of all takes of the voices in some scenes. Only one take of each is played. */
function takesIn(scenes) {
	const out = new Set();
	JSON.stringify(scenes, (key, value) => {
		if (key === "voice.takes" && Array.isArray(value)) for (const take of value) out.add(take?.media);
		return value;
	});
	return out;
}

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
	 * style, curve, pose, lights or rule, `project` the one that had the file. `bytes` of all together are what comes free
	 * when all of it is cleared: a file that several of them share counts in the first, and one that a project still has in none.
	 */
	async list() {
		const out = [];
		const add = (one, files = []) => out.push({ ...one, until: one.at + LASTS, files });
		for (const { folder, at, id } of await this.#projects()) {
			const name = await readFile(`${this.root}/${folder}/project.json`, "utf8").then((text) => JSON.parse(text).metadata?.name, () => null);
			const files = await filesIn(`${this.root}/${folder}`);
			// On a drive that does not number its files each name is a file.
			add({ key: `project/${folder}`, what: "project", name: name || id, at }, files.map((file) => ({ ...file, key: file.key.startsWith("/") ? folder + file.key : file.key })));
		}
		for (const project of await this.rooms.list()) {
			if (!this.outside.away(project).length) continue;
			for (const { at, name, item } of removedIn(this.outside.kept(project, "media"))) {
				add({ key: `file/${project}/${name}`, what: "file", name: item.name ?? name, at, project }, item.copied ? await fileAt(item.path) : []);
			}
		}
		for (const { file, path, at, id } of this.#templatesAway()) add({ key: `template/${file}`, what: "template", name: aboutOf(id, read(path))?.name ?? id, at }, await fileAt(path));
		for (const pack of PACKS) for (const { at, list, name, item } of removedIn(this.outside.library(pack))) add({ key: `list/${pack}/${list}/${name}`, what: WHAT[list] ?? "style", name: item?.text ?? name, at });
		out.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
		const names = new Map();
		for (const { files } of out) for (const file of files) names.set(file.key, (names.get(file.key) ?? 0) + file.names.length);
		return out.map(({ files, ...one }) => {
			let bytes = 0;
			for (const { key, size, names: own, others } of files) {
				if (names.get(key) >= own.length + others) bytes += size;
				// It is counted once.
				names.delete(key);
			}
			return { ...one, bytes };
		});
	}

	/** Puts one of them back. Answers what is there again: `{ what, name, id }`, and of a file its `project`. */
	async back(key) {
		const [what, first, ...rest] = String(key).split("/");
		if (what === "project" && PROJECT.test(first) && !rest.length) {
			const back = await this.rooms.back(first);
			// Somebody may have asked for its files while it was away.
			this.outside.forget(back.id);
			return { what, ...back };
		}
		if (what === "file") return this.backAll([key])[0];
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

	/** Puts files back that went together, each project's in one go. Answers the same of each, and refuses when none is there any more. One that came back by itself meanwhile is there. */
	backAll(keys) {
		const ids = new Map();
		for (const key of keys) {
			const [what, project, ...rest] = String(key).split("/");
			if (what !== "file" || !rest.length) throw new Refusal("call", "Several are only put back together when they are files.");
			ids.set(project, [...(ids.get(project) ?? []), rest.join("/")]);
		}
		const back = [...ids].flatMap(([project, all]) => {
			this.filesBack(project, all);
			return (this.outside.kept(project, "media")?.files ?? []).filter(({ id }) => all.includes(id)).map(({ id, name }) => ({ what: "file", project, id, name }));
		});
		if (!back.length) throw new Refusal("gone", "This is gone for good.");
		return back;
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
		// The one that went last comes first, so that each place is right again.
		const back = removedIn(bin).map(({ name }) => name).filter((id) => ids.includes(id));
		for (const id of back) bin = putBackIn(bin, "files", id);
		if (!back.length) return back;
		this.outside.setKept(project, "media", bin, { isWhole: true });
		this.rooms.tell?.(project, { e: "files" });
		return back;
	}

	/** Puts the files back that the clips of a project play, or wear as their font, and that were thrown away. With a voice that the step `text` brings its other takes come too. */
	async played(project, text = "") {
		if (!this.outside.away(project).length) return [];
		const now = await (await this.rooms.open(project)).load();
		const { scenes } = JSON.parse(Buffer.from(now.text).toString("utf8"));
		const { ids, families } = namedIn(scenes);
		for (const id of text ? takesIn(scenes) : []) if (text.includes(id)) ids.add(id);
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
			.then(() => (this.#looks.delete(project), this.played(project, text)))
			.catch((error) => console.warn(`The files that ${project} plays again were not looked for: ${error.message}`));
		this.#looks.set(project, look);
	}

	/** Takes away for good what `isOver({ key, at })` says. Answers how many bytes that made free. What can't go now, as of a project that another program has open, holds up nothing else. */
	async end(isOver) {
		let bytes = 0;
		let failed = null;
		const does = async (work) => {
			try {
				bytes += (await work()) ?? 0;
			} catch (error) {
				failed ??= error;
			}
		};
		for (const { folder, at } of await this.#projects()) {
			if (!isOver({ key: `project/${folder}`, at })) continue;
			await does(async () => {
				// Its name says from here on that it is half gone, whenever this stops.
				const away = `${this.root}/.deleted-${randomUUID()}`;
				await renameSoon(`${this.root}/${folder}`, away);
				return leftOf(away);
			});
		}
		for (const project of await this.rooms.list()) {
			if (!this.outside.away(project).length || (await this.rooms.isNewer?.(project))) continue;
			await does(() => this.#endFiles(project, (one) => isOver({ key: `file/${project}/${one.name}`, at: one.at })));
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
		if (failed) throw failed;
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

	/** Has `sweep` done, and nobody waits for it. */
	sweepSoon() {
		this.sweep().catch((error) => console.warn(`What was thrown away long ago is still there: ${error.message}`));
	}

	/** Takes away what is over, now and then: whoever looks at the projects or throws something away has it done. */
	async sweep() {
		const now = this.now();
		if (now - this.#swept < SWEEPS) return 0;
		this.#swept = now;
		return this.end(({ at }) => at + LASTS <= now);
	}
}
