// A template of the person's own as one file, to give to somebody, and such a file brought in:
//
//   {"format":"bopcut-template","v":2,"id","about":{…},"project":{…},"files":{"logo":{"sha","ending","name",…,"data"}}}
//
// "about" and "project" are as in .library/templates (outside.js), and what the template plays is inside, as base64.
// A file that comes in is not trusted: the module reads the template and writes it anew, and each file in it is looked
// at like one that is brought into a project. Those that the editor before this one wrote ("v":1) come in too. How such
// a template was turned or moved as a whole is left out there: here that belongs to the clip that plays it.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { kindOf } from "./files.js";
import { line } from "./names.js";
import { Refusal } from "./refusal.js";
import { isFile, MOST, namedIn } from "./templates.js";

const [FORMAT, VERSION] = ["bopcut-template", 2];
/** So many bytes the files in one can be together. */
const LARGEST = 48 << 20;
/** As text, with room for the template itself. */
export const LARGEST_FILE = (LARGEST / 3) * 4 + (1 << 20);
const TICKS = 120000;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const noTemplate = () => new Refusal("call", "This file is no template of this editor.");
const isGone = () => new Refusal("gone", "This template is gone.");

/** What is alike in two templates that are the same one: their names don't count. */
const designOf = ({ project, files = {} } = {}) =>
	JSON.stringify([
		project?.scenes?.map(({ name: _, template, ...scene }) => [scene, template?.fields, template?.in, template?.out]),
		Object.keys(files)
			.sort()
			.map((id) => [id, files[id].sha]),
	]);

/** The template with this name, in the three places that have it. */
function named(template, name) {
	const scenes = template.project.scenes.map((scene) => ({ ...scene, name, ...(scene.template && { template: { ...scene.template, name } }) }));
	return { ...template, about: { ...template.about, name }, project: { ...template.project, scenes } };
}

/** What the editor before this one wrote, in the form of this one: its clips as a project, and its pictures as files. */
function fromBefore({ project, name, group, frame, in: start, out: end, fields = [], space, tracks, pictures = {} }) {
	if (!isObject(tracks) || !isObject(frame) || !isObject(pictures)) throw noTemplate();
	const at = new Date(0).toISOString();
	const ticks = (seconds) => (seconds > 0 && seconds < 3600 ? Math.round(seconds * TICKS) : 0);
	const scene = {
		id: "template",
		name,
		isMain: false,
		kind: "compound",
		...(space === "3d" && { space }),
		template: { name, frame, in: ticks(start), out: ticks(end), fields },
		tracks,
		bookmarks: [],
		createdAt: at,
		updatedAt: at,
	};
	return {
		about: { name, group },
		project: {
			version: project,
			metadata: { id: "template", name: "template", duration: 0, createdAt: at, updatedAt: at },
			scenes: [scene],
			currentSceneId: "template",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: frame, background: { type: "color", color: "#000000" } },
		},
		files: Object.fromEntries(
			Object.entries(pictures).map(([id, one]) => {
				const ending = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" }[one?.type];
				if (!ending) throw noTemplate();
				return [id, { ending, name: one.name, data: one.data }];
			}),
		),
	};
}

/** The template `id` as the text of a file: `{ name, text }`. */
export async function asFile(templates, id) {
	const template = templates.outside.template(id);
	if (!template) throw isGone();
	const files = {};
	let bytes = 0;
	for (const [key, one] of Object.entries(template.files ?? {})) {
		if (!isFile(one)) continue;
		const path = `${templates.folder}/${one.sha}${one.ending}`;
		const size = (await stat(path).catch(() => null))?.size;
		if (size === undefined) throw new Refusal("call", `"${one.name}", which this template plays, is gone. Save the template again where the file is.`);
		bytes += size;
		if (bytes > LARGEST) throw new Refusal("call", `What this template plays is more than ${LARGEST >> 20} MB, too much for one file.`);
		files[key] = { ...one, data: await readFile(path, "base64") };
	}
	const { about, project } = template;
	return { name: about?.name ?? id, text: JSON.stringify({ format: FORMAT, v: VERSION, id, about, project, ...(Object.keys(files).length && { files }) }) };
}

/**
 * Keeps the template in the text of a file. `read({ about, project })` has the module look at it, and answers both
 * written anew, or throws. Answers `{ id, name }`, with `known` when the same one was there already. When another one has
 * its name nothing is kept and the answer is `{ taken: name }`, until `how` says "new" or "replace".
 */
export async function addFile(templates, text, read, how) {
	return templates.alone(async () => keep(templates, idOf(text), await opened(templates, text, read), how));
}

/** The id that such a file says it has. */
const idOf = (text) => {
	try {
		return JSON.parse(text)?.id;
	} catch {
		return undefined;
	}
};

/** What is in the text of a file, as it is kept: `{ about, project, files }`. Its files lie in `templates.folder` then. */
export async function opened(templates, text, read) {
	let file = null;
	try {
		file = JSON.parse(text);
	} catch {
		// Told below.
	}
	if (!isObject(file) || file.format !== FORMAT) throw noTemplate();
	if (!(file.v <= VERSION)) throw new Refusal("call", "This template is from a newer version of the editor.");
	const { about, project, files = {} } = file.v === 1 ? fromBefore(file) : file;
	if (!isObject(project) || !isObject(files)) throw noTemplate();
	const good = read({ about, project });
	const { ids, played } = namedIn(good.project);
	const wanted = Object.entries(files).filter(([id, one]) => isObject(one) && (ids.has(id) || kindOf(`a${one.ending}`) === "font"));
	if ([...played].some((id) => !wanted.some(([one]) => one === id))) throw new Refusal("call", "A picture of this template is missing in its file.");
	if (wanted.length > MOST) throw new Refusal("call", `This template plays ${wanted.length} files, and ${MOST} is the most. Save fewer clips.`);
	const put = {};
	if (wanted.length) await mkdir(templates.folder, { recursive: true });
	for (const [id, one] of wanted) put[id] = await laidDown(templates, one);
	return { about: good.about, project: good.project, ...(wanted.length && { files: put }) };
}

/** Lays a file out of a template beside those of the others, and answers what it is. */
async function laidDown(templates, { ending, name, data, sha: said }) {
	const bytes = Buffer.from(typeof data === "string" ? data : "", "base64");
	const sha = createHash("sha256").update(bytes).digest("hex");
	const one = { sha, ending, name: line(name, 100) || `file${ending}` };
	if (!bytes.length || !isFile(one) || !kindOf(`a${ending}`) || (said !== undefined && said !== sha)) throw new Refusal("call", "This template is damaged: a file in it is not what it says.");
	const path = `${templates.folder}/${sha}${ending}`;
	if (!existsSync(path)) {
		await writeFile(`${path}.part`, bytes);
		await rename(`${path}.part`, path);
	}
	return templates.seen(path, one);
}

function keep({ outside }, asked, template, how) {
	const all = outside.templates();
	const { name } = template.about;
	const design = designOf(template);
	const same = all.find(({ id }) => designOf(outside.template(id) ?? undefined) === design);
	if (same) return { id: same.id, name: same.name, known: true };
	const other = all.find((one) => one.name === name);
	if (other && how === "replace") {
		outside.setTemplate(other.id, template, { replaces: true });
		return { id: other.id, name };
	}
	if (other && how !== "new") return { taken: name };
	let mine = name;
	for (let n = 2; all.some((one) => one.name === mine); n += 1) mine = `${name} ${n}`;
	const first = [asked, mine].map(plainId).find((id) => id && !isTaken(outside, id));
	let id = first ?? (plainId(mine) || "template");
	for (let n = 2; isTaken(outside, id); n += 1) id = `${plainId(mine) || "template"}-${n}`;
	outside.setTemplate(id, named(template, mine));
	return { id, name: mine };
}

const plainId = (text) =>
	String(text ?? "")
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 50);
/** Also a name that no file of this computer can have counts as taken. */
const isTaken = (outside, id) => !outside.canKeep(id) || outside.template(id) !== null;

/** Gives one of the person's own another name. */
export function renameTemplate({ outside }, id, name) {
	const template = outside.template(id);
	if (!template) throw isGone();
	const now = line(name, 80);
	if (!now) throw new Refusal("call", "Type a name for the template.");
	if (outside.templates().some((one) => one.id !== id && one.name === now)) throw new Refusal("call", `There is a template "${now}" already.`);
	outside.setTemplate(id, named(template, now));
	return { id, name: now };
}
