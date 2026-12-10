// A media file is either in memory (a `File`: just imported, or read whole) or saved on the server
// and read from there in parts (`RemoteMediaFile`), so opening a project does not copy every video
// into the browser (#54). Code that only describes a file reads `name`, `type`, `size` and
// `lastModified`, which both have; code that reads its bytes goes through the helpers here.
import { BlobSource, StreamSource, type Source } from "mediabunny";

/** A saved media file the editor reads from the server with HTTP range requests instead of holding a copy. */
export class RemoteMediaFile {
	readonly name: string;
	readonly type: string;
	readonly size: number;
	readonly lastModified: number;
	/** Where the server serves the file; it answers Range requests. */
	readonly url: string;
	/** The server's revision of the file when it was opened (`X-Media-Revision`), when known. */
	readonly revision?: string;
	/**
	 * When the file on the server was last written (ms, `X-File-Modified`) at the time it was opened,
	 * when known. A read that finds another time, or another size, is of a file changed since.
	 */
	readonly modified?: number;

	constructor({ name, type, size, lastModified, url, revision, modified }: {
		name: string;
		type: string;
		size: number;
		lastModified: number;
		url: string;
		revision?: string;
		modified?: number;
	}) {
		this.name = name;
		this.type = type;
		this.size = size;
		this.lastModified = lastModified;
		this.url = url;
		this.revision = revision;
		this.modified = modified;
	}
}

export type MediaFile = File | RemoteMediaFile;

export const isRemoteMediaFile = (file: unknown): file is RemoteMediaFile => file instanceof RemoteMediaFile;

/**
 * A request the network failed is sent again twice, after half a second and a second, then the read
 * fails (mediabunny's default retries forever). A server's answer, such as a missing file, is not retried.
 */
const retryDelay = (attempts: number): number | null => attempts < 3 ? attempts * 0.5 : null;

/**
 * Where a reader of the file gets its bytes, in the form a worker can receive: the server's URL (made
 * absolute, as a worker resolves paths against its own script), or the file in memory.
 */
export type MediaFileHandle = { url: string; size: number; name: string; modified?: number } | { blob: Blob };

export function mediaFileHandle(file: Blob | RemoteMediaFile): MediaFileHandle {
	if (!isRemoteMediaFile(file)) return { blob: file };
	const base = globalThis.location?.href;
	return {
		url: base ? new URL(file.url, base).href : file.url,
		size: file.size,
		name: file.name,
		...(file.modified !== undefined && { modified: file.modified }),
	};
}

/**
 * A mediabunny source for the file: its parts over HTTP for a saved file, else the file in memory.
 * `maxCacheSize` bounds what the source keeps of it in memory. The sources of one saved file share
 * what they read (readShared): the picture and the sound of a video are read once, not once each.
 */
export function mediaSource(file: Blob | RemoteMediaFile | MediaFileHandle, { maxCacheSize }: { maxCacheSize?: number } = {}): Source {
	if (isRemoteMediaFile(file)) {
		return new StreamSource({
			getSize: () => file.size,
			read: (start, end) => readShared(file, start, end),
			maxCacheSize: maxCacheSize ?? 2 * SHARED_BLOCK_BYTES,
		});
	}
	const handle = file instanceof Blob ? mediaFileHandle(file) : file;
	if ("blob" in handle) return new BlobSource(handle.blob, maxCacheSize === undefined ? undefined : { maxCacheSize });
	// In a worker: read as in the editor, with the same retries and stall limit.
	const { url, size, name, modified } = handle;
	return mediaSource(new RemoteMediaFile({ name, type: "", size, lastModified: 0, url, modified }), { maxCacheSize });
}

/**
 * A saved file could not be read (after any retries): the server answered that it cannot be, the
 * reply stopped or was cut short, or the server could not be reached. Reading the file another way
 * would fail the same way.
 */
export class MediaReadError extends Error {}

/** A server's answer about a saved file (such as that it is missing): final, never asked again. */
class MediaAnswer extends MediaReadError {}

/**
 * Asks again (as retryDelay says) when the read failed on the way; a server's answer is final, and so
 * is the caller's `signal` stopping it. (Browsers fail a fetch with a TypeError, other runtimes with
 * their own errors.)
 */
async function withRetries<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	for (let attempts = 1; ; attempts++) {
		try {
			return await read();
		} catch (error) {
			if (signal?.aborted) throw error;
			const delay = error instanceof MediaAnswer ? null : retryDelay(attempts);
			if (delay === null) {
				throw error instanceof MediaReadError ? error : new MediaReadError(error instanceof Error ? error.message : String(error), { cause: error });
			}
			await pause(delay * 1000, signal);
			if (signal?.aborted) throw error;
		}
	}
}

/** Waits `ms`, or less when `signal` stops it first. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const stop = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", stop);
			resolve();
		}, ms);
		signal?.addEventListener("abort", stop, { once: true });
	});
}

/**
 * How long a read from the server may go without a byte before it counts as stalled and is given up
 * (and, for playback and export, asked again): an export waits at most about three times this on a
 * file the server stopped sending. Tests shorten it.
 */
export const mediaReadLimits = { stalledMs: 10_000 };

/** Saved files found changed on the server since they were opened, and the error their reads fail with. */
const changedFiles = new WeakMap<RemoteMediaFile, MediaAnswer>();

/**
 * Fails when the reply is of a file other than the one opened (replaced or rewritten on the server
 * since), so a reader never gets part of the old file and part of the new; every later read then
 * fails at once. Opening the project again opens the file as it is now.
 */
function checkUnchanged(file: RemoteMediaFile, response: Response): void {
	const size = response.headers.get("X-File-Size") ?? response.headers.get("Content-Range")?.split("/")[1];
	const modified = response.headers.get("X-File-Modified");
	if ((size == null || size === "*" || Number(size) === file.size) &&
		(modified == null || file.modified === undefined || Number(modified) === file.modified)) return;
	const error = new MediaAnswer(`Media ${file.name} changed on the server since the project was opened. Open the project again.`);
	changedFiles.set(file, error);
	forgetBlocksOf(file);
	throw error;
}

/**
 * Gives up a read of `file` from the server once it goes mediaReadLimits.stalledMs without a byte:
 * `waitForBytes` starts the wait again as bytes arrive, `signal` (with the caller's) stops the read, and
 * `failure` is the error the read then ends with.
 */
function watchForStall(file: { name: string }, signal: AbortSignal | undefined) {
	const stalled = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const waitForBytes = () => {
		clearTimeout(timer);
		timer = setTimeout(() => stalled.abort(), mediaReadLimits.stalledMs);
	};
	waitForBytes();
	return {
		signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal,
		waitForBytes,
		failure: (error: unknown) =>
			stalled.signal.aborted && !signal?.aborted ? new MediaReadError(`Media ${file.name} stopped arriving from the server`) : error,
		done: () => clearTimeout(timer),
	};
}

/** Bytes [start, end) of the saved file, which must lie within it. */
async function readRange(file: RemoteMediaFile, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	const changed = changedFiles.get(file);
	if (changed) throw changed;
	const stall = watchForStall(file, signal);
	try {
		const response = await fetch(file.url, {
			headers: { Range: `bytes=${start}-${end - 1}` },
			cache: "no-store",
			signal: stall.signal,
		});
		if (response.status !== 206 && response.status !== 200) {
			await response.body?.cancel().catch(() => {});
			throw new MediaAnswer(`Media ${file.name} cannot be read (${response.status})`);
		}
		// A server that ignored the range sends the whole file: only the part asked for is kept, and
		// the rest is not waited for.
		const whole = response.status === 200;
		const reader = response.body?.getReader();
		const bytes = new Uint8Array(end - start);
		let at = whole ? 0 : start;
		try {
			checkUnchanged(file, response);
			while (reader) {
				stall.waitForBytes();
				const { done, value } = await reader.read();
				if (done) break;
				const from = Math.max(at, start);
				const to = Math.min(at + value.length, end);
				if (to > from) bytes.set(value.subarray(from - at, to - at), from - start);
				at += value.length;
				if (whole && at >= end) break;
			}
		} finally {
			if (whole || at < end) void reader?.cancel().catch(() => {});
		}
		if (at < end) throw new MediaAnswer(`Media ${file.name} cannot be read (its reply was cut short)`);
		return bytes;
	} catch (error) {
		throw stall.failure(error);
	} finally {
		stall.done();
	}
}

/** Bytes [start, end) of the file (fewer at its end). */
export async function readMediaBytes(file: MediaFile, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	const from = Math.max(0, Math.min(start, file.size));
	const to = Math.max(from, Math.min(end, file.size));
	if (to === from) return new Uint8Array(0);
	if (!isRemoteMediaFile(file)) return new Uint8Array(await file.slice(from, to).arrayBuffer());
	return readRange(file, from, to, signal);
}

/**
 * Fails as a read of the file would when it can no longer be read: a saved file removed from the
 * server, or changed there since it was opened. One byte is asked for; a file in memory always passes.
 */
export async function checkMediaFileReadable(file: MediaFile, signal?: AbortSignal): Promise<void> {
	if (!isRemoteMediaFile(file) || file.size === 0) return;
	await withRetries(() => readRange(file, 0, 1, signal), signal);
}

/**
 * The editor's first read of a saved file, when a project opens: one byte of a video or sound file
 * (`range`), which tells its size and revision, or a small file (an image, a 3D model) whole. Bounded
 * as every other read of a saved file: a reply that goes mediaReadLimits.stalledMs without a byte is
 * given up and the request is asked again twice; a server's answer that is not ok is final. `body`
 * is there when the server sent the file whole (for a range read, a server that ignored the range).
 */
export async function openSavedMedia({ url, name, range, signal }: {
	url: string; name: string; range: boolean; signal?: AbortSignal;
}): Promise<{ status: number; headers: Headers; body?: Blob }> {
	return withRetries(async () => {
		const stall = watchForStall({ name }, signal);
		try {
			const response = await fetch(url, { signal: stall.signal, ...(range && { headers: { Range: "bytes=0-0" }, cache: "no-store" as const }) });
			if (!response.ok) {
				await response.body?.cancel().catch(() => {});
				throw new MediaAnswer(`Media ${name} cannot be read (${response.status})`);
			}
			if (response.status === 206) {
				await response.body?.cancel().catch(() => {});
				return { status: response.status, headers: response.headers };
			}
			// Only the count of arriving bytes is watched; the browser keeps them, as for any download. A
			// stall ends the body's reading too, whether or not the fetch stops its body when aborted (the
			// counting step fails; a pipe's own signal is not honoured by every runtime).
			stall.waitForBytes();
			let fail: ((reason: unknown) => void) | undefined;
			const counted = new TransformStream<Uint8Array, Uint8Array>({
				start(controller) {
					fail = (reason) => controller.error(reason);
				},
				transform(chunk, controller) {
					stall.waitForBytes();
					controller.enqueue(chunk);
				},
			});
			const stop = () => fail?.(stall.signal.reason);
			stall.signal.addEventListener("abort", stop, { once: true });
			if (stall.signal.aborted) stop();
			try {
				const body = response.body?.pipeThrough(counted);
				return { status: response.status, headers: response.headers, body: await new Response(body).blob() };
			} finally {
				stall.signal.removeEventListener("abort", stop);
			}
		} catch (error) {
			throw stall.failure(error);
		} finally {
			stall.done();
		}
	}, signal);
}

// What the sources of saved files read, in blocks shared by all sources of one file: the decoders of
// a video's picture and of its sound move through the file together (in playback and export), and
// the second finds what the first read. The least recently read blocks of all files go first.
export const SHARED_BLOCK_BYTES = 1024 * 1024;
/** Blocks asked for in one request: about a second of a high-bitrate video. */
const SHARED_RUN_BLOCKS = 4;
/** How far ahead of a reader going through the file in order its next blocks are asked for. */
const SHARED_AHEAD_BLOCKS = 2 * SHARED_RUN_BLOCKS;
export const SHARED_CACHE_BLOCKS = 64;
type Bytes = Uint8Array<ArrayBuffer>;
/** Each block's bytes, or their read while it is on its way. */
const sharedBlocks = new Map<string, Bytes | Promise<Bytes>>();
const fileKeys = new WeakMap<RemoteMediaFile, number>();
let nextFileKey = 0;

function sharedBlock(file: RemoteMediaFile, index: number): Bytes | Promise<Bytes> {
	let fileKey = fileKeys.get(file);
	if (fileKey === undefined) fileKeys.set(file, fileKey = nextFileKey++);
	const keyOf = (block: number) => `${fileKey}:${block}`;
	const blocks = Math.ceil(file.size / SHARED_BLOCK_BYTES);
	/** Asks for the blocks from `first` on, up to one that is already there or the end of the file, in one request. */
	const readRun = (first: number) => {
		let count = 1;
		while (count < SHARED_RUN_BLOCKS && first + count < blocks && !sharedBlocks.has(keyOf(first + count))) count++;
		const start = first * SHARED_BLOCK_BYTES;
		const run = withRetries(() => readRange(file, start, Math.min(file.size, start + count * SHARED_BLOCK_BYTES)));
		return Array.from({ length: count }, (_, offset) => {
			const key = keyOf(first + offset);
			const block = run.then((bytes) => {
				const data = bytes.slice(offset * SHARED_BLOCK_BYTES, (offset + 1) * SHARED_BLOCK_BYTES);
				// From now on the block is read without waiting.
				if (sharedBlocks.get(key) === block) sharedBlocks.set(key, data);
				return data;
			});
			// A failed read is not kept: the next read asks again.
			block.catch(() => { if (sharedBlocks.get(key) === block) sharedBlocks.delete(key); });
			sharedBlocks.set(key, block);
			return block;
		})[0];
	};
	let block = sharedBlocks.get(keyOf(index));
	if (block) {
		sharedBlocks.delete(keyOf(index));
		sharedBlocks.set(keyOf(index), block);
	} else {
		block = readRun(index);
	}
	// A reader going through the file in order has the next blocks asked for while it uses these.
	if (sharedBlocks.has(keyOf(index - 1))) {
		for (let next = index + 1; next <= index + SHARED_AHEAD_BLOCKS && next < blocks; next++) {
			if (!sharedBlocks.has(keyOf(next))) readRun(next).catch(() => {});
		}
	}
	for (const key of sharedBlocks.keys()) {
		if (sharedBlocks.size <= SHARED_CACHE_BLOCKS) break;
		sharedBlocks.delete(key);
	}
	// Answered even when the trim above dropped it already.
	return block;
}

/** Lets go of the shared blocks of one file. */
function forgetBlocksOf(file: RemoteMediaFile): void {
	const fileKey = fileKeys.get(file);
	if (fileKey === undefined) return;
	fileKeys.delete(file);
	const prefix = `${fileKey}:`;
	for (const key of sharedBlocks.keys()) if (key.startsWith(prefix)) sharedBlocks.delete(key);
}

/** Lets go of every shared block, when the project's media are let go of. */
export function forgetSharedReads(): void {
	sharedBlocks.clear();
}

/**
 * Bytes [start, end) of a saved file, through the shared blocks: at once when they are all there, as
 * they mostly are for a reader going through the file in order.
 */
export function readShared(file: RemoteMediaFile, start: number, end: number): Bytes | Promise<Bytes> {
	// A file found changed on the server fails at once, also where its blocks were read before, so a
	// reader never gets part of the old file after the change is known.
	const changed = changedFiles.get(file);
	if (changed) {
		forgetBlocksOf(file);
		return Promise.reject(changed);
	}
	const first = Math.floor(start / SHARED_BLOCK_BYTES);
	const blocks = Array.from({ length: Math.floor((end - 1) / SHARED_BLOCK_BYTES) - first + 1 }, (_, n) => sharedBlock(file, first + n));
	const join = (parts: Bytes[]) => {
		// Blocks that arrived after the change was found by another read are not answered either.
		const changedSince = changedFiles.get(file);
		if (changedSince) throw changedSince;
		if (parts.length === 1) return parts[0].slice(start - first * SHARED_BLOCK_BYTES, end - first * SHARED_BLOCK_BYTES);
		const bytes = new Uint8Array(end - start);
		for (const [n, part] of parts.entries()) {
			const partStart = (first + n) * SHARED_BLOCK_BYTES;
			const from = Math.max(start, partStart);
			const to = Math.min(end, partStart + part.length);
			bytes.set(part.subarray(from - partStart, to - partStart), from - start);
		}
		return bytes;
	};
	return blocks.every((block) => block instanceof Uint8Array)
		? join(blocks as Bytes[])
		: Promise.all(blocks).then(join);
}

const kept = new WeakMap<RemoteMediaFile, File>();

/**
 * The whole file in memory, for the few readers that need all of it at once (comparing two files
 * byte for byte, decoding a sound whole, a 3D model). A saved file is fetched again on every call and
 * nothing keeps the copy, unless it was kept (keepMediaFileCopy). A reply that stops (see
 * mediaReadLimits), is cut short, or is of the file changed since it was opened fails the read.
 */
export async function wholeMediaFile(file: MediaFile, signal?: AbortSignal): Promise<File> {
	if (!isRemoteMediaFile(file)) return file;
	const copy = kept.get(file);
	if (copy) return copy;
	const changed = changedFiles.get(file);
	if (changed) throw changed;
	const stall = watchForStall(file, signal);
	try {
		const response = await fetch(file.url, { cache: "no-store", signal: stall.signal });
		if (!response.ok) {
			await response.body?.cancel().catch(() => {});
			throw new MediaAnswer(`Media ${file.name} cannot be read (${response.status})`);
		}
		checkUnchanged(file, response);
		let received = 0;
		// The browser keeps the bytes as they arrive, as for any download; only their count is watched.
		const body = response.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				stall.waitForBytes();
				received += chunk.byteLength;
				controller.enqueue(chunk);
			},
		}));
		const blob = await new Response(body).blob();
		if (received !== file.size) throw new MediaAnswer(`Media ${file.name} cannot be read (its reply was cut short)`);
		return new File([blob], file.name, { type: file.type || blob.type, lastModified: file.lastModified });
	} catch (error) {
		throw stall.failure(error);
	} finally {
		stall.done();
	}
}

/**
 * Reads a saved file whole and keeps the copy as long as `file` lives, for when the server is about
 * to delete it but the editor may still need it: Undo of a removal uploads the file again.
 */
export async function keepMediaFileCopy(file: MediaFile, signal?: AbortSignal): Promise<void> {
	if (!isRemoteMediaFile(file) || kept.has(file)) return;
	const copy = await wholeMediaFile(file, signal);
	kept.set(file, copy);
}

/** The copy kept of `file` (keepMediaFileCopy), else `file` itself. */
export const keptMediaFile = (file: MediaFile): MediaFile => (isRemoteMediaFile(file) && kept.get(file)) || file;

/**
 * A URL an `<img>`, `<video>` or `fetch` reads the file by: the server's for a saved file (nothing to
 * release), else a new object URL the caller revokes.
 */
export function mediaFileUrl(file: MediaFile): string {
	return isRemoteMediaFile(file) ? file.url : URL.createObjectURL(file);
}
