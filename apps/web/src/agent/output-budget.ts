// Pictures made for agents (frame captures, range views, review pages) can always be made again, but
// over months of editing they pile up in the agent workspace. They are kept within a disk budget: each
// time one is published, the oldest others are removed until the rest fits. Nothing outside these
// folders is touched, and the one just published always stays. The sizes are read once and then kept
// up to date by the publishes themselves; a fresh look is taken at most every ten minutes.
import { promises as fs } from "node:fs";
import path from "node:path";

/** The workspace folders whose entries are made for agents and can be made again. */
export const OUTPUT_FOLDERS = ["frames", "views", "reviews"] as const;
const DEFAULT_LIMIT = 2_000_000_000;
const RESCAN_MS = 10 * 60_000;

/** `BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES`: the budget in bytes (default 2 GB); 0 keeps everything. */
export function outputLimit(value = process.env.BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES): number {
	const bytes = Number(value);
	return value !== undefined && value.trim() !== "" && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : DEFAULT_LIMIT;
}

type Entry = { file: string; bytes: number; mtimeMs: number };
type Index = { entries: Map<string, Entry>; scannedAt: number };
const indexes = new Map<string, Index>();

/** An entry's size and age: a file, or a folder of files (not followed through links). */
async function measure(workspace: string, file: string): Promise<Entry | null> {
	const full = path.join(workspace, file);
	const stat = await fs.lstat(full).catch(() => null);
	if (!stat || stat.isSymbolicLink()) return null;
	if (stat.isFile()) return { file, bytes: stat.size, mtimeMs: stat.mtimeMs };
	if (!stat.isDirectory()) return null;
	let bytes = 0;
	for (const name of await fs.readdir(full).catch(() => [] as string[])) {
		const inner = await fs.lstat(path.join(full, name)).catch(() => null);
		if (inner?.isFile()) bytes += inner.size;
	}
	return { file, bytes, mtimeMs: stat.mtimeMs };
}

async function scan(workspace: string): Promise<Index> {
	const entries = new Map<string, Entry>();
	for (const folder of OUTPUT_FOLDERS) {
		const names = await fs.readdir(path.join(workspace, folder)).catch(() => [] as string[]);
		for (const name of names) {
			// Staging folders and other hidden entries belong to jobs still running.
			if (name.startsWith(".")) continue;
			const entry = await measure(workspace, `${folder}/${name}`);
			if (entry) entries.set(entry.file, entry);
		}
	}
	return { entries, scannedAt: Date.now() };
}

/**
 * After `published` (a path such as `frames/<rev>` or `views/<rev>.png`, relative to the workspace) was
 * written: removes the oldest agent outputs until all of them fit the budget. Returns what it removed.
 */
export async function trimAgentOutputs(workspace: string, published: string, limit = outputLimit()): Promise<string[]> {
	if (!limit) return [];
	let index = indexes.get(workspace);
	if (!index || Date.now() - index.scannedAt > RESCAN_MS) indexes.set(workspace, index = await scan(workspace));
	else {
		const entry = await measure(workspace, published);
		if (entry) index.entries.set(published, entry);
		else index.entries.delete(published);
	}
	let used = 0;
	for (const entry of index.entries.values()) used += entry.bytes;
	const removed: string[] = [];
	for (const entry of [...index.entries.values()].sort((a, b) => a.mtimeMs - b.mtimeMs)) {
		if (used <= limit) break;
		if (entry.file === published) continue;
		const [folder] = entry.file.split("/");
		if (!(OUTPUT_FOLDERS as readonly string[]).includes(folder)) continue;
		const full = path.join(workspace, entry.file);
		const stat = await fs.lstat(full).catch(() => null);
		if (stat && !stat.isSymbolicLink()) await fs.rm(full, { recursive: stat.isDirectory(), force: true }).catch(() => {});
		if (await fs.lstat(full).then(() => true, () => false)) continue;
		index.entries.delete(entry.file);
		used -= entry.bytes;
		removed.push(entry.file);
	}
	return removed;
}

/** Trims after a publish without holding up its answer; a failure only leaves more files behind. */
export function trimAgentOutputsLater(workspace: string, published: string): void {
	void trimAgentOutputs(workspace, published).catch(() => {});
}

/** For tests: forget what was read about each workspace. */
export function resetOutputBudget(): void {
	indexes.clear();
}
