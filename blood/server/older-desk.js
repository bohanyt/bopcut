// What a person has in the editor before this one for all projects, besides their fonts (takeover.js) and rules: their text
// styles, their templates and the packs of others. It comes along with the first project that is brought here
// (older.js), each thing once: what somebody takes away here does not come again, and nothing that is here is replaced.
//
//   <folder>/presets/<any>.json                      a text style      → .library/text.json
//   <folder>/presets/default-text-preset.txt         the name of the one that new texts get, for who has no project here yet
//   <folder>/templates/<id>.bopcut-template.json     a template        → .library/templates
//   <folder>/packs/<id>/                             a pack (packs.js) → packs/<id>, a copy of it
//
// Nothing there is written, and no link is followed.

import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, rm, statfs, writeFile } from "node:fs/promises";
import { emptyProject } from "./agents.js";
import { renameSoon } from "./disk.js";
import { styleIn } from "./packs.js";
import { Refusal } from "./refusal.js";
import { hashOf } from "./store.js";
import { SPARE } from "./takeover.js";
import { addFile, LARGEST_FILE, opened } from "./template-file.js";

const TEMPLATE = ".bopcut-template.json";
/** The six styles that editor begins with, as it wrote them at any time: this one has its own of these names. */
const STARTERS = new Set(["04d52dcb6dc6", "19bb77c23f13", "39f7e6d5280c", "43282da86d63", "14fb2e6db769", "876080b9de10", "f98ac6d44e55"]);
/** So many styles are kept for every project (text/own.blood). */
const MOST_STYLES = 60;
const PACK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The folders of a pack, and how much of one is copied. */
const PARTS = new Set(["skills", "presets", "templates", "fonts", "sfx", "music"]);
const MOST_FILES = 5000;
const sumOf = (text) => hashOf(text).slice(0, 12);

/** The module that reads a template and writes it anew: `{ read, close }` (`addFile`). */
export async function templateReader(makeHost) {
	const host = makeHost();
	if (host.ready) await host.ready;
	const at = host.open(emptyProject({ id: "template", name: "template", width: 1920, height: 1080 }), { as: "writer", writer: "nobody", seen: 0 });
	if (!at.ok) throw Error(at.why);
	return {
		read(file) {
			const answer = host.message("text.read_template", { template_file: file });
			if (!answer.ok) throw new Refusal("call", answer.why);
			return { about: answer.got.about, project: answer.got.project };
		},
		close: () => (host.dispose ?? host.close).call(host),
	};
}

/** The files of one kind in a folder, by the alphabet: links and folders are none. */
async function filesIn(folder, ending, most) {
	const all = await readdir(folder, { withFileTypes: true }).catch(() => []);
	const out = [];
	for (const one of all.filter((one) => one.isFile() && one.name.endsWith(ending)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const path = `${folder}/${one.name}`;
		if ((await lstat(path).catch(() => null))?.size <= most) out.push(path);
	}
	return out;
}

/** The styles in `folder` that are to come: `[{ sum, name, look }]`. */
async function stylesIn(folder) {
	const out = [];
	for (const path of await filesIn(folder, ".json", 256 << 10)) {
		try {
			const { name, style, animation } = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
			const sum = sumOf(JSON.stringify([name, style, animation ?? null]));
			if (!STARTERS.has(sum)) out.push({ sum: `style ${sum}`, ...styleIn(path) });
		} catch {
			// Half a file, or none of a style: that editor does not show it either.
		}
	}
	return out;
}

/**
 * Puts styles beside the projects. One whose name is taken gets a number, unless it is the same. Answers the names that
 * `came`, and `done`, the sums of those that are here now.
 */
function keepStyles(outside, styles, chosen) {
	const library = outside.library("text") ?? {};
	const mine = { ...library.styles };
	const [came, done] = [[], []];
	const names = new Map();
	for (const { sum, name, look } of styles) {
		const isTaken = (one) => Object.keys(mine).some((key) => key.toLowerCase() === one.toLowerCase());
		if (JSON.stringify(mine[name]) === JSON.stringify(look)) {
			names.set(name, name);
			done.push(sum);
			continue;
		}
		if (Object.keys(mine).length >= MOST_STYLES) break;
		let free = name;
		for (let n = 2; isTaken(free); n += 1) free = `${name} ${n}`;
		mine[free] = look;
		names.set(name, free);
		came.push(free);
		done.push(sum);
	}
	const usual = !library.default && names.get(chosen);
	if (came.length || usual) outside.setLibrary("text", { ...library, styles: mine, ...(usual && { default: usual }) });
	return { came, done };
}

/** Every file of a pack, as paths in it, and their bytes together. */
async function partsOf(folder) {
	const out = [];
	let bytes = 0;
	const look = async (inside) => {
		for (const one of await readdir(`${folder}/${inside}`, { withFileTypes: true })) {
			const path = inside ? `${inside}/${one.name}` : one.name;
			if (out.length >= MOST_FILES) return;
			if (one.isDirectory()) {
				if (inside || PARTS.has(one.name)) await look(path);
			} else if (one.isFile()) {
				out.push(path);
				bytes += (await lstat(`${folder}/${path}`)).size;
			}
		}
	};
	await look("");
	return { paths: out, bytes };
}

/** Copies a pack beside the projects. Its templates are written as this editor reads them. */
async function takePack(from, id, root, read) {
	const { paths, bytes } = await partsOf(from);
	const { bavail, bsize } = await statfs(root);
	if (bytes > bavail * bsize - SPARE) return false;
	const beside = `${root}/.opened-${randomUUID()}`;
	try {
		for (const path of paths) {
			await mkdir(`${beside}/${path}`.replace(/\/[^/]*$/, ""), { recursive: true });
			if (/^templates\/[^/]+$/.test(path) && path.endsWith(TEMPLATE)) {
				const folder = `${beside}/templates/files`;
				const template = await readFile(`${from}/${path}`, "utf8")
					.then((text) => opened({ folder, seen: (_, one) => one }, text, read))
					.catch(() => null);
				if (template) {
					await writeFile(`${beside}/${path}`, JSON.stringify(template));
					continue;
				}
			}
			await copyFile(`${from}/${path}`, `${beside}/${path}`);
		}
		await mkdir(`${root}/packs`, { recursive: true });
		await renameSoon(beside, `${root}/packs/${id}`);
		return true;
	} finally {
		await rm(beside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
	}
}

/**
 * Brings what lies in `folders`. `before(sum)` says whether a thing came once, and `done(sums)` is told of those that came
 * now. With `isFirst` new texts get the style here that they got there: who works here already has texts as they are.
 * Answers their names: `{ styles, templates, packs }`.
 */
export async function takeDesk(folders, { root, outside, templates, makeHost, isFirst, before, done }) {
	const came = { styles: [], templates: [], packs: [] };
	let reader = null;
	const read = async () => (reader ??= await templateReader(makeHost)).read;
	try {
		for (const at of folders) {
			const styles = (await stylesIn(`${at}/presets`)).filter(({ sum }) => !before(sum));
			if (styles.length) {
				const chosen = isFirst ? (await readFile(`${at}/presets/default-text-preset.txt`, "utf8").catch(() => "")).trim() : "";
				const kept = keepStyles(outside, styles, chosen);
				came.styles.push(...kept.came);
				done(kept.done);
			}
			for (const path of await filesIn(`${at}/templates`, TEMPLATE, LARGEST_FILE)) {
				const text = (await readFile(path, "utf8").catch(() => "")).replace(/^\uFEFF/, "");
				const sum = `template ${sumOf(text)}`;
				if (!text || before(sum)) continue;
				try {
					const { name, known } = await addFile(templates, text, await read(), "new");
					if (!known) came.templates.push(name);
				} catch (error) {
					// A damaged one, or a newer one than this editor knows: it stays there.
					if (error?.name !== "Refusal") throw error;
				}
				done([sum]);
			}
			for (const one of await readdir(`${at}/packs`, { withFileTypes: true }).catch(() => [])) {
				const from = `${at}/packs/${one.name}`;
				const about = one.isDirectory() && PACK.test(one.name) && (await readFile(`${from}/pack.json`, "utf8").catch(() => ""));
				const sum = about && `pack ${one.name}`;
				if (!about || before(sum)) continue;
				const isHere = await lstat(`${root}/packs/${one.name}`).then(() => true, () => false);
				if (!isHere && !(await takePack(from, one.name, root, await read()))) continue;
				if (!isHere) came.packs.push(one.name);
				done([sum]);
			}
		}
	} finally {
		reader?.close();
	}
	return came;
}
