// What bopcut keeps on this computer and how big each part is, for the Storage card of the Setup tab. It is
// measured when the card asks, never before: walking every file of the folders takes a moment.
import { promises as fs } from "node:fs";
import path from "node:path";
import { dataRoot, isRetiredProjectName } from "./files";
import { readProjectSummary } from "./projects";
import { likelySameBytes } from "./same-media";

/** A folder's size; `whole` false when the walk stopped at its time limit (the size is then at least this). */
export type FolderSize = { bytes: number; whole: boolean };

export type StorageUsage = {
	/** Each project's folder (timeline, media, words, earlier versions), biggest first. */
	projects: { id: string; name: string; bytes: number; versions: number }[];
	/** Light copies for smooth scrubbing: made again when they are needed. */
	proxies: number;
	/** Pictures captured for agents (frames): taken again when they are needed. */
	frames: number;
	/** Finished videos in the exports folder: the person's own, never cleared here. */
	exports: number;
	/** Deleted projects whose files could not be removed yet. */
	trash: number;
	/** bopcut's own folder, without the data and workspace folders above; null when it is not found. */
	app: FolderSize | null;
	/** Bytes counted more than once above: media that several projects share (see shared-media.ts). */
	shared: number;
	/** What merging media stored more than once frees at most (see same-media.ts). */
	same: number;
	/** Every size is whole (no walk stopped at its time limit). */
	whole: boolean;
};

const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;
/** Pictures for agents younger than this may be in use by an agent that is looking at them now. */
export const FRAMES_IN_USE_MS = 10 * 60_000;

/** Files with several names seen so far, and the bytes of each further name met. */
type SharedFiles = { seen: Set<string>; bytes: number };

/** The size of every file under `root` (links not followed), `skip`ping these folders; 0 when it is not there. */
export async function folderSize(root: string, { skip = [], deadline = Infinity, shared }: { skip?: string[]; deadline?: number; shared?: SharedFiles } = {}): Promise<FolderSize> {
	const skipped = new Set(skip.map((folder) => path.resolve(folder).toLowerCase()));
	let bytes = 0;
	let whole = true;
	const queue = [root];
	// A few folders read at once: a disk answers faster than one at a time, and the server stays free.
	const worker = async () => {
		for (let folder = queue.pop(); folder !== undefined; folder = queue.pop()) {
			if (Date.now() > deadline) {
				whole = false;
				return;
			}
			const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
			for (const entry of entries) {
				const full = path.join(folder, entry.name);
				if (entry.isDirectory()) {
					if (!skipped.has(path.resolve(full).toLowerCase())) queue.push(full);
				} else if (entry.isFile()) {
					const stat = await fs.lstat(full, { bigint: true }).catch(() => null);
					if (!stat) continue;
					bytes += Number(stat.size);
					if (!shared || Number(stat.nlink) < 2) continue;
					const file = `${stat.dev}:${stat.ino}`;
					if (shared.seen.has(file)) shared.bytes += Number(stat.size);
					shared.seen.add(file);
				}
			}
		}
	};
	// Workers that find the queue empty while another still reads a folder start again until all are done.
	while (queue.length && whole) await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
	return { bytes, whole };
}

/** bopcut's own folder: the one above the editor's server that holds its launcher, or null. */
export async function appFolder(from = process.cwd()): Promise<string | null> {
	for (let folder = path.resolve(from), steps = 0; steps < 10; steps++) {
		if (await fs.access(path.join(folder, "script", "start-local.mjs")).then(() => true, () => false)) return folder;
		const parent = path.dirname(folder);
		if (parent === folder) break;
		folder = parent;
	}
	return null;
}

/** `from`: a folder inside bopcut's own, where the search for it starts (the server's, by default). */
export async function storageUsage({ workspace, timeLimitMs = 20_000, from }: { workspace: string; timeLimitMs?: number; from?: string }): Promise<StorageUsage> {
	const data = dataRoot();
	const deadline = Date.now() + timeLimitMs;
	const ids = (await fs.readdir(path.join(data, "projects")).catch(() => [] as string[])).filter((id) => PROJECT_ID.test(id));
	const app = await appFolder(from);
	const sized = (folder: string, skip?: string[]) => folderSize(folder, { skip, deadline });
	const shared: SharedFiles = { seen: new Set(), bytes: 0 };
	const [projects, proxies, frames, exports, trash, appSize, same] = await Promise.all([
		Promise.all(ids.map(async (id) => {
			const folder = path.join(data, "projects", id);
			// The name first: reading it can write the project's summary file, which then counts.
			const summary = await readProjectSummary(id).catch(() => null);
			const [all, versions] = await Promise.all([folderSize(folder, { deadline, shared }), sized(path.join(folder, "versions"))]);
			return { id, name: summary?.metadata.name || id, bytes: all.bytes, versions: versions.bytes, whole: all.whole };
		})),
		sized(path.join(data, "proxies")),
		sized(path.join(workspace, "frames")),
		sized(path.join(workspace, "exports")),
		sized(path.join(data, "trash")),
		app ? sized(app, [data, workspace]) : Promise.resolve(null),
		likelySameBytes(),
	]);
	const parts = [...projects, proxies, frames, exports, trash, ...(appSize ? [appSize] : [])];
	return {
		projects: projects.sort((a, b) => b.bytes - a.bytes).map(({ id, name, bytes, versions }) => ({ id, name, bytes, versions })),
		proxies: proxies.bytes,
		frames: frames.bytes,
		exports: exports.bytes,
		trash: trash.bytes,
		app: appSize,
		shared: shared.bytes,
		same,
		whole: parts.every((part) => part.whole),
	};
}

/**
 * Clears what bopcut makes again: pictures for agents not taken in the last minutes (an agent may be looking
 * at newer ones), and deleted projects left in the trash. Answers the bytes freed.
 */
export async function clearRemakeable(what: "frames" | "trash", { workspace, now = Date.now() }: { workspace: string; now?: number }): Promise<number> {
	const folder = what === "frames" ? path.join(workspace, "frames") : path.join(dataRoot(), "trash");
	let freed = 0;
	for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
		const full = path.join(folder, entry.name);
		// Only what bopcut put there: frame folders (and their staging), retired project folders.
		if (what === "trash" ? !entry.isDirectory() || !isRetiredProjectName(entry.name) : !entry.isDirectory()) continue;
		if (what === "frames") {
			const { mtimeMs } = await fs.stat(full).catch(() => ({ mtimeMs: now }));
			if (now - mtimeMs < FRAMES_IN_USE_MS) continue;
		}
		const { bytes } = await folderSize(full);
		const removed = await fs.rm(full, { recursive: true, force: true }).then(() => true, (error) => {
			console.error(`Could not clear ${full}:`, error);
			return false;
		});
		if (removed) freed += bytes;
	}
	return freed;
}
