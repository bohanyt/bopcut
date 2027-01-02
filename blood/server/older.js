// The projects of the editor before this one: where they lie, which of them are not here yet, and bringing one in
// (takeover.js). Nothing in a folder of that editor is ever written.
//
//   <projects>/.older.json   { "folders": [what the person chose], "used": [whose files are played where they are],
//                            "rules": [which texts of rules were taken over], "desk": [which styles, templates and packs (older-desk.js)],
//                            "found": [where it was found by itself (older-near.js)], "not": [of those, what the person took away] }
//
// Its folders are looked at when somebody asks, and at no other time: the names and times of the files, and the small
// "summary.json" that the other editor keeps beside each project. A project itself is read when it is brought in, or when
// it was before and its file has another time since.

import { execFile } from "node:child_process";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { nearby } from "./older-near.js";
import { takeDesk } from "./older-desk.js";
import { put, read } from "./outside.js";
import { Refusal } from "./refusal.js";
import { hashOf } from "./store.js";
import { briefIn, examine, fontsIn, isEdited, isPlace, isYoung, LONGEST_ID, placeOf, preferencesIn, restIn, scriptIn, shortOf, stampOf, takeOver, takePreferences, thumbnailIn, timeOf, wholeIn } from "./takeover.js";

const KEPT = ".older.json";
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** The settings files of the other editor in "apps/web", what counts most first. */
const SETTINGS = [".env.production.local", ".env.development.local", ".env.local", ".env.production", ".env.development", ".env"];
/** So many milliseconds after folders were looked through for one that was known once they may be again. */
const AGAIN = 600000;
/** Who brings a project in waits so many milliseconds for the styles, templates and packs that come with the first one. */
const DESK = 3000;
/** So much of a project without a summary is read for its name. */
const HEAD = 16384;
/** A picture, or a sound with one track, is known well enough by what the other editor kept of it. */
const KNOWN = /\.(png|jpe?g|webp|mp3|m4a|wav|ogg|opus|flac|aac)$/i;
const slashes = (path) => path.replaceAll("\\", "/").replace(/(?<=.)\/+$/, "");
const windows = process.platform === "win32";
const isFolder = (path) => stat(path).then((about) => about.isDirectory(), () => false);
const isFile = (path) => stat(path).then((about) => about.isFile(), () => false);

/** The folder that the installer of the other editor wrote down in Windows' list of programs, or "". */
function installed() {
	if (!windows) return Promise.resolve("");
	return new Promise((done) => {
		execFile("reg.exe", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\bopcut", "/v", "InstallLocation"], { windowsHide: true, timeout: 5000 }, (error, out) => done(error ? "" : (/REG_SZ\s+(.+)/.exec(out)?.[1].trim() ?? "")));
	});
}

/** The value of `name` in the text of a settings file, as the other editor reads it, or undefined. */
function settingIn(text, name, env) {
	const line = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*[=:][ \\t]*(.*)$`, "m").exec(text)?.[1].trim();
	if (!line) return undefined;
	const quoted = /^(['"`])(.*?)\1/.exec(line);
	const value = quoted ? quoted[2] : line.replace(/#.*$/, "").trim();
	return value.replace(/(?<!\\)\$\{?([A-Za-z_]\w*)\}?/g, (_, key) => env[key] ?? "").replaceAll("\\$", "$") || undefined;
}

/** The time in what `stampOf` answers. */
const timeIn = (stamp) => Number(String(stamp).split(":")[1]);

/** Of projects that lie in two folders as they are, each one time. */
const onceEach = (all) => all.filter((one, n) => !all.slice(0, n).some(({ id, stamp }) => id === one.id && stamp === one.stamp));

/** When a project here was made, as its text says. */
async function madeIn(path) {
	const made = (text) => /"createdAt":\s*"([^"]*)"/.exec(text.slice(text.indexOf('"metadata"') >>> 0))?.[1];
	const file = await open(path);
	try {
		const { bytesRead, buffer } = await file.read(Buffer.alloc(HEAD), 0, HEAD, 0);
		return made(buffer.toString("utf8", 0, bytesRead)) ?? JSON.parse(await file.readFile("utf8")).metadata?.createdAt;
	} finally {
		await file.close();
	}
}

/**
 * What a list says of a project whose file is damaged: the name it had, and `damaged`, of when its latest whole version is,
 * or "" when there is none. Null while the file is young: then somebody writes or copies it.
 */
async function damagedOf(folder, summary, file) {
	if (isYoung(file)) return null;
	const whole = await wholeIn(folder);
	const { metadata = {} } = whole ? JSON.parse(whole.text.toString("utf8")) : (summary ?? {});
	const name = [summary?.metadata?.name, metadata.name].find((one) => typeof one === "string" && one.trim());
	return { damaged: whole?.at ?? "", name: name ?? "", ...(metadata.createdAt && { made: metadata.createdAt }), ...(metadata.duration > 0 && { seconds: Math.round(metadata.duration / 120) / 1000 }) };
}

/** What a list says of a project, out of the summary that the other editor keeps, or the beginning of its file. Null for one that is not whole now. */
async function aboutOf(folder, about) {
	const { size } = about;
	const { summary } = (await readFile(`${folder}/summary.json`, "utf8").then(JSON.parse).catch(() => null)) ?? {};
	const file = await open(`${folder}/project.json`);
	let head;
	try {
		const part = async (at, length) => {
			const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, at);
			return buffer.toString("utf8", 0, bytesRead);
		};
		// Half a file, as one that is being written or copied.
		if (!(await part(Math.max(0, size - 16), 16)).trimEnd().endsWith("}")) return damagedOf(folder, summary, about);
		head = await part(0, HEAD);
	} finally {
		await file.close();
	}
	if (!head.trimStart().startsWith("{")) return damagedOf(folder, summary, about);
	const from = head.indexOf('"metadata"');
	const inHead = (pattern) => (from < 0 ? undefined : pattern.exec(head.slice(from))?.[1]);
	// The summary is written a moment after the file: what the file itself says counts first.
	const named = inHead(/"name":\s*("(?:[^"\\]|\\.)*")/);
	const { name: before, duration: long, has3dScene } = summary?.metadata ?? {};
	const name = named ? JSON.parse(named) : before;
	const duration = Number(inHead(/"duration":\s*([\d.]+)/) ?? long);
	const made = inHead(/"createdAt":\s*"([^"]*)"/) ?? summary?.metadata?.createdAt;
	return { ...(made && { made }), name: typeof name === "string" && name.trim() ? name : basename(folder), ...(duration > 0 && { seconds: Math.round(duration / 120) / 1000 }), ...(has3dScene && { deep: true }) };
}

export class Older {
	#agents;
	#env;
	#home;
	#installed;
	#where = null;
	/** What is known of the file of a project there, by its path: `{ stamp, about, sum }`. */
	#known = new Map();
	/** What belongs to a project there beside its text, as it was read last, by its folder. */
	#rests = new Map();
	/** The folders of the projects that the last look found there. */
	#folders = new Set();
	/** What looks for it by itself, `near`, the promise of its end, whether it asked who runs, and when it looked through the folders last. */
	#near;
	#seeking = null;
	#asked = false;
	#searched = 0;
	/** One is brought in after the other: two presses on the same one make one project. */
	#line = Promise.resolve();
	/** The end of what `#takeDesk` does now. */
	#desk = Promise.resolve();

	/** `near` is `nearby` (older-near.js), or null for nobody who looks by themselves. */
	constructor(agents, { env = process.env, home = homedir(), program = installed, near = nearby } = {}) {
		this.#agents = agents;
		this.#env = env;
		this.#home = home;
		this.#installed = program;
		this.#near = near;
		for (const folder of this.#kept().used) agents.files?.use?.(folder);
	}

	get #root() {
		return this.#agents.rooms.root;
	}

	#kept() {
		const { folders, used, rules, desk, found, not } = read(`${this.#root}/${KEPT}`) ?? {};
		const texts = (list) => (Array.isArray(list) ? list.filter((one) => typeof one === "string") : []);
		return { folders: texts(folders), used: texts(used), rules: texts(rules), desk: texts(desk), found: texts(found), not: texts(not) };
	}

	/** Changes one of those lists. */
	#keep(name, change) {
		const kept = this.#kept();
		put(`${this.#root}/${KEPT}`, JSON.stringify({ ...kept, [name]: [...new Set(change(kept[name]))] }));
	}

	// Where they are

	/** What the folder `program` of the other editor itself says: `{ data, more }`, the folder with "projects" in it, and those with fonts, scripts and rules. */
	async #settingsOf(program) {
		const web = `${program}/apps/web`;
		const texts = await Promise.all(SETTINGS.map((name) => readFile(`${web}/${name}`, "utf8").catch(() => "")));
		const folder = (name) => {
			const value = this.#env[name] || texts.map((text) => settingIn(text, name, this.#env)).find(Boolean);
			return value && slashes(resolve(web, value));
		};
		return { data: folder("BOPENCUT_DATA") ?? `${program}/workspace`, more: [folder("AGENT_WORKSPACE") ?? `${program}/workspace`, folder("AGENT_PREFS")].filter(Boolean) };
	}

	/**
	 * What a folder that a person chose is: `{ program }`, `{ data }`, or `{ more }` for one that has only fonts, scripts or
	 * rules. Null for any other. One of the folders inside is meant as well.
	 */
	async #meant(path) {
		const at = slashes(resolve(path));
		if (await isFolder(`${at}/apps/web`)) return { program: at };
		const isProject = await isFile(`${at}/project.json`);
		for (const data of [at, ...(isProject ? [dirname(dirname(at))] : []), ...(basename(at).toLowerCase() === "projects" ? [dirname(at)] : []), `${at}/workspace`]) if (await isFolder(`${data}/projects`)) return { data };
		for (const name of ["fonts", "packs", "scripts", "PREFERENCES.md"]) if (await stat(`${at}/${name}`).catch(() => null)) return { more: at };
		return null;
	}

	/** The data folders of the other editor: `[{ data, more, chosen }]`, `chosen` the folder that the person named for it, or that was found by itself: it can be forgotten. And `others`, what they chose for fonts and scripts alone, and `gone`, what they chose and is not there now. */
	async #places() {
		const [out, seen, others, gone, beside] = [[], new Set([await placeOf(dirname(this.#root))]), [], [], []];
		const add = async ({ data, more = [] }, chosen) => {
			if (!(await isFolder(`${data}/projects`))) return false;
			const key = await placeOf(data);
			// The same by another name, as a program and its folder "workspace".
			if (seen.has(key)) return true;
			seen.add(key);
			out.push({ data: slashes(data), key, more, chosen });
			return true;
		};
		/** A data folder by itself: the program it lies in knows more, and its agents' files often lie beside it. */
		const alone = async (data) => {
			for (const program of [dirname(data), dirname(dirname(data))]) if (await isFolder(`${program}/apps/web`)) return { data, more: (await this.#settingsOf(program)).more };
			return { data, more: [this.#env.AGENT_WORKSPACE, this.#env.AGENT_PREFS, `${dirname(data)}/workspace`].filter((one) => one && isAbsolute(one)) };
		};
		for (const chosen of this.#kept().folders) {
			const meant = await this.#meant(chosen);
			if (meant?.more) others.push(chosen);
			// On a disk that is not there now, or deleted.
			else if (!meant || !(await add(meant.program ? await this.#settingsOf(meant.program) : await alone(meant.data), chosen))) gone.push(chosen);
		}
		if (this.#env.BOPENCUT_DATA && isAbsolute(this.#env.BOPENCUT_DATA)) await add(await alone(slashes(resolve(this.#env.BOPENCUT_DATA))));
		this.#where ??= this.#installed();
		for (const program of [this.#env.BOPCUT_DIR, join(this.#home, "bopcut"), await this.#where]) if (program && (await isFolder(`${program}/apps/web`))) await add(await this.#settingsOf(slashes(resolve(program))));
		for (const found of this.#kept().found) {
			// One that is not there now comes again by itself: nobody said that it has to be there.
			const meant = await this.#meant(found);
			if (meant?.more) beside.push(found);
			else if (meant) await add(meant.program ? await this.#settingsOf(meant.program) : await alone(meant.data), found);
		}
		for (const place of out) place.more = [...others, ...place.more, ...beside];
		return { places: out, others, gone };
	}

	/**
	 * Begins to look for it by itself: who runs now is asked once after the start, and with each look while none is known. The
	 * folders are looked through only then, and once, or when it was known before and went: somebody moved it. Answers whether
	 * somebody looks now. What is found is remembered, so it is known while that editor does not run too.
	 */
	#seek(isLost) {
		if (this.#seeking || !this.#near || (this.#asked && !isLost)) return !!this.#seeking;
		const wasKnown = this.#kept().found.length > 0;
		const isDue = isLost && (!this.#searched || (wasKnown && Date.now() - this.#searched > AGAIN));
		this.#asked = true;
		if (isDue) this.#searched = Date.now();
		const how = { data: this.#root, home: this.#home, port: Number(this.#env.BOPENCUT_PORT), isLost: isDue };
		this.#seeking = this.#near(how)
			.then(async (all) => {
				const { found, not } = this.#kept();
				const news = [];
				for (const path of all.map(slashes)) {
					// Its program knows where its data lies, when that is somewhere else.
					const at = basename(path).toLowerCase() === "workspace" && (await isFolder(`${dirname(path)}/apps/web`)) ? dirname(path) : path;
					const meant = await this.#meant(at);
					const data = meant?.program ? (await this.#settingsOf(meant.program)).data : meant?.data;
					if (!not.includes(at) && !found.includes(at) && (meant?.more || (data && (await isFolder(`${data}/projects`))))) news.push(at);
				}
				if (news.length) this.#keep("found", (before) => [...before, ...news]);
			})
			.catch(() => {})
			.finally(() => (this.#seeking = null));
		return true;
	}

	/** Remembers a folder that the person chose. */
	async choose(path) {
		const meant = await this.#meant(path);
		const own = await placeOf(dirname(this.#root));
		if (!meant || (meant.data && (await placeOf(meant.data)) === own)) throw new Refusal("call", "There are no projects of the older editor in this folder, and no fonts.");
		const chosen = meant.program ?? meant.data ?? meant.more;
		this.#keep("not", (all) => all.filter((one) => one !== slashes(chosen)));
		this.#keep("folders", (all) => [...all, slashes(chosen)]);
	}

	/** Forgets one. What came from it stays here. One that was found by itself is not found again. */
	forget(path) {
		if (this.#kept().found.includes(path)) {
			this.#keep("found", (all) => all.filter((one) => one !== path));
			this.#keep("not", (all) => [...all, path]);
		}
		this.#keep("folders", (all) => all.filter((one) => one !== path));
	}

	// Which there are

	/** The projects of this editor that came from there, by their name there: `Map(id → [{ id, from, at, made }])`, the latest first. `at` is when the original was written, `made` when the project was made. */
	async #here() {
		const out = new Map();
		// One with a longer name can't be opened here, so it is not here.
		const names = (await readdir(this.#root).catch(() => [])).filter((name) => ID.test(name) && name.length <= LONGEST_ID);
		const owners = await Promise.all(names.map(async (name) => ((await isFile(`${this.#root}/${name}/project.json`)) ? readFile(`${this.#root}/${name}/owner.json`, "utf8").then(JSON.parse).catch(() => null) : null)));
		for (const [n, id] of names.entries()) {
			const from = owners[n]?.from;
			// A second one that was made here of one that came has no time of an original, nor the name of one.
			if (from?.what !== "copy" || !from.of || (!from.stamp && !from.at && id !== from.of && !/-again(-\d+)?$/.test(id))) continue;
			// An original whose time lies in the future is as old as its copy: what is done there after that is later.
			const copied = from.when ?? (await stat(`${this.#root}/${id}/owner.json`).then(({ mtimeMs }) => mtimeMs, () => 0));
			const at = Math.min(from.stamp ? timeIn(from.stamp) : (from.at ?? copied), copied);
			// One that was copied before that was written down says it in its own text.
			const made = from.created ?? (await this.#madeAt(`${this.#root}/${id}/project.json`).catch(() => undefined));
			out.set(from.of, [...(out.get(from.of) ?? []), { id, from, at, made }]);
		}
		for (const all of out.values()) all.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
		return out;
	}

	/** `madeIn`, read again when the file is another. */
	async #madeAt(path) {
		const stamp = stampOf(await stat(path));
		if (this.#known.get(path)?.stamp !== stamp) this.#known.set(path, { stamp, made: await madeIn(path) });
		return this.#known.get(path).made;
	}

	/** Those of `here` that are as the project `one` there is now. Its file is read only when its time is another. */
	async #sameAs(here, { path, stamp }) {
		const same = here.filter(({ from }) => from.stamp === stamp);
		if (same.length || !here.length) return same;
		const known = this.#known.get(path) ?? {};
		if (known.stamp !== stamp || !known.sum) this.#known.set(path, { ...(known.stamp === stamp && known), stamp, sum: hashOf(await readFile(path)) });
		const { sum } = this.#known.get(path);
		return here.filter(({ from }) => from.sum === sum);
	}

	/** Whether the script, the brief and the words there are what came along. */
	async #hasRest({ id, folder, place }, { rest, folder: was }) {
		if (!rest || was !== place.key) return true;
		const [script, brief] = await Promise.all([scriptIn(place.data, id, place.more), briefIn(place.data, id, place.more)]);
		const now = await restIn(folder, script, brief, [rest, this.#rests.get(folder)]);
		this.#rests.set(folder, now);
		return now.texts === rest.texts && now.words === rest.words;
	}

	/**
	 * Which project here is the project `one` there, `{ id, from }`, or null, and whether there is a newer one there. Two
	 * folders can have a project of one name: they are two, unless one lies in both, or the folder it came from has it no
	 * more and both were made at the same moment. One that is another but not later is no newer one. `isSure` is false when it
	 * was copied before its folder was written down and there is more than one it may be from: it is never replaced then.
	 */
	async #standing(one, here, all) {
		const known = here.get(one.id) ?? [];
		const same = await this.#sameAs(known, one);
		for (const each of same) if (await this.#hasRest(one, each.from)) return { mine: each, newer: false };
		if (same.length) return { mine: same[0], newer: one.damaged === undefined };
		const [mine = null] = known.filter(({ from, made }) => {
			if (made && one.made && made !== one.made) return false;
			if (!from.folder || from.folder === one.place.key) return true;
			return !!made && !!one.made && !all.some(({ id, place }) => id === one.id && place.key === from.folder);
		});
		const isSure = !!mine?.from.folder || onceEach(all).filter(({ id }) => id === one.id).length === 1;
		// What is left of a damaged one is never newer than the one that is here. A whole one is newer than what was left of it,
		// also when it was put back as it was long ago.
		return { mine, newer: !!mine && one.damaged === undefined && (!!mine.from.damaged || timeIn(one.stamp) > mine.at), isSure };
	}

	/** Every project there, the one changed last first: `[{ id, place, folder, path, stamp, changed, … }]`. */
	async #all(places) {
		const out = [];
		for (const place of places) {
			const ids = (await readdir(`${place.data}/projects`, { withFileTypes: true }).catch(() => [])).filter((one) => isPlace(one) && ID.test(one.name)).map(({ name }) => name);
			const away = new Set(read(`${place.data}/archived-projects.json`)?.ids ?? []);
			await Promise.all(
				ids.map(async (id) => {
					const folder = `${place.data}/projects/${id}`;
					const path = `${folder}/project.json`;
					try {
						const file = await stat(path);
						// One that is this editor's own.
						if (!file.isFile() || (await isFile(`${folder}/owner.json`))) return;
						const stamp = stampOf(file);
						let known = this.#known.get(path);
						if (known?.stamp !== stamp || known.about === undefined) {
							known = { ...(known?.stamp === stamp && known), stamp, about: await aboutOf(folder, file) };
							this.#known.set(path, known);
						}
						// A young file that is not whole is looked at again.
						if (!known.about) return void this.#known.delete(path);
						const { damaged } = known.about;
						out.push({ id, place, folder, path, stamp, changed: damaged || file.mtime.toISOString(), away: away.has(id), ...known.about });
					} catch {
						// It is being written or taken away right now: the next look sees it.
					}
				}),
			);
		}
		return out.sort((a, b) => (a.changed < b.changed ? 1 : a.changed > b.changed ? -1 : a.folder < b.folder ? -1 : 1));
	}

	/**
	 * What the first page shows: `{ folders, others, gone, projects, newer }`. `projects` are those that are not here,
	 * `[{ id, folder, name, changed, seconds, deep, damaged }]`, the one changed last first, and `archived` the same of those
	 * that the person put away there, when there are any. `damaged` is there when the file of one is: of when its latest
	 * version is, which comes then (`changed` says so too), or "" when there is none and nothing can come. `newer` has those here that changed there
	 * since, by their id here: `{ of, edited }`, `of` its folder there, `edited` when somebody changed it here too.
	 * `seeking` is true while that editor is looked for: with `waits` the answer comes after that, and nobody looks again.
	 */
	async look({ waits = false } = {}) {
		if (waits) await this.#seeking;
		const { places, others, gone } = await this.#places();
		const seeking = !waits && this.#seek(!places.length);
		const all = await this.#all(places);
		this.#folders = new Set(all.map(({ folder }) => folder));
		const here = all.length ? await this.#here() : new Map();
		const shown = onceEach(all);
		const standings = await Promise.all(shown.map((one) => (here.has(one.id) ? this.#standing(one, here, all).catch(() => ({ mine: here.get(one.id)[0], newer: false })) : {})));
		const [projects, archived, newer] = [[], [], {}];
		for (const [n, one] of shown.entries()) {
			const { mine, newer: isNewer, isSure = true } = standings[n];
			if (!mine) {
				const { place: _, path: _path, stamp: _stamp, made: _made, away, ...about } = one;
				(away ? archived : projects).push(about);
			} else if (isNewer) newer[mine.id] ??= { of: one.folder, edited: !isSure || (await isEdited(`${this.#root}/${mine.id}`, mine.from).catch(() => true)) };
		}
		return { folders: places.map(({ data, chosen }) => ({ path: data, ...(chosen && { chosen }), projects: all.filter(({ place }) => place.data === data).length })), others, gone, projects, newer, ...(archived.length && { archived }), ...(seeking && { seeking }) };
	}

	/** The small picture of the project in `folder` there, as bytes, or null. */
	async picture(folder) {
		// Only where the last look saw a project: the page asks for one after the other.
		return this.#folders.has(folder) ? thumbnailIn(folder) : null;
	}

	// Bringing one in

	/**
	 * Brings in the project `asked`, its folder there or its id, which has to be the only one. One that is here already is answered and nothing is made:
	 * with `newer` the one there takes its place when nobody edited it here, which keeps what it was as an earlier version
	 * (`label`), and comes in beside it otherwise. Answers `{ id, name, made, newer, missing, fonts, unknown, wanted }`:
	 * `made` is false, "new", "over" or "beside", `newer` says that there is a newer one there still, and `missing`, `fonts`
	 * and `unknown` are names of files, fonts and effects that are not here.
	 */
	take(asked, how = {}) {
		const turn = this.#line.then(() => this.#take(asked, how));
		this.#line = turn.catch(() => {});
		return turn.catch((error) => {
			// It is written there now, and Windows lets nobody in meanwhile. What goes wrong in a folder of this editor is another thing.
			if (!["ENOENT", "EBUSY", "EPERM", "EACCES"].includes(error?.code) || slashes(String(error.path ?? "")).startsWith(slashes(resolve(this.#root)))) throw error;
			throw new Refusal("again", "This project is being changed in the older editor right now. Try again in a moment.");
		});
	}

	async #take(asked, { newer = false, label = "Before the newer one of the older editor" }) {
		let { places } = await this.#places();
		if (!places.length && this.#seek(true)) {
			await this.#seeking;
			({ places } = await this.#places());
		}
		const all = await this.#all(places);
		const here = await this.#here();
		const isPath = /[\\/]/.test(asked);
		const key = isPath && (await placeOf(asked));
		const found = isPath ? [] : onceEach(all).filter(({ id }) => id === asked);
		// A folder that two places lead to, by a link in one of them, is one project.
		if (isPath) for (const one of all) if (!found.length && (await placeOf(one.folder)) === key) found.push(one);
		if (found.length > 1) throw new Refusal("call", `There are ${found.length} projects "${asked}" in the older editor. Name one by its folder: ${found.map(({ folder }) => JSON.stringify(folder)).join(", ")}.`);
		const [one] = found;
		if (!one) {
			// It is gone there, and may be here.
			const id = isPath ? basename(key) : asked;
			const mine = (here.get(id) ?? []).find(({ from }) => !isPath || !from.folder || `${from.folder}/projects/${id}` === key);
			if (mine) return { id: mine.id, made: false };
			throw new Refusal("gone", places.length ? `There is no project "${asked}" in the older editor.` : "The folder of the older editor is not known. The person chooses it under Setup, on the first page.");
		}
		const { id, folder } = one;
		if (one.damaged === "") throw new Refusal("call", "The file of this project is damaged in the older editor, and there is no earlier version of it.");
		const { data, more } = one.place;
		const { mine, newer: isNewer, isSure = true } = await this.#standing(one, here, all);
		if (mine && !(newer && isNewer)) return { id: mine.id, made: false, ...(isNewer && { newer: true }) };
		const { rooms, files, makeHost } = this.#agents;
		const root = this.#root;
		const came = await examine({
			data, id, root, makeHost, isAlive: true,
			fonts: await fontsIn(data, more),
			has: (...font) => this.#agents.hasFont(...font),
			script: await scriptIn(data, id, more),
			brief: await briefIn(data, id, more),
		});
		// It begins and ends as a whole one does, so the list did not say it. Nobody agreed to an earlier version yet.
		if (came.damaged !== null && one.damaged === undefined) {
			const known = this.#known.get(one.path);
			this.#known.set(one.path, { ...known, about: { ...known.about, damaged: came.damaged } });
			if (mine) throw new Refusal("call", "The newer one is damaged in the older editor. The one here stays as it is.");
			if (came.damaged) throw new Refusal("call", `The file of this project is damaged in the older editor. Try again, and its version of ${timeOf(came.damaged)} comes.`);
		}
		const facts = async (path, file) => {
			const isKnown = KNOWN.test(path) && (file.kind === "image" ? file.width && file.height : file.kind === "audio" && file.duration);
			if (isKnown) return { bytes: file.bytes };
			// One that can't be read was no better there: it comes with what the other editor knew of it.
			return files.facts(path).then((said) => ({ ...said, unread: undefined }), (error) => {
				if (error?.name !== "Refusal") throw error;
				return { bytes: file.bytes };
			});
		};
		const copy = async (how) => {
			try {
				return await takeOver(came, { root, facts, how: "link", ...how });
			} catch (error) {
				if (error?.kind !== "drive") throw error;
				// On another disk they are played where they are.
				const own = `${folder}/media`;
				this.#keep("used", (used) => [...used, own]);
				files.use(own);
				return takeOver(came, { root, facts, how: "use", ...how });
			}
		};
		let made = null;
		let as = null;
		if (!mine) {
			as = await copy({ as: await this.#free(shortOf(id)) });
			made = "new";
		} else {
			const isMine = async (folder) => !(await isEdited(folder, mine.from));
			if (isSure && (await isMine(`${root}/${mine.id}`))) {
				// What is being copied into it now would be copied for nothing.
				await this.#agents.elsewhere?.stop(mine.id);
				const { versions } = this.#agents;
				const [last] = versions.list(mine.id);
				const kept = await this.#agents.keepVersion(mine.id, { label });
				// What it is now has a name that the person gave it there.
				if (!kept.made && last?.kind === "saved" && last.label) versions.change(mine.id, last.id, () => ({ label: last.label }));
				as = await rooms.within(mine.id, async (folder) => ((await isMine(folder)) ? copy({ as: mine.id, over: true }) : null), "The newer one of the older editor took the place of this project.");
				if (as) this.#tell(mine.id);
				made = as && "over";
			}
			if (!as) {
				as = await copy({ as: await this.#free(`${id.slice(0, 70)}-again`), again: true });
				made = "beside";
			}
		}
		const rules = await this.#takeRules(data, more);
		const desk = await this.#takeDesk(data, more, (await rooms.list()).length === 1);
		if (came.wanted.length) this.#agents.fetchFonts(as.id, came.wanted);
		return { id: as.id, name: as.name, made, ...(came.damaged && { damaged: came.damaged }), missing: came.lost.filter((file) => !as.still.includes(file.id)).map(({ name }) => name), fonts: came.unfound, unknown: came.unknown, wanted: came.wanted.length > 0, ...(rules && { rules }), ...(desk && { desk }) };
	}

	/** A name that no project here has. */
	async #free(wanted) {
		const all = new Set((await readdir(this.#root)).map((name) => name.toLowerCase()));
		let id = wanted;
		for (let n = 2; all.has(id.toLowerCase()); n += 1) id = `${wanted}-${n}`;
		return id;
	}

	/** Who has it open loads its text by itself, and then asks for its files again. */
	#tell(id) {
		const tell = () => {
			for (const e of ["files", "versions", "script", "brief"]) this.#agents.rooms.tell(id, { e });
		};
		setTimeout(tell, 2000).unref();
	}

	/**
	 * The person's styles and templates and the packs there come along too, each once. A large pack is copied while the
	 * project is open already. `isFirst` when no other project is here. Answers the names of what came in the meantime, or null.
	 */
	#takeDesk(data, more, isFirst) {
		const { outside, templates, makeHost } = this.#agents;
		if (!templates) return null;
		const folders = [...new Set([data, `${data}/workspace`, ...more].map(slashes))];
		const how = { root: this.#root, outside, templates, makeHost, isFirst, before: (sum) => this.#kept().desk.includes(sum), done: (sums) => this.#keep("desk", (all) => [...all, ...sums]) };
		// What goes wrong here keeps no project back, and is tried again with the next one.
		this.#desk = this.#desk.then(() => takeDesk(folders, how)).catch((error) => void console.warn(`Styles and packs of the older editor: ${error.message}`));
		const some = (came) => (came && (came.styles.length || came.templates.length || came.packs.length) ? came : null);
		let timer;
		const late = new Promise((done) => (timer = setTimeout(done, DESK, null)));
		return Promise.race([this.#desk.then(some), late]).finally(() => clearTimeout(timer));
	}

	/** Waits until nothing is copied any more. */
	idle() {
		return Promise.all([this.#line, this.#desk]);
	}

	/** What the person wrote for agents there becomes rules here, each text once. Answers why one did not, or "". */
	async #takeRules(data, more) {
		const { wants, makeHost, outside } = this.#agents;
		if (!wants.of("habits.take_over").size) return "";
		const before = this.#kept().rules;
		const texts = (await preferencesIn(data, more)).map((one) => ({ ...one, sum: hashOf(one.text).slice(0, 16) })).filter(({ sum }) => !before.includes(sum));
		if (!texts.length) return "";
		const said = await takePreferences(texts, { makeHost, outside });
		this.#keep("rules", (all) => [...all, ...texts.map(({ sum }) => sum)]);
		return said.map(({ why }) => why).filter(Boolean).join(" ");
	}
}
