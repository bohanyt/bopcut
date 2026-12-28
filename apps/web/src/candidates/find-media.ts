/**
 * Finds media files under AGENT_FILES_ROOT by the words of their path: the file name and its folders,
 * so a folder name works as a tag, and of a 3D model also by the note beside it. It walks the folder on each call (nothing is cached or written), so a
 * file fetched a moment ago is found, and it reads the length of the video and audio it answers with.
 */
import type { Dirent } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";
import { isBuildingFile, isLutFile, isModelFile, modelFormat } from "@/media/media-utils";
import { glbJsonRange, gltfNames } from "@/model3d/bones";
import { type CandidateType, candidateType } from "./candidates";
import { isHdrFile } from "@/model3d/hdr";

/** At most this many media files are looked at; a larger folder is searched in part (`truncated`). */
export const MAX_FILES = 50_000;
export const MAX_RESULTS = 100;
const DEFAULT_RESULTS = 20;
/** Folders the agent workspace makes for itself (frames, proxies...): not footage, when the workspace is inside the root. */
const WORKSPACE_OWN = new Set(["frames", "exports", "proxies", "trash", "migrated", "sync", "edits", "drafts-applied", "draft-results", "projects"]);

/** What it finds: the files of clips, 3D models, buildings saved in Minecraft (for make_building), and LUTs for the `lut` effect. */
export type FoundType = CandidateType | "model" | "building" | "lut";
export const FOUND_TYPES = ["video", "image", "audio", "model", "building", "lut"] as const satisfies readonly FoundType[];

export type FindMediaInput = { query?: string; type?: FoundType; folder?: string; limit?: number };

export type FoundMedia = {
	path: string;
	type: FoundType;
	size: number;
	modified: string;
	/** How many of the query's words its path has. */
	matched?: number;
	duration?: number;
	width?: number;
	height?: number;
	/** Of a 3D model (GLB, glTF): the names its parts and bones go by, and its animations. */
	parts?: string[];
	moreParts?: number;
	animations?: string[];
	/** It has a head and arms by the names they act by: a character for make_animation. */
	acts?: true;
	/** What the .json file beside a 3D model says of it. */
	title?: string;
	about?: string;
	tags?: string[];
};

export type MediaProbe = (file: string, type: FoundType) => Promise<Pick<FoundMedia, "duration" | "width" | "height" | "parts" | "moreParts" | "animations" | "acts">>;

/** What make_animation wrote for itself: the drawn characters and the like of one animation. */
const MADE = /^animation\/.+-[0-9a-f]{10}\.glb$/;
const MAX_PARTS = 30, MAX_ANIMATIONS = 20, MAX_NAME = 60;
/** A model's description, or the note beside it, above this is not read. */
const MAX_DESCRIPTION = 16 * 1024 * 1024, MAX_NOTE = 64 * 1024;

/** Lower-case words of a text, accents dropped, split at anything that is not a letter or digit and where camelCase or digits begin. */
export function pathWords(text: string): string[] {
	return text
		.normalize("NFD").replace(/\p{Mn}/gu, "")
		.replace(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/gu, " ")
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
}

/** The length of a video or audio file, and a video's picture size. Nothing for a file it cannot read. */
export const probeMedia: MediaProbe = async (file, type) => {
	if (type === "model") return probeModel(file).catch(() => ({}));
	if (type === "image" || type === "lut" || type === "building") return {};
	const input = new Input({ source: new FilePathSource(file), formats: ALL_FORMATS });
	try {
		const duration = await input.computeDuration();
		const video = type === "video" ? await input.getPrimaryVideoTrack() : null;
		return {
			...(duration > 0 && { duration: Math.round(duration * 1000) / 1000 }),
			...(video && { width: video.displayWidth, height: video.displayHeight }),
		};
	} catch {
		return {};
	} finally {
		input.dispose();
	}
};

/** The parts and animations a GLB or glTF names; nothing for the other formats. */
async function probeModel(file: string): ReturnType<MediaProbe> {
	const format = modelFormat(file);
	if (format !== "glb" && format !== "gltf") return {};
	const handle = await fs.open(file);
	try {
		const { size } = await handle.stat();
		const read = async (from: number, to: number) => {
			const bytes = new Uint8Array(to - from);
			const { bytesRead } = await handle.read(bytes, 0, bytes.length, from);
			return bytes.subarray(0, bytesRead);
		};
		const { from, to } = format === "glb" ? glbJsonRange(await read(0, 20)) : { from: 0, to: size };
		if (to > size || to - from > MAX_DESCRIPTION) return {};
		const text = await read(from, to), names = gltfNames(text).map((name) => name.slice(0, MAX_NAME));
		const { animations } = JSON.parse(new TextDecoder().decode(text)) as { animations?: unknown };
		const moves = Array.isArray(animations) ? animations.flatMap((each) => (typeof each?.name === "string" && each.name ? [each.name.slice(0, MAX_NAME)] : [])) : [];
		return {
			...(names.length > 0 && { parts: names.slice(0, MAX_PARTS) }), ...(names.length > MAX_PARTS && { moreParts: names.length - MAX_PARTS }),
			...(moves.length > 0 && { animations: moves.slice(0, MAX_ANIMATIONS) }),
			...(names.includes("Head") && names.some((name) => name === "ArmR" || name === "ArmL") && { acts: true as const }),
		};
	} finally {
		await handle.close();
	}
}

type Note = Pick<FoundMedia, "title" | "about" | "tags">;

/** What the .json file beside a model says of it, `{name?, about?, tags?}`; other files of that name say nothing. */
async function noteBeside(file: string): Promise<Note> {
	try {
		if ((await fs.stat(file)).size > MAX_NOTE) return {};
		const said = JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "")) as Record<string, unknown> | null;
		const text = (value: unknown, most: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, most) : undefined);
		const title = text(said?.name, 80), about = text(said?.about, 300);
		const tags = Array.isArray(said?.tags) ? said.tags.flatMap((tag) => text(tag, 40) ?? []).slice(0, 20) : [];
		return { ...(title && { title }), ...(about && { about }), ...(tags.length > 0 && { tags }) };
	} catch {
		return {};
	}
}

type Entry = { path: string; type: FoundType; size: number; mtimeMs: number; name: string[]; folders: string[]; note?: Note };

/** The type of a file by its name; null for one that is not looked for. */
// An `.hdr` is a picture: a 360° photo that lights a 3D scene.
const foundType = (name: string): FoundType | null => candidateType(name) ?? (isHdrFile({ name }) ? "image" : isModelFile({ name }) ? "model" : isLutFile({ name }) ? "lut" : isBuildingFile({ name }) ? "building" : null);

/** The files of a folder and the folders in it, those `typeOf` knows. Hidden files, links and the agent workspace's own folders are left out. */
async function walk<Type extends string>(root: string, start: string, skip: Set<string>, typeOf: (name: string) => Type | null): Promise<{ entries: (Omit<Entry, "type"> & { type: Type })[]; truncated: boolean }> {
	const entries: (Omit<Entry, "type"> & { type: Type })[] = [];
	const queue = [start];
	while (queue.length) {
		const dir = queue.shift()!;
		let items: Dirent[];
		try {
			items = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		const names = new Set(items.map(({ name }) => name));
		for (const item of items) {
			// Hidden files and links are left out: a link could lead outside the root.
			if (item.name.startsWith(".") || item.isSymbolicLink()) continue;
			const full = path.join(dir, item.name);
			if (item.isDirectory()) {
				if (item.name !== "node_modules" && !skip.has(full)) queue.push(full);
				continue;
			}
			const type = item.isFile() ? typeOf(item.name) : null;
			if (!type) continue;
			if (entries.length >= MAX_FILES) return { entries, truncated: true };
			const stat = await fs.stat(full).catch(() => null);
			if (!stat) continue;
			const relative = path.relative(root, full).split(path.sep).join("/");
			const folders = relative.split("/").slice(0, -1);
			const stem = item.name.replace(/\.[^.]+$/, "");
			const note = type === "model" && names.has(`${stem}.json`) ? await noteBeside(path.join(dir, `${stem}.json`)) : undefined;
			entries.push({
				path: relative, type, size: stat.size, mtimeMs: stat.mtimeMs, folders: folders.flatMap(pathWords),
				name: [stem, note?.title ?? "", note?.about ?? "", ...(note?.tags ?? [])].flatMap(pathWords), ...(note && { note }),
			});
		}
	}
	return { entries, truncated: false };
}

/** A folder under the files root, as real paths; `folder` is relative to the root, or an absolute path in it. */
export async function folderUnderRoot(filesRoot: string, folder?: string): Promise<{ root: string; start: string }> {
	const root = await fs.realpath(filesRoot);
	if (!folder) return { root, start: root };
	/** Whether `target` is the root or under it (a folder may be named `..cache`). */
	const underRoot = (target: string) => {
		const relative = path.relative(root, target);
		return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
	};
	const full = path.resolve(root, folder);
	if (!underRoot(full)) throw new Error(`The folder ${folder} is not under AGENT_FILES_ROOT.`);
	const start = await fs.realpath(full).catch(() => null);
	if (!start || !(await fs.stat(start)).isDirectory()) throw new Error(`No folder ${folder} under AGENT_FILES_ROOT.`);
	// Where it really is counts, as for the walk (which leaves links out): a linked folder must lead
	// to a folder under the root too.
	if (!underRoot(start)) throw new Error(`The folder ${folder} is not under AGENT_FILES_ROOT.`);
	return { root, start };
}

/** The folders of the agent workspace that hold no footage. */
async function workspaceOwn(workspace: string | undefined): Promise<Set<string>> {
	const own = workspace ? await fs.realpath(workspace).catch(() => null) : null;
	return new Set(own ? [...WORKSPACE_OWN].map((name) => path.join(own, name)) : []);
}

/** The files of a folder under the files root that `typeOf` knows, by their path under the root. */
export async function filesInFolder<Type extends string>({ filesRoot, workspace, folder, typeOf }: {
	filesRoot: string; workspace?: string; folder: string; typeOf: (name: string) => Type | null;
}): Promise<{ root: string; start: string; files: { path: string; type: Type }[]; truncated: boolean }> {
	const { root, start } = await folderUnderRoot(filesRoot, folder);
	const { entries, truncated } = await walk(root, start, await workspaceOwn(workspace), typeOf);
	return { root, start, files: entries.map(({ path, type }) => ({ path, type })), truncated };
}

/**
 * Media files under `filesRoot` whose path words start with the query's words, best first: more of the
 * query's words, words in the file name before words in its folders, then the newest. Without a query,
 * the newest files first. When nothing matches, `others` are the newest there are.
 */
export async function findMedia({ filesRoot, workspace, input, probe = probeMedia }: {
	filesRoot: string;
	workspace?: string;
	input: FindMediaInput;
	probe?: MediaProbe;
}): Promise<{ results: FoundMedia[]; found: number; truncated: boolean; others?: string[] }> {
	const { root, start } = await folderUnderRoot(filesRoot, input.folder);
	const { entries, truncated } = await walk(root, start, await workspaceOwn(workspace), foundType);
	const words = pathWords(input.query ?? "");
	const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(input.limit ?? DEFAULT_RESULTS)));

	const wanted = entries.filter((entry) => (!input.type || entry.type === input.type) && !MADE.test(entry.path));
	const ranked = wanted
		.map((entry) => {
			let matched = 0, score = 0;
			for (const word of words) {
				if (entry.name.some((part) => part.startsWith(word))) { matched++; score += 2; }
				else if (entry.folders.some((part) => part.startsWith(word))) { matched++; score += 1; }
			}
			return { entry, matched, score };
		})
		.filter(({ matched }) => !words.length || matched > 0)
		.sort((a, b) => b.matched - a.matched || b.score - a.score || b.entry.mtimeMs - a.entry.mtimeMs);

	const top = ranked.slice(0, limit);
	const results: FoundMedia[] = new Array(top.length);
	// A few files are read at a time.
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(4, top.length) }, async () => {
		while (next < top.length) {
			const index = next++;
			const { entry, matched } = top[index];
			const details = await probe(path.join(root, ...entry.path.split("/")), entry.type).catch(() => ({}));
			results[index] = {
				path: entry.path, type: entry.type, size: entry.size, modified: new Date(entry.mtimeMs).toISOString(),
				...(words.length > 0 && { matched }), ...entry.note, ...details,
			};
		}
	}));
	const others = ranked.length ? [] : wanted.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit).map((entry) => entry.path);
	return { results, found: ranked.length, truncated, ...(others.length > 0 && { others }) };
}
