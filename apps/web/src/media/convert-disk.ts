import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownedJobName, recoverScratch } from "@/agent/job-scratch";
import { RetrievalError } from "@/retrieval/server-errors";
import { dataRoot } from "@/services/storage/server/files";

// Disk space for the conversions on the editor's server (GIFs and videos the browser cannot decode): checked
// before a file is sent, a full disk said as such, and the scratch of a conversion that crashed removed.

const MIB = 1024 * 1024;
/** Left free on each drive a conversion writes to, as for reviews (agent/review-limits). */
export const CONVERT_RESERVE_BYTES = 2 * 1024 ** 3;

/** The free bytes for this process on a folder's drive, and which drive it is; null when it cannot be told. */
export type FreeSpace = (dir: string) => Promise<{ free: number; drive: string } | null>;

/** Measured at the nearest folder that exists, since the data folder may not be made yet. */
export const freeSpace: FreeSpace = async (dir) => {
	for (let at = path.resolve(dir); ; at = path.dirname(at)) {
		try {
			const [stats, info] = await Promise.all([fs.statfs(at), fs.stat(at)]);
			return { free: Number(stats.bavail) * Number(stats.bsize), drive: String(info.dev) };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT" || path.dirname(at) === at) return null;
		}
	}
};

const mb = (bytes: number, round: (value: number) => number) => round(bytes / MIB);

export const notEnoughSpace = (free: number, needed: number) =>
	`Not enough free disk space to convert this file: ${mb(needed, Math.ceil)} MB needed, ${mb(free, Math.floor)} MB free. Free some space, then import again.`;
export const diskFilled = (free: number | null) =>
	`The disk filled up while the file was converted${free === null ? "" : ` (${mb(free, Math.floor)} MB free)`}. Free some space, then import again.`;

/** Where conversions keep their files while they run (see convertScratch). */
export const defaultConvertScratchRoot = () => path.join(os.tmpdir(), "bopcut-convert");

/**
 * Why a file of `size` bytes cannot be converted for lack of space, or null. The file is written to the
 * scratch folder's drive whole, so it must fit there with CONVERT_RESERVE_BYTES to spare; the data folder's
 * drive, where the editor then stores the converted file, keeps the reserve too (both count once on one
 * drive). The converted file's size is not guessed: for the codecs converted it is usually a small share
 * of the source, and a disk that fills while it is written is said by diskFilled. A drive that cannot be
 * measured is not checked.
 */
export async function convertSpaceProblem({ size, scratchRoot, data = dataRoot(), measure = freeSpace }: {
	size: number;
	scratchRoot: string;
	data?: string;
	measure?: FreeSpace;
}): Promise<string | null> {
	const drives = new Map<string, { free: number; needed: number }>();
	for (const [dir, bytes] of [[scratchRoot, size], [data, 0]] as const) {
		const space = await measure(dir);
		if (!space) continue;
		const drive = drives.get(space.drive) ?? { free: space.free, needed: CONVERT_RESERVE_BYTES };
		drive.needed += bytes;
		drives.set(space.drive, drive);
	}
	for (const { free, needed } of drives.values()) if (free < needed) return notEnoughSpace(free, needed);
	return null;
}

const DISK_FULL_CODES = new Set(["ENOSPC", "EDQUOT"]);
/** A write that found the disk full: from Node, or in FFmpeg's error. */
export function isDiskFull(error: unknown): boolean {
	if (DISK_FULL_CODES.has((error as NodeJS.ErrnoException)?.code ?? "")) return true;
	return error instanceof RetrievalError && /No space left on device|Disk quota exceeded/i.test(error.message);
}

const SCRATCH_NAME = /^((?:gif|convert)-[a-f0-9-]{36})\.([a-f0-9]{16})\.([1-9]\d*)$/;
export const removeFolder = (dir: string) => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

/** The folders conversions made before they had owners (fs.mkdtemp in the temp folder). */
const LEGACY_NAME = /^oc-(?:gif|convert)-[A-Za-z0-9]{6}$/;
/** Far past the longest conversion (180 minutes by default) and its sending. */
const LEGACY_AGE_MS = 24 * 60 * 60_000;
const legacySwept = new Set<string>();

/**
 * Removes what conversions that are gone left behind, before the space for a new one is measured, so a
 * crash's leftovers never keep the disk too full to convert: folders under `root` of a server that is gone
 * (it crashed or was closed mid-conversion), and, once per server, folders of the older unnamed kind in
 * `legacyDir` untouched for a day. A folder still held by another program stays for a later try.
 */
export async function recoverConvertScratch(root: string, { legacyDir = os.tmpdir(), now = Date.now() }: { legacyDir?: string; now?: number } = {}): Promise<void> {
	await recoverScratch(root, SCRATCH_NAME, removeFolder).catch(() => {});
	if (legacySwept.has(legacyDir)) return;
	legacySwept.add(legacyDir);
	const entries = await fs.readdir(legacyDir, { withFileTypes: true }).catch(() => []);
	for (const entry of entries) {
		if (!entry.isDirectory() || !LEGACY_NAME.test(entry.name)) continue;
		const dir = path.join(legacyDir, entry.name);
		const stats = await fs.stat(dir).catch(() => null);
		if (stats && now - stats.mtimeMs > LEGACY_AGE_MS) await removeFolder(dir).catch(() => {});
	}
}

/** A new folder for one conversion under `root`, named for this server process (see recoverConvertScratch). */
export async function convertScratch(kind: "gif" | "convert", root: string): Promise<string> {
	await fs.mkdir(root, { recursive: true });
	const dir = path.join(root, ownedJobName(`${kind}-${randomUUID()}`));
	await fs.mkdir(dir);
	return dir;
}
