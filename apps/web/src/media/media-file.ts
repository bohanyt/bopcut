// A media file is either in memory (a `File`: just imported, or read whole) or saved on the server
// and read from there in parts (`RemoteMediaFile`), so opening a project does not copy every video
// into the browser (#54). Code that only describes a file reads `name`, `type`, `size` and
// `lastModified`, which both have; code that reads its bytes goes through the helpers here.
import { BlobSource, StreamSource, UrlSource, type Source } from "mediabunny";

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

	constructor({ name, type, size, lastModified, url, revision }: {
		name: string;
		type: string;
		size: number;
		lastModified: number;
		url: string;
		revision?: string;
	}) {
		this.name = name;
		this.type = type;
		this.size = size;
		this.lastModified = lastModified;
		this.url = url;
		this.revision = revision;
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
export type MediaFileHandle = { url: string; size: number } | { blob: Blob };

export function mediaFileHandle(file: Blob | RemoteMediaFile): MediaFileHandle {
	if (!isRemoteMediaFile(file)) return { blob: file };
	const base = globalThis.location?.href;
	return { url: base ? new URL(file.url, base).href : file.url, size: file.size };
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
	return new UrlSource(handle.url, {
		getRetryDelay: retryDelay,
		requestInit: { cache: "no-store" },
		...(maxCacheSize !== undefined && { maxCacheSize }),
	});
}

/** A server's answer about a saved file (such as that it is missing): final, never asked again. */
class MediaAnswer extends Error {}

/**
 * Asks again (as retryDelay says) when the read failed on the way; a server's answer is final.
 * (Browsers fail a fetch with a TypeError, other runtimes with their own errors.)
 */
async function withRetries<T>(read: () => Promise<T>): Promise<T> {
	for (let attempts = 1; ; attempts++) {
		try {
			return await read();
		} catch (error) {
			const delay = error instanceof MediaAnswer ? null : retryDelay(attempts);
			if (delay === null) throw error;
			await new Promise((resolve) => setTimeout(resolve, delay * 1000));
		}
	}
}

/** Bytes [start, end) of the saved file, which must lie within it. */
async function readRange(file: RemoteMediaFile, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	const response = await fetch(file.url, { headers: { Range: `bytes=${start}-${end - 1}` }, cache: "no-store", signal });
	if (response.status !== 206 && response.status !== 200) {
		await response.body?.cancel().catch(() => {});
		throw new MediaAnswer(`Media ${file.name} cannot be read (${response.status})`);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	// A server that ignored the range sent the whole file.
	return response.status === 200 ? bytes.slice(start, end) : bytes;
}

/** Bytes [start, end) of the file (fewer at its end). */
export async function readMediaBytes(file: MediaFile, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	const from = Math.max(0, Math.min(start, file.size));
	const to = Math.max(from, Math.min(end, file.size));
	if (to === from) return new Uint8Array(0);
	if (!isRemoteMediaFile(file)) return new Uint8Array(await file.slice(from, to).arrayBuffer());
	return readRange(file, from, to, signal);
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

/** Lets go of every shared block, when the project's media are let go of. */
export function forgetSharedReads(): void {
	sharedBlocks.clear();
}

/**
 * Bytes [start, end) of a saved file, through the shared blocks: at once when they are all there, as
 * they mostly are for a reader going through the file in order.
 */
export function readShared(file: RemoteMediaFile, start: number, end: number): Bytes | Promise<Bytes> {
	const first = Math.floor(start / SHARED_BLOCK_BYTES);
	const blocks = Array.from({ length: Math.floor((end - 1) / SHARED_BLOCK_BYTES) - first + 1 }, (_, n) => sharedBlock(file, first + n));
	const join = (parts: Bytes[]) => {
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
 * nothing keeps the copy, unless it was kept (keepMediaFileCopy).
 */
export async function wholeMediaFile(file: MediaFile, signal?: AbortSignal): Promise<File> {
	if (!isRemoteMediaFile(file)) return file;
	const copy = kept.get(file);
	if (copy) return copy;
	const response = await fetch(file.url, { cache: "no-store", signal });
	if (!response.ok) {
		await response.body?.cancel().catch(() => {});
		throw new Error(`Media ${file.name} cannot be read (${response.status})`);
	}
	const blob = await response.blob();
	return new File([blob], file.name, { type: file.type || blob.type, lastModified: file.lastModified });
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
