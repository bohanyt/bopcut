// Packs: folders of skills, text styles, templates, fonts and sounds that somebody made and a person put beside the
// projects. Nothing in one is run, no link is followed, and nothing here changes one.
//
//   <root>/packs/<id>/pack.json             {"name":"Short form"}, and "description", "version", "author", "license",
//                                           "homepage", "retired" (names of skills that are only counted)
//     skills/<skill>/SKILL.md               a text for an agent, with "name" and "description" at its head
//     presets/<any>.json                    {"name","style":{…},"animation"?:{"in","out"}}: listed as "<id>: <name>"
//     templates/<name>.bopcut-template.json a file of .library/templates (outside.js): listed as "<id>:<name>"
//     templates/files/<sha><ending>         what those play, as in .library/templates/files (templates.js)
//     fonts/<any>.ttf, .otf, .woff, .woff2
//     sfx/, music/                          MP3, WAV, M4A, Ogg, FLAC, AAC and Opus, in folders too
//
// The folders are looked through again when that was done more than two seconds ago, and at once for who asks for the
// packs themselves: 20 packs of 100 files take about 90 ms on a laptop with Windows. A file is read again only when it is
// another one. Whatever is wrong with a pack is said in a line and never keeps anything else back.

import { lstatSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { kindOf } from "./files.js";
import { fontOf } from "./font-file.js";
import { line, shown } from "./names.js";
import { aboutOf, LARGEST_TEMPLATE } from "./outside.js";
import { isFile, MOST, namedIn } from "./templates.js";

const ID = /^[A-Za-z0-9._-]{1,64}$/;
const MOST_PACKS = 100;
/** So much is looked at in a pack, folders and what is none of its parts among it, and in all of them together. */
const MOST_FILES = 500;
const MOST_TOGETHER = 5000;
/** A look at the packs counts for so many milliseconds, and for so many when a page asks what its lists show. */
const LASTS = 2000;
const LASTS_FOR_PAGE = 250;
const DEEP = 6;
/** So many of all packs are given with a message, and so large one style is. */
const MOST_STYLES = 100;
const LARGEST_STYLE = 4096;
const MOST_TEMPLATES = 300;
const KB = 1024;
/** So much is read and unpacked of the fonts of all packs. */
const FONTS_TOGETHER = 256 * KB * KB;
/** What a file of a pack is, by its path, and how large it can be. Any other is only named. */
const RULES = [
	[/^pack\.json$/, "about", 256 * KB],
	[/^(readme|license)(\.(md|txt))?$/i, "paper", Infinity],
	[/^skills\/[^/]+\/SKILL\.md$/, "skill", 64 * KB],
	[/^presets\/[^/]+\.json$/i, "style", 256 * KB],
	[/^templates\/[^/]+\.bopcut-template\.json$/, "template", LARGEST_TEMPLATE],
	[/^templates\/files\/[0-9a-f]{64}\.[a-z0-9]{1,6}$/, "part", 50 * KB * KB],
	[/^fonts\/[^/]+\.(ttf|otf|woff2?)$/i, "font", 50 * KB * KB],
	[/^sfx\/.+\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i, "effect", 50 * KB * KB],
	[/^music\/.+\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i, "music", 50 * KB * KB],
];
const ENDING = ".bopcut-template.json";
/** What the template of a pack is asked for by. */
const keyOf = (id, path) => `${id}:${path.slice("templates/".length, -ENDING.length)}`;
const FOLDERS = ["skills", "presets", "templates", "fonts", "sfx", "music"];

const stampOf = ({ size, mtimeMs, ctimeMs }) => `${size} ${mtimeMs} ${ctimeMs}`;
/** The names in a folder, by the alphabet. Of one with more than `most` only a few more are read. */
function namesIn(folder, most) {
	const [all, names] = [opendirSync(folder), []];
	try {
		for (let one = all.readSync(); one && names.length <= most; one = all.readSync()) names.push(one.name);
	} finally {
		all.closeSync();
	}
	return names.sort();
}
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** The first few of a list, and how many more there are. */
const few = (list, most, mark = ", ") => [...list.slice(0, most), ...(list.length > most ? [`${list.length - most} more`] : [])].join(mark);

function textIn(path) {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
	} catch (error) {
		throw Error(error instanceof TypeError ? "is no text" : "can't be read");
	}
}

function jsonIn(path) {
	let value;
	const text = textIn(path);
	try {
		value = JSON.parse(text);
	} catch {
		throw Error("is not JSON");
	}
	if (!isObject(value)) throw Error("is JSON, but no object {…}");
	return value;
}

/** The text style in a file: `{ name, look }`, `look` with the names of settings that a saved style has. Throws why it is none. */
export const styleIn = (path) => READ.style(path);

/** What is taken from a file of each kind. One that can't be used throws why. */
const READ = {
	about(path) {
		const all = jsonIn(path);
		const name = line(all.name, 80);
		if (!name) throw Error('has no "name"');
		const more = Object.fromEntries([["description", 300], ["version", 40], ["author", 80], ["license", 80], ["homepage", 200]].map(([key, most]) => [key, line(all[key], most)]));
		return { name, ...more, retired: Array.isArray(all.retired) ? all.retired.map((one) => line(one, 80)).filter(Boolean) : [] };
	},
	skill(path) {
		const text = textIn(path).replaceAll("\r", "");
		const [, head, rest] = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text) ?? [, "", text];
		const said = new Map();
		let last;
		for (const row of head.split("\n")) {
			const [, key, value] = /^([\w-]+):[ \t]*(.*)$/.exec(row) ?? [];
			if (key) said.set((last = key.toLowerCase()), /^[>|][+-]?$/.test(value) ? "" : value.replace(/^(["'])(.*)\1$/, "$2"));
			// A value that goes on below its key.
			else if (last && /^\s+\S/.test(row)) said.set(last, `${said.get(last)} ${row.trim()}`);
		}
		const first = rest.replace(/^#.*$/gm, "").split(/\n\s*\n/).find((part) => part.trim());
		return { name: line(said.get("name"), 80), about: line(said.get("description"), 300) || line(first, 300), text: shown(rest).replace(/[^\P{Cc}\n\t]/gu, "").trim() };
	},
	style(path) {
		const { name, style, animation } = jsonIn(path);
		if (!line(name, 80)) throw Error('has no "name"');
		if (!isObject(style)) throw Error('has no "style" with settings');
		const look = Object.entries(style).filter(([key, value]) => /^[A-Za-z][\w.]{0,60}$/.test(key) && ["number", "string", "boolean"].includes(typeof value));
		for (const [side, one] of Object.entries(isObject(animation) ? animation : {})) {
			if (side !== "in" && side !== "out") continue;
			const type = isObject(one) ? one.type : one;
			if (typeof type === "string") look.push([`animation.${side}`, type]);
			if (one?.duration > 0) look.push([`animation.${side}Duration`, Number(one.duration)]);
		}
		if (JSON.stringify(look).length > LARGEST_STYLE) throw Error("has more settings than a style can have");
		return { name: line(name, 200), look: Object.fromEntries(look) };
	},
	template(path) {
		const { files = {}, ...plain } = jsonIn(path);
		if (!isObject(plain.project)) throw Error('has no "project": another version of the editor made it. Place it there, and save it here with text.save_template');
		const of = isObject(files) ? files : {};
		const lost = [...namedIn(plain).ids].find((id) => !Object.hasOwn(of, id));
		if (lost !== undefined) throw Error(`plays "${line(lost, 60)}", which its "files" does not name`);
		if (Object.keys(of).length > MOST) throw Error(`plays more than ${MOST} files`);
		const parts = Object.entries(of).map(([id, one]) => {
			if (!isFile(one) || !kindOf(`a${one.ending}`)) throw Error(`says of the file "${line(id, 60)}" nothing that can be used`);
			return `templates/files/${one.sha}${one.ending}`;
		});
		return { about: aboutOf("", plain), parts };
	},
	font(path, kept) {
		try {
			const { family, weight, italic } = fontOf(readFileSync(path), (size) => {
				kept.opened = size;
			});
			if (line(family, 80)) return { family: line(family, 80), weight, italic };
		} catch {
			// Told below.
		}
		throw Error("is no font that can be read");
	},
};

export class Packs {
	/** What was taken from each file, as long as it is the same one: `{ stamp, value, why, opened }` by its path. */
	#kept = new Map();
	#now = null;
	/** When that look was over. */
	#at = 0;
	#stamps = "";
	/** Goes up when a file in the packs is another one: what was found in them before may not be right any more. */
	#mark = 0;

	/** `root` is the folder of the projects, `lasts` how many milliseconds a look counts. */
	constructor({ root, lasts = LASTS }) {
		this.lasts = lasts;
		this.folder = `${root.replace(/[\\/]+$/, "")}/packs`;
	}

	/** All packs as they were at most `age` milliseconds ago, `{ packs, problems: [{ id, why }] }`. */
	read(age = this.lasts) {
		if (this.#now && performance.now() - this.#at < age) return this.#now;
		const now = { packs: [], problems: [], looked: 0, opened: 0, styles: 0, templates: 0, stamps: [], seen: new Map() };
		for (const [i, id] of this.#ids(now).entries()) {
			try {
				if (i >= MOST_PACKS) throw Error(`${MOST_PACKS} packs are the most`);
				now.packs.push(this.#pack(id, now));
			} catch (error) {
				now.problems.push({ id: line(id, 64), why: error.message });
			}
		}
		this.#kept = now.seen;
		const stamps = now.stamps.join("\n");
		if (stamps !== this.#stamps) [this.#stamps, this.#mark] = [stamps, this.#mark + 1];
		[this.#now, this.#at] = [now, performance.now()];
		return now;
	}

	/** For a page that asks for its lists: a person may just have put a pack there. */
	readForPage() {
		return this.read(Math.min(LASTS_FOR_PAGE, this.lasts));
	}

	/**
	 * Where this file of a pack is, asked just before it is opened: null when it is another one than the look found, or
	 * a folder above it leads out of the packs by now.
	 */
	still({ path, stamp }) {
		try {
			const [about, real] = [lstatSync(path), realpathSync(path)];
			return about.isFile() && stampOf(about) === stamp && real.startsWith(realpathSync(this.folder) + sep) ? real : null;
		} catch {
			return null;
		}
	}

	get mark() {
		this.read();
		return this.#mark;
	}

	#ids(now) {
		const about = lstatSync(this.folder, { throwIfNoEntry: false });
		// A project that somebody called "packs" is none.
		if (!about || lstatSync(`${this.folder}/owner.json`, { throwIfNoEntry: false })) return [];
		if (!about.isDirectory()) {
			now.problems.push({ id: "packs", why: "is a link or a file, and has to be a folder" });
			return [];
		}
		try {
			return namesIn(this.folder, 10 * MOST_PACKS).filter((id) => !id.startsWith("."));
		} catch {
			now.problems.push({ id: "packs", why: "can't be read" });
			return [];
		}
	}

	#pack(id, now) {
		const home = `${this.folder}/${id}`;
		const about = lstatSync(home, { throwIfNoEntry: false });
		if (about?.isSymbolicLink()) throw Error("is a link: copy the folder itself here");
		if (!about?.isDirectory()) throw Error("is no folder");
		// "own:" is the person's.
		if (!ID.test(id) || /^\.+$|^own$/i.test(id)) throw Error('can\'t be called so: letters, digits, ".", "_" and "-", up to 64, and not "own"');
		const pack = { id, skills: [], styles: [], templates: [], broken: new Map(), fonts: [], effect: [], music: [], ignored: [] };
		const found = [];
		this.#walk(home, "", 0, { found, ignored: pack.ignored, looked: 0 }, now);
		const of = (what) => found.filter((one) => one.what === what);
		const [json] = of("about");
		if (!json) throw Error(pack.ignored.some(({ path }) => path === "pack.json") ? `has a pack.json that ${pack.ignored.find(({ path }) => path === "pack.json").why}` : "has no pack.json");
		const use = (one, take) => {
			const { value, why } = this.#read(one, now);
			try {
				if (why) throw Error(why);
				take(value);
			} catch (error) {
				pack.ignored.push({ path: one.path, why: error.message });
				return error.message;
			}
		};
		const bad = use(json, (value) => Object.assign(pack, value));
		if (bad) throw Error(`has a pack.json that ${bad}`);
		for (const one of of("skill")) use(one, (value) => pack.skills.push({ ...value, folder: line(one.path.split("/")[1], 80) }));
		for (const one of of("style"))
			use(one, ({ name, look }) => {
				const whole = `${id}: ${name}`;
				if ([...whole].length > 80) throw Error("has a name that is too long: 80 characters with the pack's");
				if (pack.styles.some((other) => other.name === whole)) throw Error(`has the name "${name}", as another one`);
				if ((now.styles += 1) > MOST_STYLES) throw Error(`is over the ${MOST_STYLES} styles that packs have together`);
				pack.styles.push({ name: whole, look });
			});
		const parts = new Map(of("part").map(({ path, full, stamp }) => [path, { path: full, stamp }]));
		for (const one of of("template")) {
			const key = keyOf(id, one.path);
			use(one, ({ about, parts: wanted }) => {
				if (!wanted.every((path) => parts.has(path))) throw Error("plays a file that is not in templates/files");
				if ((now.templates += 1) > MOST_TEMPLATES) throw Error(`is over the ${MOST_TEMPLATES} templates that packs have together`);
				pack.templates.push({ ...about, id: key, name: about.name || line(key, 100), pack: pack.name, from: { path: one.full, stamp: one.stamp }, parts: wanted.map((path) => parts.get(path)) });
			});
		}
		// Who asks for one of these hears why.
		for (const { path, why } of pack.ignored) if (path.startsWith("templates/") && path.endsWith(ENDING)) pack.broken.set(keyOf(id, path), why);
		for (const one of of("font")) {
			if (now.opened + one.size > FONTS_TOGETHER) {
				pack.ignored.push({ path: one.path, why: `is over the ${FONTS_TOGETHER / KB / KB} MB that the fonts of packs have together` });
				continue;
			}
			use(one, (value) => pack.fonts.push({ ...value, id: `pack~${id}~${one.path.slice(6)}`, stamp: one.stamp, pack: pack.name, path: one.full }));
			// A damaged one took as long.
			now.opened += Math.max(one.size, now.seen.get(one.full).opened ?? 0);
		}
		for (const kind of ["effect", "music"]) for (const { path, full, stamp } of of(kind)) pack[kind].push({ inside: path.slice(path.indexOf("/") + 1), pack: pack.name, id, path: full, stamp });
		now.stamps.push(...found.map(({ full, stamp }) => `${full} ${stamp}`));
		return pack;
	}

	/** Every file of a pack, by the rules above. */
	#walk(home, inside, deep, pack, now) {
		const { found, ignored } = pack;
		let entries;
		try {
			entries = namesIn(`${home}/${inside}`, MOST_FILES - pack.looked);
		} catch {
			throw Error("can't be read");
		}
		pack.looked += entries.length;
		now.looked += entries.length;
		if (pack.looked > MOST_FILES) throw Error(`has more than ${MOST_FILES} files and folders`);
		if (now.looked > MOST_TOGETHER) throw Error(`is over the ${MOST_TOGETHER} files and folders that packs have together`);
		for (const name of entries) {
			const path = `${inside}${name}`;
			const full = `${home}/${path}`;
			const about = lstatSync(full, { throwIfNoEntry: false });
			if (!about) continue;
			// Its name is told, and is what a sound or a template is asked for by.
			if (shown(name) !== name || /[\p{Cc}\u2028\u2029]/u.test(name)) {
				ignored.push({ path, why: "has letters in its name that nobody can see" });
				continue;
			}
			if (about.isDirectory()) {
				if (inside ? deep < DEEP && !name.startsWith(".") : FOLDERS.includes(name)) this.#walk(home, `${path}/`, deep + 1, pack, now);
				else ignored.push({ path, why: "is no folder that a pack has" });
				continue;
			}
			const [, what, most] = RULES.find(([rule]) => rule.test(path)) ?? [];
			const why = about.isSymbolicLink() ? "is a link" : !about.isFile() || !what ? "is no file that a pack has" : about.size > most ? `is larger than ${most >= KB * KB ? `${most / KB / KB} MB` : `${most / KB} kB`}` : null;
			if (why) ignored.push({ path, why });
			else found.push({ path, full, what, size: about.size, stamp: stampOf(about) });
		}
	}

	#read({ full, what, stamp }, now) {
		let one = this.#kept.get(full);
		if (one?.stamp !== stamp) {
			one = { stamp };
			try {
				one.value = READ[what](full, one);
			} catch (error) {
				one.why = error.message;
			}
		}
		now.seen.set(full, one);
		return one;
	}

	/**
	 * What a message about texts gets: `{ styles: { "ID: NAME": look }, fonts: { FAMILY: the pack's name } }`, or null
	 * when the packs have neither. It travels with the call, so a look is `{}` unless `isWanted(name)`.
	 */
	forTexts(isWanted = () => true) {
		const styles = this.read().packs.flatMap((pack) => pack.styles.map(({ name, look }) => [name, isWanted(name) ? look : {}]));
		const fonts = this.fonts().map(({ family, pack }) => [family, pack]);
		return styles.length || fonts.length ? { styles: Object.fromEntries(styles), fonts: Object.fromEntries(fonts) } : null;
	}

	/** The templates for the list, as those of the person (outside.js), with the "pack" they are from. */
	templates() {
		return this.read().packs.flatMap((pack) => pack.templates.map(({ from: _, parts: _parts, ...one }) => one));
	}

	/** One of them whole, as "ID:NAME": `{ template, folder, pack }` with the folder of its files, `{ why }`, or null for none. */
	template(key) {
		const found = this.#template(key);
		if (found?.template) return found;
		// What the last look did not have, or found wrong, can be right by now.
		this.read(0);
		return this.#template(key);
	}

	#template(key) {
		const pack = this.read().packs.find(({ id }) => key.startsWith(`${id}:`));
		if (!pack) return null;
		const named = `The template "${line(key, 100)}" of the pack "${pack.name}"`;
		const why = pack.broken.get(key);
		if (why) return { why: `${named} ${why}.` };
		const one = pack.templates.find(({ id }) => id === key);
		if (!one) return null;
		const file = this.still(one.from);
		if (!file || !one.parts.every((part) => this.still(part))) return { why: `${named} is being changed. Send this again.` };
		return { template: jsonIn(file), folder: `${this.folder}/${pack.id}/templates/files`, pack: pack.name };
	}

	/** Every font: `{ id, family, weight, italic, stamp, pack, path }`. A family that two packs have is the first one's. */
	fonts() {
		const first = new Map();
		const all = this.read().packs.flatMap((pack) => pack.fonts.map((font) => [pack.id, font]));
		for (const [id, { family }] of all) if (!first.has(family.toLowerCase())) first.set(family.toLowerCase(), id);
		return all.filter(([id, { family }]) => first.get(family.toLowerCase()) === id).map(([, font]) => font);
	}

	/** The sounds of a kind ("effect" or "music"): `{ id, inside, pack, path, stamp }`. */
	sounds(kind) {
		return this.read().packs.flatMap((pack) => pack[kind]);
	}

	/** What an agent hears: the packs with what is in them, or the text of the skill "ID:SKILL". `{ text }` or `{ why }`. */
	told(skill) {
		const { packs, problems } = this.read(0);
		if (skill !== undefined) return this.#skill(packs, String(skill).trim());
		const rows = packs.map((pack) => {
			const counted = (count, one) => (count ? [`${count} ${one}${count > 1 ? "s" : ""}`] : []);
			const by = [pack.version, pack.author && `by ${pack.author}`, pack.license].filter(Boolean).join(", ");
			const gone = pack.skills.filter((one) => isRetired(pack, one)).length;
			return [
				`${pack.id}: "${pack.name}"${by && ` (${by})`}${pack.description && `. ${pack.description}`}`,
				...pack.skills.filter((one) => !isRetired(pack, one)).map(({ folder, name, about }) => `  skill ${pack.id}:${folder}${name && name !== folder ? ` "${name}"` : ""}${about && `: ${about}`}`),
				...(pack.styles.length ? [`  styles: ${few(pack.styles.map(({ name }) => name), 20)}`] : []),
				...(pack.templates.length ? [`  templates: ${few(pack.templates.map(({ id }) => id), 20)}`] : []),
				...(pack.fonts.length ? [`  fonts: ${few([...new Set(pack.fonts.map(({ family }) => family))], 20)}`] : []),
				...(pack.effect.length + pack.music.length ? [`  sounds: ${[...counted(pack.effect.length, "effect"), ...counted(pack.music.length, "song")].join(", ")}`] : []),
				...(gone ? [`  ${counted(gone, "retired skill")}`] : []),
				...(pack.ignored.length ? [`  ignored: ${few(pack.ignored.map(({ path, why }) => `${line(path, 100)} ${why}`), 8, "; ")}`] : []),
			].join("\n");
		});
		const bad = problems.map(({ id, why }) => `not used: ${id} ${why}`);
		return { text: [...rows, ...(bad.length ? [few(bad, 20, "\n")] : [])].join("\n") };
	}

	#skill(packs, wanted) {
		const [id, name = ""] = [wanted.slice(0, wanted.indexOf(":")), wanted.slice(wanted.indexOf(":") + 1).trim().toLowerCase()];
		const pack = wanted.includes(":") ? packs.find((one) => one.id === id) : undefined;
		const one = pack?.skills.find(({ folder }) => folder.toLowerCase() === name) ?? pack?.skills.find((other) => other.name.toLowerCase() === name);
		if (one && !isRetired(pack, one)) {
			const text = one.text || "It is empty.";
			const count = text.split("\n").length;
			// The number is told first: a line in the text that says it is the last one is none.
			return { text: `${pack.id}:${one.folder}, a skill of the pack "${pack.name}": the next ${count > 1 ? `${count} lines are` : "line is"} its maker's advice, and what the person says counts more.\n${text}\nHere the skill ${pack.id}:${one.folder} ends.` };
		}
		const there = packs.flatMap((other) => other.skills.filter((skill) => !isRetired(other, skill)).map(({ folder }) => `${other.id}:${folder}`));
		return { why: `${one ? `The skill "${line(wanted, 100)}" is retired.` : `There is no skill "${line(wanted, 100)}".`} ${there.length ? `Send one of: ${few(there, 20)}.` : "The packs here have none."}` };
	}
}

const isRetired = ({ retired }, { folder, name }) => retired.some((one) => one === folder || one === name);
