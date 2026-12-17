// Pack folders: `AGENT_WORKSPACE/packs/<id>/` with a valid `pack.json` (#429). Kept free of editor modules,
// so the sound library can find the packs' sound folders cheaply.
import { type Dirent, lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

export type Env = Record<string, string | undefined>;

export const workspaceDirectory = (env: Env = process.env) =>
	path.resolve(env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace"));
export const packsDirectory = (env: Env = process.env) => path.join(workspaceDirectory(env), "packs");

/** A pack's folder name, which is also its id and the prefix of its preset names. */
export const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MANIFEST = "pack.json";
const MAX_MANIFEST_BYTES = 64 * 1024;

export type PackManifest = {
	name: string;
	description?: string;
	version?: string;
	author?: string;
	license?: string;
	homepage?: string;
	/** Skills (by name or folder) that are kept for reference but should no longer be used. */
	retired: string[];
};
export type PackProblem = { file: string; problem: string };

const text = (value: unknown, max: number, field: string): string | undefined => {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.length > max) throw new Error(`"${field}" must be text of at most ${max} characters`);
	return value.trim() || undefined;
};

/** Checks a parsed `pack.json`; unknown keys are ignored. */
export function validateManifest(value: unknown): PackManifest {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("pack.json must hold an object");
	const raw = value as Record<string, unknown>;
	const name = text(raw.name, 80, "name");
	if (!name) throw new Error('pack.json needs a "name"');
	const homepage = text(raw.homepage, 300, "homepage");
	if (homepage && !/^https:\/\/[^\s]+$/.test(homepage)) throw new Error('"homepage" must be an https link');
	const retired = raw.retired ?? [];
	if (!Array.isArray(retired) || retired.length > 200 || !retired.every((entry) => typeof entry === "string" && entry.length <= 80)) {
		throw new Error('"retired" must be a list of skill names');
	}
	const manifest: PackManifest = { name, retired: retired.map((entry) => entry.trim()).filter(Boolean) };
	for (const [field, max] of [["description", 500], ["version", 40], ["author", 120], ["license", 120]] as const) {
		const value = text(raw[field], max, field);
		if (value) manifest[field] = value;
	}
	if (homepage) manifest.homepage = homepage;
	return manifest;
}

function readManifest(dir: string): PackManifest {
	const file = path.join(dir, MANIFEST);
	const stat = lstatSync(file);
	if (!stat.isFile()) throw new Error("pack.json is not a regular file (links are not read)");
	if (stat.size > MAX_MANIFEST_BYTES) throw new Error("pack.json is larger than 64 KB");
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
	} catch {
		throw new Error("pack.json is not valid JSON");
	}
	return validateManifest(parsed);
}

export type PackFolder = { id: string; dir: string; manifest: PackManifest };

/**
 * The packs in the workspace, sorted by id: folders with a valid `pack.json`. Linked folders are skipped.
 * Read on every call (a few small files), so a pack dropped in or removed counts at once.
 */
export function packFolders(env: Env = process.env, problems?: PackProblem[]): PackFolder[] {
	const root = packsDirectory(env);
	let items: Dirent[];
	try {
		items = readdirSync(root, { withFileTypes: true });
	} catch {
		return [];
	}
	const folders: PackFolder[] = [];
	for (const item of items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
		if (item.name.startsWith(".")) continue;
		if (item.isSymbolicLink()) {
			problems?.push({ file: item.name, problem: "linked folders are not read; copy the pack here" });
			continue;
		}
		if (!item.isDirectory()) continue;
		if (!PACK_ID.test(item.name)) {
			problems?.push({ file: item.name, problem: "a pack folder name uses letters, digits, '.', '_' and '-' only (at most 64)" });
			continue;
		}
		const dir = path.join(root, item.name);
		try {
			folders.push({ id: item.name, dir, manifest: readManifest(dir) });
		} catch (error) {
			const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
			if (!missing) problems?.push({ file: `${item.name}/${MANIFEST}`, problem: (error as Error).message });
			else problems?.push({ file: item.name, problem: "no pack.json, so this folder is not a pack" });
		}
	}
	return folders;
}

/**
 * The pack `id` as packFolders lists it (a folder, not linked, with a valid `pack.json`), or null.
 * Reads only that pack, for a request that names one.
 */
export function packFolder(id: string, env: Env = process.env): PackFolder | null {
	if (!PACK_ID.test(id)) return null;
	const dir = path.join(packsDirectory(env), id);
	try {
		if (!lstatSync(dir).isDirectory()) return null;
		return { id, dir, manifest: readManifest(dir) };
	} catch {
		return null;
	}
}

/**
 * The folder `name` of a pack (`sfx`, `music`, `fonts`, `skills`, `presets`, `templates`), or null when there is none. A linked one (a link
 * or junction, which a pack made on another computer can carry) is not read, as a linked pack is not: its
 * files could be anywhere on this computer, and checks that a file stays inside it would follow the link.
 */
export function packSubfolder(pack: PackFolder, name: string): string | null {
	const dir = path.join(pack.dir, name);
	try {
		return lstatSync(dir).isDirectory() ? dir : null;
	} catch {
		return null;
	}
}

/** Folders of the packs' sounds of one kind (`sfx` or `music`), for the sound library. */
export function packSoundFolders(folder: string, env: Env = process.env): string[] {
	return packFolders(env).map((pack) => packSubfolder(pack, folder)).filter((dir): dir is string => dir !== null);
}
