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

async function walk(root: string, start: string, skip: Set<string>): Promise<{ entries: Entry[]; truncated: boolean }> {
	const entries: Entry[] = [];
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
			const type = item.isFile() ? candidateType(item.name) ?? (isLutFile(item) ? "lut" : null) : null;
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
	const root = await fs.realpath(filesRoot);
	let start = root;
	if (input.folder) {
		/** Whether `target` is the root or under it (a folder may be named `..cache`). */
		const underRoot = (target: string) => {
			const relative = path.relative(root, target);
			return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
		};
		const folder = path.resolve(root, input.folder);
		if (!underRoot(folder)) throw new Error(`The folder ${input.folder} is not under AGENT_FILES_ROOT.`);
		const real = await fs.realpath(folder).catch(() => null);
		if (!real || !(await fs.stat(real)).isDirectory()) throw new Error(`No folder ${input.folder} under AGENT_FILES_ROOT.`);
		// Where it really is counts, as for the walk (which leaves links out): a linked folder must lead
		// to a folder under the root too.
		if (!underRoot(real)) throw new Error(`The folder ${input.folder} is not under AGENT_FILES_ROOT.`);
		start = real;
	}
	const skip = new Set<string>();
	if (workspace) {
		const own = await fs.realpath(workspace).catch(() => null);
		if (own) for (const name of WORKSPACE_OWN) skip.add(path.join(own, name));
	}
	const { entries, truncated } = await walk(root, start, skip);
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
