/**
 * Finds media files under AGENT_FILES_ROOT by the words of their path: the file name and its folders,
 * so a folder name works as a tag. It walks the folder on each call (nothing is cached or written), so a
 * file fetched a moment ago is found, and it reads the length of the video and audio it answers with.
 */
import type { Dirent } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";
import { isLutFile } from "@/media/media-utils";
import { type CandidateType, candidateType } from "./candidates";

/** At most this many media files are looked at; a larger folder is searched in part (`truncated`). */
export const MAX_FILES = 50_000;
export const MAX_RESULTS = 100;
const DEFAULT_RESULTS = 20;
/** Folders the agent workspace makes for itself (frames, proxies...): not footage, when the workspace is inside the root. */
const WORKSPACE_OWN = new Set(["frames", "exports", "proxies", "trash", "migrated", "sync", "edits", "drafts-applied", "draft-results", "projects"]);

/** What it finds: the files of clips, and LUTs for the `lut` effect. */
export type FoundType = CandidateType | "lut";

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
};

export type MediaProbe = (file: string, type: FoundType) => Promise<Pick<FoundMedia, "duration" | "width" | "height">>;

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
	if (type === "image" || type === "lut") return {};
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

type Entry = { path: string; type: FoundType; size: number; mtimeMs: number; name: string[]; folders: string[] };

/** The type of a file by its name; null for one that is not looked for. */
const foundType = (name: string): FoundType | null => candidateType(name) ?? (isLutFile({ name }) ? "lut" : null);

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
			entries.push({ path: relative, type, size: stat.size, mtimeMs: stat.mtimeMs, name: pathWords(item.name.replace(/\.[^.]+$/, "")), folders: folders.flatMap(pathWords) });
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
 * the newest files first.
 */
export async function findMedia({ filesRoot, workspace, input, probe = probeMedia }: {
	filesRoot: string;
	workspace?: string;
	input: FindMediaInput;
	probe?: MediaProbe;
}): Promise<{ results: FoundMedia[]; found: number; truncated: boolean }> {
	const { root, start } = await folderUnderRoot(filesRoot, input.folder);
	const { entries, truncated } = await walk(root, start, await workspaceOwn(workspace), foundType);
	const words = pathWords(input.query ?? "");
	const limit = Math.min(MAX_RESULTS, Math.max(1, Math.floor(input.limit ?? DEFAULT_RESULTS)));

	const ranked = entries
		.filter((entry) => !input.type || entry.type === input.type)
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
				...(words.length > 0 && { matched }), ...details,
			};
		}
	}));
	return { results, found: ranked.length, truncated };
}
