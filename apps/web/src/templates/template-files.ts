// Server side: the person's own templates, in the workspace's `templates/` folder, and those of its packs, in
// `packs/<pack>/templates/`. The file's name is its id, in a pack with the pack's before it: `<pack>:<name>`.
// Those of a pack are used, not changed.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { type PackFolder, packFolder, packFolders, packSubfolder, workspaceDirectory } from "@/packs/folders";
import { writeWhole } from "@/text/preset-files";
import { nameOrder } from "@/utils/string";
import { mediaTimeFromSeconds } from "@/wasm";
import type { OwnTemplate } from "./build-own";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { readTemplateFields } from "./fields";
import { openTemplateFile, TEMPLATE_EXTENSION, TEMPLATE_ID, TEMPLATE_LIMITS, type TemplateFile } from "./file";
import type { TemplateHead } from "./own-types";

export const templatesDirectory = (workspace = workspaceDirectory()) => path.join(workspace, "templates");
const fileOf = (id: string, workspace?: string) => path.join(templatesDirectory(workspace), `${id}${TEMPLATE_EXTENSION}`);

type Entry = { head: TemplateHead } | { problem: string };

/**
 * Which version of a template this is. Its name, group and the pictures of it playing do not count, and it is taken from the file as
 * it is written: bringing an older one up to date does not make it a newer version.
 */
function hashOf(raw: unknown): string {
	const { frame, duration, in: start, out, fields, space, tracks, clip, pictures } = raw as Record<string, unknown>;
	// One without pictures has the version it had before a template could hold them.
	return createHash("sha256").update(JSON.stringify([frame, duration, start, out, fields, space, tracks, clip, ...(pictures ? [pictures] : [])])).digest("hex").slice(0, 16);
}

/** `id`: its file's name. */
async function readFile(id: string, full: string): Promise<OwnTemplate & { raw: Record<string, unknown> }> {
	const stat = await fs.lstat(full);
	if (!stat.isFile()) throw new Error("not a file");
	if (stat.size > TEMPLATE_LIMITS.bytes) throw new Error("larger than 8 MB");
	const raw: unknown = JSON.parse((await fs.readFile(full, "utf8")).replace(/^﻿/, ""));
	const file = await openTemplateFile(raw && typeof raw === "object" ? { ...raw, id } : raw);
	return { file, hash: hashOf(raw), raw: raw as Record<string, unknown> };
}

function headOf({ file, hash }: OwnTemplate, changed: number): TemplateHead {
	const { id, name, group, about, frame, duration, fonts, space, tracks, pictures, strip } = file;
	const times = { in: mediaTimeFromSeconds({ seconds: file.in }), out: mediaTimeFromSeconds({ seconds: file.out }) };
	return {
		id, name, group, ...(about && { about }), frame, duration, in: file.in, out: file.out, fonts, ...(space && { space }), ...(pictures && { pictures: Object.keys(pictures).length }), hash,
		fields: readTemplateFields({ template: { name, frame, ...times, fields: file.fields }, tracks }).map(({ field, kind }) => ({ id: field.id, name: field.name, kind, ...(field.fits && { fits: field.fits }) })),
		...(strip && { strip: Math.round(changed) }),
	};
}

/** What was read of each file, for as long as the file stays the same. */
const known = new Map<string, { size: number; changed: number; entry: Entry }>();

async function entryOf(id: string, name: string): Promise<Entry | null> {
	const stat = await fs.lstat(name).catch(() => null);
	if (!stat) return null;
	const before = known.get(name);
	if (before && before.size === stat.size && before.changed === stat.mtimeMs) return before.entry;
	try {
		const entry: Entry = { head: headOf(await readFile(id, name), stat.mtimeMs) };
		known.set(name, { size: stat.size, changed: stat.mtimeMs, entry });
		return entry;
	} catch (error) {
		const entry: Entry = { problem: error instanceof Error ? error.message : "cannot be read" };
		// One that another program holds for a moment can be read the next time, though the file is the same.
		if (!(error as NodeJS.ErrnoException).code) known.set(name, { size: stat.size, changed: stat.mtimeMs, entry });
		return entry;
	}
}

const isBuiltIn = (id: string) => BUILT_IN_TEMPLATES.some((definition) => definition.id === id.toLowerCase());

async function storedIds(folder = templatesDirectory()): Promise<string[]> {
	const names = await fs.readdir(folder).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	return names.filter((name) => name.endsWith(TEMPLATE_EXTENSION)).map((name) => name.slice(0, -TEMPLATE_EXTENSION.length));
}

type Listed = { templates: TemplateHead[]; problems: { file: string; problem: string }[] };

async function listFolder(folder: string, ofPack = false): Promise<Listed> {
	const templates: TemplateHead[] = [];
	const problems: Listed["problems"] = [];
	const ids = await storedIds(folder);
	const files = new Set(ids.map((id) => path.join(folder, `${id}${TEMPLATE_EXTENSION}`)));
	for (const name of known.keys()) if (path.dirname(name) === folder && !files.has(name)) known.delete(name);
	for (const id of ids) {
		const entry = !TEMPLATE_ID.test(id) ? { problem: "the file's name can have letters, numbers, - and _" }
			: !ofPack && isBuiltIn(id) ? { problem: "bopcut has a template of this name; rename the file" } : await entryOf(id, path.join(folder, `${id}${TEMPLATE_EXTENSION}`));
		if (entry && "head" in entry) templates.push(entry.head);
		else if (entry) problems.push({ file: `${id}${TEMPLATE_EXTENSION}`, problem: entry.problem });
	}
	templates.sort((a, b) => nameOrder.compare(a.name, b.name) || nameOrder.compare(a.id, b.id));
	return { templates, problems };
}

/** A pack's templates by name, and its template files that are none, with the reason. */
export async function listPackTemplates(pack: PackFolder): Promise<Listed> {
	// A linked templates folder is not read (see packSubfolder).
	const folder = packSubfolder(pack, "templates");
	if (!folder) return { templates: [], problems: [] };
	// One that cannot be listed takes nothing from the others.
	const { templates, problems } = await listFolder(folder, true).catch((error: Error): Listed => ({ templates: [], problems: [{ file: "", problem: error.message }] }));
	return {
		templates: templates.map((head) => ({ ...head, id: `${pack.id}:${head.id}`, pack: pack.manifest.name })),
		problems: problems.map(({ file, problem }) => ({ file: `templates/${file}`, problem })),
	};
}

const envOf = (workspace?: string) => (workspace === undefined ? process.env : { ...process.env, AGENT_WORKSPACE: workspace });

/**
 * The person's own templates by name, without their content, then those of the packs, and the files of their own that
 * are none with the reason (those of a pack are in the list of packs).
 */
export async function listOwnTemplates(workspace?: string): Promise<Listed> {
	const { templates, problems } = await listFolder(templatesDirectory(workspace));
	const packs = await Promise.all(packFolders(envOf(workspace)).map(listPackTemplates));
	return { templates: [...templates, ...packs.flatMap((pack) => pack.templates)], problems };
}

const isOwnId = (id: unknown): id is string => typeof id === "string" && TEMPLATE_ID.test(id) && !isBuiltIn(id) && !DEVICE.test(id);

/** Where the file of one is, its own name first; null when no template can have this id. */
function placeOf(id: string, workspace?: string): [name: string, full: string] | null {
	if (!id.includes(":")) return isOwnId(id) ? [id, fileOf(id, workspace)] : null;
	const colon = id.indexOf(":");
	const name = id.slice(colon + 1);
	if (!TEMPLATE_ID.test(name)) return null;
	const pack = packFolder(id.slice(0, colon), envOf(workspace));
	const folder = pack && packSubfolder(pack, "templates");
	return folder ? [name, path.join(folder, `${name}${TEMPLATE_EXTENSION}`)] : null;
}

/** One of them, checked; null when there is none with this id. Throws when its file is no template. */
export async function readOwnTemplate(id: string, workspace?: string): Promise<OwnTemplate | null> {
	const place = placeOf(id, workspace);
	if (!place) return null;
	return readFile(...place).then(({ file, hash }) => ({ file: { ...file, id }, hash }), (error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return null;
		throw error;
	});
}

/** Windows takes a file with one of these names for a device, whatever comes after the dot. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A readable id from a name, that no other template has: "Episode opener" is `episode-opener`, the next one `episode-opener-2`. */
function freeId(name: string, taken: readonly string[]): string {
	const stem = name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "") || "template";
	const used = new Set(taken.map((id) => id.toLowerCase()));
	for (let next = 1; ; next++) {
		const id = next === 1 ? stem : `${stem}-${next}`;
		if (!used.has(id) && !isBuiltIn(id) && !DEVICE.test(id)) return id;
	}
}

let queue: Promise<unknown> = Promise.resolve();
/** One write after another: two at once would choose the same id. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const done = queue.then(work, work);
	queue = done.catch(() => {});
	return done;
}

async function write(id: string, content: unknown): Promise<TemplateHead> {
	await fs.mkdir(templatesDirectory(), { recursive: true });
	await writeWhole(fileOf(id), JSON.stringify(content));
	known.delete(fileOf(id));
	const entry = await entryOf(id, fileOf(id));
	if (!entry || !("head" in entry)) throw new Error(entry ? entry.problem : "The template was not written");
	return entry.head;
}

/**
 * Saves a template, checked first. With `replace` it takes the place of the one with its id, which keeps that id;
 * without it, it gets an id of its own: the one it has when that is free (a deleted one brought back), else one
 * from its name. Null when there is none to replace.
 */
export function saveOwnTemplate(given: unknown, { replace = false }: { replace?: boolean } = {}): Promise<TemplateHead | null> {
	return inTurn(async () => {
		const asked = given && typeof given === "object" ? (given as { id?: unknown }).id : undefined;
		const ids = await storedIds();
		if (replace && !(isOwnId(asked) && ids.includes(asked))) return null;
		const name = given && typeof given === "object" && typeof (given as { name?: unknown }).name === "string" ? (given as { name: string }).name : "";
		const free = isOwnId(asked) && !ids.some((id) => id.toLowerCase() === asked.toLowerCase());
		const id = replace || free ? (asked as string) : freeId(name, ids);
		return write(id, await openTemplateFile(given && typeof given === "object" ? { ...given, id } : given));
	});
}

/** Gives it another name; its id, and with it what is on timelines already, stays. Null when it is not there. */
export function renameOwnTemplate(id: string, name: string): Promise<TemplateHead | null> {
	return inTurn(async () => {
		if (!isOwnId(id) || !(await storedIds()).includes(id)) return null;
		const { raw } = await readFile(id, fileOf(id));
		const next = { ...raw, id, name };
		await openTemplateFile(next);
		return write(id, next);
	});
}

/** Deletes it and gives back what it was, which `saveOwnTemplate` takes to bring it back. Null when it is not there; one that cannot be read, and so not brought back, stays. */
export function deleteOwnTemplate(id: string): Promise<{ file: TemplateFile } | null> {
	return inTurn(async () => {
		if (!isOwnId(id) || !(await storedIds()).includes(id)) return null;
		const { file } = await readFile(id, fileOf(id));
		await fs.rm(fileOf(id), { force: true });
		known.delete(fileOf(id));
		return { file };
	});
}
