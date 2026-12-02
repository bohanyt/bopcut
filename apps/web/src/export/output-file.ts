// Where an export is written while it encodes. In the browser's private storage (the origin private
// file system) the video goes to a file on disk as it is made, so a long export does not hold the
// whole video in memory and is not capped at 4 GiB; the download and the upload to the server then
// read that file. Where that storage is missing (a page served over plain HTTP, an older browser)
// the video is held in memory as before.
//
// Each file is held by a Web Lock while its tab uses it. Every export first removes the files no tab
// holds any more (left by a tab that closed), so nothing piles up without a timer or a poll.
import { BufferTarget, StreamTarget, type StreamTargetChunk, type Target } from "mediabunny";

const FOLDER = "exports";
const LOCK_PREFIX = "bopcut-export-file:";
/** How long a downloaded file is kept: the browser reads it from disk while it saves the download. */
export const DOWNLOAD_HOLD_MS = 10 * 60_000;
/** Without Web Locks no tab can tell which files another tab still uses: only files this old go. */
const STALE_MS = 24 * 60 * 60_000;

// The parts of the browser's storage and locks used here (navigator.storage, navigator.locks).
type ExportFileHandle = {
	getFile(): Promise<File>;
	createWritable?(): Promise<WritableStream<StreamTargetChunk>>;
};
type ExportFolder = {
	getFileHandle(name: string, options?: { create?: boolean }): Promise<ExportFileHandle>;
	removeEntry(name: string): Promise<void>;
	keys(): AsyncIterable<string>;
};
export type ExportStorage = {
	getDirectory(): Promise<{ getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<ExportFolder> }>;
};
export type ExportLocks = {
	request(name: string, callback: () => Promise<void>): Promise<unknown>;
	query(): Promise<{ held?: { name?: string }[] }>;
};

export type ExportOutput = {
	target: Target;
	/** Written to a file as it encodes (else held in memory until it is finalized). */
	onDisk: boolean;
	/** The finished video, once the output is finalized (null when there is none). */
	file(): Promise<Blob | null>;
	/** Removes what was written, once `closed` (the output's cancel) has settled. */
	discard(closed?: Promise<unknown>): Promise<void>;
};

type Place = { directory: ExportFolder; name: string; unlock: () => void };

/** The file behind each finished video on disk, to remove it once it is used. */
const places = new WeakMap<Blob, Place>();

function inMemory(): ExportOutput {
	const target = new BufferTarget();
	return {
		target,
		onDisk: false,
		file: async () => (target.buffer ? new Blob([target.buffer]) : null),
		discard: async () => {},
	};
}

const defaultStorage = (): ExportStorage | undefined =>
	typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function" ? navigator.storage : undefined;

const defaultLocks = (): ExportLocks | undefined =>
	typeof navigator !== "undefined" && typeof navigator.locks?.request === "function" ? navigator.locks : undefined;

/** Holds the lock `name` until the returned function is called. */
async function hold({ locks, name }: { locks: ExportLocks | undefined; name: string }): Promise<() => void> {
	if (!locks) return () => {};
	const granted = Promise.withResolvers<void>();
	const released = Promise.withResolvers<void>();
	locks.request(LOCK_PREFIX + name, () => {
		granted.resolve();
		return released.promise;
	}).catch(granted.reject);
	await granted.promise;
	return () => released.resolve();
}

async function remove({ directory, name, unlock }: Place): Promise<void> {
	try {
		await directory.removeEntry(name);
	} catch {
		// Already gone.
	} finally {
		unlock();
	}
}

/** Removes the files in `directory` no tab uses any more. */
async function sweep({ directory, locks, now }: { directory: ExportFolder; locks: ExportLocks | undefined; now: number }) {
	const held = locks ? new Set(((await locks.query()).held ?? []).map((lock) => lock.name)) : null;
	const names: string[] = [];
	for await (const name of directory.keys()) names.push(name);
	for (const name of names) {
		const inUse = held ? held.has(LOCK_PREFIX + name) : !(now - Number.parseInt(name, 10) > STALE_MS);
		if (!inUse) await directory.removeEntry(name).catch(() => {});
	}
}

/**
 * The target an export of `extension` writes to: a new file on disk where the browser has its
 * private storage, else memory. Setting up the file never fails the export: it falls back to memory.
 */
export async function createExportOutput({
	extension,
	storage = defaultStorage(),
	locks = defaultLocks(),
	now = Date.now(),
}: {
	extension: string;
	storage?: ExportStorage;
	locks?: ExportLocks;
	now?: number;
}): Promise<ExportOutput> {
	if (!storage) return inMemory();
	let place: Place | undefined;
	try {
		const directory = await (await storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
		await sweep({ directory, locks, now });
		const name = `${now}-${crypto.randomUUID()}.${extension}`;
		place = { directory, name, unlock: await hold({ locks, name }) };
		const handle = await directory.getFileHandle(name, { create: true });
		if (typeof handle.createWritable !== "function") throw new Error("This browser cannot write files in its storage");
		const writable = await handle.createWritable();
		const written = place;
		return {
			// Chunked: few, large writes; at most two chunks (16 MiB each) are held in memory.
			target: new StreamTarget(writable, { chunked: true }),
			onDisk: true,
			file: async () => {
				const file = await handle.getFile();
				places.set(file, written);
				return file;
			},
			discard: async (closed) => {
				await closed;
				// Never started: the output did not take the stream, so nothing closes it.
				if (!writable.locked) await writable.abort().catch(() => {});
				await remove(written);
			},
		};
	} catch (error) {
		if (place) await remove(place);
		console.warn("Export writes to memory: no file in browser storage.", error);
		return inMemory();
	}
}

/**
 * Removes a finished video's file once it is used (`afterMs` later: a download still reads it).
 * Does nothing for a video held in memory, or one already released.
 */
export function releaseExportFile({ file, afterMs = 0 }: { file: Blob | null | undefined; afterMs?: number }): void {
	const place = file && places.get(file);
	if (!file || !place) return;
	places.delete(file);
	if (afterMs > 0) setTimeout(() => void remove(place), afterMs);
	else void remove(place);
}
