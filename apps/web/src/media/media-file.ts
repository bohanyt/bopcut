// A media file is either in memory (a `File`: just imported, or read whole) or saved on the server
// and read from there in parts (`RemoteMediaFile`), so opening a project does not copy every video
// into the browser (#54). Code that only describes a file reads `name`, `type`, `size` and
// `lastModified`, which both have; code that reads its bytes goes through the helpers here.
import { BlobSource, UrlSource, type Source } from "mediabunny";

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
 * `maxCacheSize` bounds what the source keeps of it in memory.
 */
export function mediaSource(file: Blob | RemoteMediaFile | MediaFileHandle, { maxCacheSize }: { maxCacheSize?: number } = {}): Source {
	const handle = file instanceof Blob || isRemoteMediaFile(file) ? mediaFileHandle(file) : file;
	if ("blob" in handle) return new BlobSource(handle.blob, maxCacheSize === undefined ? undefined : { maxCacheSize });
	return new UrlSource(handle.url, {
		getRetryDelay: retryDelay,
		requestInit: { cache: "no-store" },
		...(maxCacheSize !== undefined && { maxCacheSize }),
	});
}

/** Bytes [start, end) of the file (fewer at its end). */
export async function readMediaBytes(file: MediaFile, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	const from = Math.max(0, Math.min(start, file.size));
	const to = Math.max(from, Math.min(end, file.size));
	if (to === from) return new Uint8Array(0);
	if (!isRemoteMediaFile(file)) return new Uint8Array(await file.slice(from, to).arrayBuffer());
	const response = await fetch(file.url, { headers: { Range: `bytes=${from}-${to - 1}` }, cache: "no-store", signal });
	if (response.status !== 206 && response.status !== 200) {
		await response.body?.cancel().catch(() => {});
		throw new Error(`Media ${file.name} cannot be read (${response.status})`);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	// A server that ignored the range sent the whole file.
	return response.status === 200 ? bytes.slice(from, to) : bytes;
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
