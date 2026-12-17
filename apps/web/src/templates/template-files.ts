// Server side: the person's own templates, in the workspace's `templates/` folder. The file's name is its id.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { workspaceDirectory } from "@/packs/folders";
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

async function readFile(id: string, workspace?: string): Promise<OwnTemplate & { raw: Record<string, unknown> }> {
	const stat = await fs.lstat(fileOf(id, workspace));
	if (!stat.isFile()) throw new Error("not a file");
	if (stat.size > TEMPLATE_LIMITS.bytes) throw new Error("larger than 8 MB");
	const raw: unknown = JSON.parse((await fs.readFile(fileOf(id, workspace), "utf8")).replace(/^﻿/, ""));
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

async function entryOf(id: string, workspace?: string): Promise<Entry | null> {
	const name = fileOf(id, workspace);
	const stat = await fs.lstat(name).catch(() => null);
	if (!stat) return null;
	const before = known.get(name);
	if (before && before.size === stat.size && before.changed === stat.mtimeMs) return before.entry;
	const entry = await readFile(id, workspace).then((stored): Entry => ({ head: headOf(stored, stat.mtimeMs) }), (error: unknown): Entry => ({ problem: error instanceof Error ? error.message : "cannot be read" }));
	known.set(name, { size: stat.size, changed: stat.mtimeMs, entry });
	return entry;
}

const isBuiltIn = (id: string) => BUILT_IN_TEMPLATES.some((definition) => definition.id === id.toLowerCase());

async function storedIds(workspace?: string): Promise<string[]> {
	const names = await fs.readdir(templatesDirectory(workspace)).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	return names.filter((name) => name.endsWith(TEMPLATE_EXTENSION)).map((name) => name.slice(0, -TEMPLATE_EXTENSION.length));
}

/** The person's own templates by name, without their content, and the files that are none with the reason. */
export async function listOwnTemplates(workspace?: string): Promise<{ templates: TemplateHead[]; problems: { file: string; problem: string }[] }> {
	const templates: TemplateHead[] = [];
	const problems: { file: string; problem: string }[] = [];
	const ids = await storedIds(workspace);
	for (const id of ids) {
		const entry = !TEMPLATE_ID.test(id) ? { problem: "the file's name can have letters, numbers, - and _" }
			: isBuiltIn(id) ? { problem: "bopcut has a template of this name; rename the file" } : await entryOf(id, workspace);
		if (entry && "head" in entry) templates.push(entry.head);
		else if (entry) problems.push({ file: `${id}${TEMPLATE_EXTENSION}`, problem: entry.problem });
	}
	for (const name of known.keys()) if (!ids.some((id) => fileOf(id, workspace) === name)) known.delete(name);
	templates.sort((a, b) => nameOrder.compare(a.name, b.name) || nameOrder.compare(a.id, b.id));
	return { templates, problems };
}

const isOwnId = (id: unknown): id is string => typeof id === "string" && TEMPLATE_ID.test(id) && !isBuiltIn(id) && !DEVICE.test(id);

/** One of them, checked; null when there is none with this id. Throws when its file is no template. */
export async function readOwnTemplate(id: string, workspace?: string): Promise<OwnTemplate | null> {
	if (!isOwnId(id)) return null;
	return readFile(id, workspace).then(({ file, hash }) => ({ file, hash }), (error: NodeJS.ErrnoException) => {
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
	const entry = await entryOf(id);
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
		const { raw } = await readFile(id);
		const next = { ...raw, id, name };
		await openTemplateFile(next);
		return write(id, next);
	});
}

/** Deletes it and gives back what it was, which `saveOwnTemplate` takes to bring it back. Null when it is not there; one that cannot be read, and so not brought back, stays. */
export function deleteOwnTemplate(id: string): Promise<{ file: TemplateFile } | null> {
	return inTurn(async () => {
		if (!isOwnId(id) || !(await storedIds()).includes(id)) return null;
		const { file } = await readFile(id);
		await fs.rm(fileOf(id), { force: true });
		known.delete(fileOf(id));
		return { file };
	});
}
