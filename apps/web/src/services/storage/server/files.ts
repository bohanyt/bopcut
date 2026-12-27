import path from "node:path";
import { constants, promises as fs, createWriteStream, type Stats } from "node:fs";
import { audioTrackOf } from "@/media/audio-track";
import { randomUUID, createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { linkFile, linkStoredTwin } from "./shared-media";

export function safeId(id: string): string {
	if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("Invalid ID");
	return id;
}

/** A project folder moved into `trash` by a delete or a move is named `<id>-<Date.now()>`. Only those are
 * removed again: anything else in a `trash` folder (the data folder may be one the user already had) stays. */
export function isRetiredProjectName(name: string): boolean {
	return /^[a-zA-Z0-9_-]{1,128}-\d{13,}$/.test(name);
}

export function dataRoot(): string {
	return path.resolve(
		process.env.BOPENCUT_DATA ??
			path.join(process.cwd(), "..", "..", "workspace"),
	);
}

export function projectDir(id: string): string {
	return path.join(dataRoot(), "projects", safeId(id));
}

// Windows refuses to replace or open a file that another handle (a reader, an indexer, a virus
// scanner) holds for a moment: EPERM/EACCES/EBUSY. Those clear within milliseconds, so retry.
const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);
export const isTransientFsError = (error: unknown) =>
	TRANSIENT.has((error as NodeJS.ErrnoException)?.code ?? "");

/** Runs `action`, retrying transient file-lock errors with exponential backoff (about 2.5 s in total). */
export async function retryTransient<T>(
	action: () => Promise<T>,
	{
		attempts = 9,
		delayMs = 10,
		sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
	}: {
		attempts?: number;
		delayMs?: number;
		sleep?: (ms: number) => Promise<void>;
	} = {},
): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await action();
		} catch (error) {
			if (attempt >= attempts || !isTransientFsError(error)) throw error;
			await sleep(delayMs * 2 ** (attempt - 1));
		}
	}
}

export const renameWithRetry = (from: string, to: string, signal?: AbortSignal) =>
	retryTransient(() => {
		signal?.throwIfAborted();
		return fs.rename(from, to);
	});

export async function toDisk(file: string): Promise<void> {
	// Windows wants a handle that can write.
	const handle = await retryTransient(() => fs.open(file, "r+"));
	try {
		await handle.sync();
	} catch (error) {
		// Some network and phone storage cannot say when it is written: the save goes on as before.
		console.warn(`Could not wait for ${path.basename(file)} to be on the disk:`, error);
	} finally {
		await handle.close();
	}
}

// Writes to one file run one after another (two renames onto the same target race on Windows).
const fileQueues = new Map<string, Promise<unknown>>();
/**
 * Writes `file` whole through a temporary file renamed into place. With `stat`, it answers the
 * written file's stats as they were before the rename, so a caller can tell its own file from
 * one another program put in place right after. With `sync`, the bytes are on the disk before the rename:
 * else a computer that loses power can be left with the new name on an empty file.
 */
export async function atomicWrite(file: string, data: string | Uint8Array, signal?: AbortSignal, { stat = false, sync = false } = {}): Promise<Stats | undefined> {
	const key = path.resolve(file).toLowerCase();
	const previous = fileQueues.get(key) ?? Promise.resolve();
	const current = previous.catch(() => undefined).then(async () => {
		signal?.throwIfAborted();
		await fs.mkdir(path.dirname(file), { recursive: true });
		const temp = `${file}.${randomUUID()}.tmp`;
		try {
			await fs.writeFile(temp, data, { signal });
			if (sync) await toDisk(temp);
			const written = stat ? await fs.stat(temp) : undefined;
			await renameWithRetry(temp, file, signal);
			return written;
		} finally {
			await fs.rm(temp, { force: true });
		}
	});
	fileQueues.set(key, current);
	try {
		return await current;
	} finally {
		if (fileQueues.get(key) === current) fileQueues.delete(key);
	}
}

export async function readJson(file: string): Promise<any | null> {
	try {
		return JSON.parse(await retryTransient(() => fs.readFile(file, "utf8")));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

export async function statFile(file: string) {
	try {
		const stat = await retryTransient(() => fs.stat(file));
		return stat.isFile() ? stat : null;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

export function revision(value: unknown): string {
	return textRevision(JSON.stringify(value));
}

/** The revision of a value from the JSON text it was written as (`revision(value)` without stringifying it again). */
export function textRevision(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

export function mediaRevision(stat: import("node:fs").Stats): string {
	return `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
}

/**
 * Whether what was kept for revision `kept` is still of the file at `now`. Not by the file's change time, which
 * earlier versions added at the end: it also moves when another project shares the file (shared-media.ts).
 */
export function isMediaRevision(kept: unknown, now: string): boolean {
	return typeof kept === "string" && (kept === now || kept.startsWith(`${now}:`));
}

export function repairedThumbnailFile(projectId: string, mediaId: string): string {
	return path.join(projectDir(projectId), "media", "_thumbnails", `${safeId(mediaId)}.json`);
}

/**
 * `file`, kept in a folder of its own in the project's media, unless that folder or the file is a link
 * (a write must stay inside the project). With `create`, the folder is made and a missing file answered.
 */
async function checkedSideFile(file: string, create: boolean) {
	const dir = path.dirname(file);
	const lstat = (target: string) => fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return undefined;
		throw error;
	});
	let folder = await lstat(dir);
	if (!folder && create) {
		await fs.mkdir(dir).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "EEXIST") throw error;
		});
		folder = await lstat(dir);
	}
	if (!folder?.isDirectory() || folder.isSymbolicLink()) return;
	const entry = await lstat(file);
	if (entry ? entry.isFile() && !entry.isSymbolicLink() && entry.nlink === 1 : create) return file;
}

export function checkedRepairedThumbnailFile(projectId: string, mediaId: string, create = false) {
	return checkedSideFile(repairedThumbnailFile(projectId, mediaId), create);
}

/** Most bytes a saved waveform summary holds: 4 per 128 frames, so over 12 hours of 48 kHz sound. */
export const MAX_WAVEFORM_BYTES = 64 * 1024 * 1024;

/** How a waveform summary's peaks are laid out: one 32-bit float per `bucketSize` frames of the track. */
export type WaveformShape = { sampleRate: number; totalSamples: number; bucketSize: number };

/** A saved summary's first line: its shape, and the revision and size of the file it was made from. */
type WaveformHeader = WaveformShape & { revision: string; size: number };

export const waveformBytes = ({ totalSamples, bucketSize }: WaveformShape) =>
	4 * Math.max(1, Math.ceil(totalSamples / bucketSize));

export function isWaveformShape({ sampleRate, totalSamples, bucketSize }: WaveformShape): boolean {
	return Number.isInteger(sampleRate) && sampleRate > 0 && sampleRate <= 768_000 &&
		Number.isSafeInteger(totalSamples) && totalSamples >= 0 &&
		Number.isInteger(bucketSize) && bucketSize > 0 && bucketSize <= 65_536 &&
		waveformBytes({ sampleRate, totalSamples, bucketSize }) <= MAX_WAVEFORM_BYTES;
}

/** The saved sound waveform summary of one audio track of a media file (see media-waveforms.ts). */
function mediaWaveformFile(projectId: string, mediaId: string, track: number): string {
	return path.join(projectDir(projectId), "media", "_waveforms", `${safeId(mediaId)}.${track}.bin`);
}

export function checkedMediaWaveformFile(projectId: string, mediaId: string, track: number, create = false) {
	return checkedSideFile(mediaWaveformFile(projectId, mediaId, track), create);
}

export function encodeMediaWaveform(header: WaveformHeader, peaks: Uint8Array): Buffer {
	const { revision, size, sampleRate, totalSamples, bucketSize } = header;
	return Buffer.concat([Buffer.from(`${JSON.stringify({ revision, size, sampleRate, totalSamples, bucketSize })}\n`), peaks]);
}

/** A saved summary: a line of JSON (its header), then its peaks. Null for anything else. */
export function decodeMediaWaveform(data: Buffer): { header: WaveformHeader; peaks: Buffer } | null {
	const end = data.indexOf(10);
	if (end < 0 || end > 4096) return null;
	let header: WaveformHeader;
	try {
		header = JSON.parse(data.subarray(0, end).toString("utf8"));
	} catch {
		return null;
	}
	if (typeof header?.revision !== "string" || !Number.isSafeInteger(header.size) || !isWaveformShape(header)) return null;
	const peaks = data.subarray(end + 1);
	return peaks.byteLength === waveformBytes(header) ? { header, peaks } : null;
}

/** The saved waveform summaries of a media file, one per audio track that was drawn. */
async function mediaWaveformFiles(projectId: string, mediaId: string): Promise<string[]> {
	const dir = path.dirname(mediaWaveformFile(projectId, mediaId, 0));
	const folder = await fs.lstat(dir).catch(() => undefined);
	if (!folder?.isDirectory() || folder.isSymbolicLink()) return [];
	const own = new RegExp(`^${safeId(mediaId)}\\.\\d{1,2}\\.bin$`);
	return (await fs.readdir(dir)).filter((name) => own.test(name)).map((name) => path.join(dir, name));
}

export async function removeMediaWaveforms(projectId: string, mediaId: string) {
	try {
		for (const file of await mediaWaveformFiles(projectId, mediaId)) await retryTransient(() => fs.rm(file, { force: true }));
	} catch (error) {
		console.warn("Could not remove saved waveforms", error);
	}
}

/**
 * Undo of a removal uploads the same file again, under a new revision: the summaries kept while the
 * removal could be undone are of it, so they are saved under that revision (any of another size is dropped).
 * So are those of a file that takes the place of one with the same bytes (same-media.ts).
 */
export async function restoreMediaWaveforms(projectId: string, mediaId: string, source: import("node:fs").Stats) {
	try {
		for (const file of await mediaWaveformFiles(projectId, mediaId)) {
			const entry = await fs.lstat(file);
			const saved = entry.isFile() && entry.nlink === 1 ? decodeMediaWaveform(await fs.readFile(file)) : null;
			if (saved?.header.size === source.size) {
				await atomicWrite(file, encodeMediaWaveform({ ...saved.header, revision: mediaRevision(source) }, saved.peaks));
			} else {
				await retryTransient(() => fs.rm(file, { force: true }));
			}
		}
	} catch (error) {
		console.warn("Could not restore saved waveforms", error);
	}
}

async function removeRepairedThumbnail(projectId: string, mediaId: string) {
	try {
		const file = await checkedRepairedThumbnailFile(projectId, mediaId);
		if (file) await fs.rm(file, { force: true });
	} catch (error) {
		console.warn("Could not remove repaired thumbnail", error);
	}
}

// One queue per project keeps revision checks and renames ordered.
// One per server process, shared by every route handler (each can load its own copy of this module).
const locks: Map<string, Promise<void>> = ((globalThis as { __bopcutProjectLocks?: Map<string, Promise<void>> }).__bopcutProjectLocks ??= new Map());
export async function withProjectLock<T>(
	id: string,
	action: () => Promise<T>,
): Promise<T> {
	const previous = locks.get(id) ?? Promise.resolve();
	let release!: () => void;
	const current = new Promise<void>((resolve) => {
		release = resolve;
	});
	locks.set(id, current);
	await previous;
	try {
		return await action();
	} finally {
		release();
		if (locks.get(id) === current) locks.delete(id);
	}
}

type ReceivedMedia = {
	dir: string;
	fileName: string;
	file: string;
	metaFile: string;
	/** The streamed bytes, or null when the file was already stored and the body was not read. */
	temp: string | null;
};

function mediaPaths(id: string, mediaId: string, metadata: any): Omit<ReceivedMedia, "temp"> {
	safeId(mediaId);
	if (
		metadata?.id !== mediaId ||
		typeof metadata.fileName !== "string" ||
		typeof metadata.fileType !== "string"
	)
		throw new Error("Invalid metadata");
	const dir = path.join(projectDir(id), "media");
	const ext = path.extname(metadata.fileName).toLowerCase();
	const suffix = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ".bin";
	const fileName = `${mediaId}${suffix}`;
	return { dir, fileName, file: path.join(dir, fileName), metaFile: path.join(dir, "_metadata", `${mediaId}.json`) };
}

/** True when the media is already stored. Throws when an upload under this ID does not match it. */
async function isMediaStored(paths: Omit<ReceivedMedia, "temp">, mediaId: string, metadata: any, old: any): Promise<boolean> {
	if (!old) return false;
	const diskFile = old.diskFile;
	if (typeof diskFile === "string" && new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(diskFile)) {
		if (await statFile(path.join(paths.dir, diskFile))) return true;
	}
	// A repeat upload can repair missing bytes without replacing the saved metadata.
	if (diskFile !== paths.fileName || (old.fileType && old.fileType !== metadata.fileType))
		throw new Error("Upload does not match the saved media");
	return false;
}

/**
 * Streams an upload to a temporary file outside the project folder, without the project lock, so a
 * large or stalled upload does not hold up the project's saves. A file that is already stored is
 * not read again. Pass the result to commitMedia under the lock, then to discardReceivedMedia.
 */
/** An upload that ended before the bytes it declared (its Content-Length) arrived. */
export class UploadIncomplete extends Error {}

/** The body length a request declares (Content-Length), or undefined when it declares none. */
export function declaredBodyBytes(headers: Headers): number | undefined {
	const value = headers.get("content-length")?.trim();
	return value && /^\d+$/.test(value) ? Number(value) : undefined;
}

/**
 * Streams an upload to a temporary file. With `expectedBytes` (the request's Content-Length), a body
 * that ends short or runs long is refused (UploadIncomplete) and nothing is kept: a body cut on the way
 * (a proxy's limit, say) is never stored as the media file.
 */
export async function receiveMedia(
	id: string,
	mediaId: string,
	metadata: any,
	body: ReadableStream<Uint8Array>,
	expectedBytes?: number,
): Promise<ReceivedMedia> {
	let bytes = 0;
	return receiveInto(id, mediaId, metadata, async (temp) => {
		await pipeline(
			Readable.fromWeb(
				body as unknown as import("node:stream/web").ReadableStream,
			),
			new Transform({
				transform(chunk: Buffer, _encoding, done) {
					bytes += chunk.length;
					done(null, chunk);
				},
			}),
			createWriteStream(temp, { flags: "wx" }),
		);
		if (expectedBytes !== undefined && bytes !== expectedBytes)
			throw new UploadIncomplete(`The upload ended after ${bytes} of ${expectedBytes} bytes`);
		// Stored in another project already: that one takes the place of these bytes.
		return linkStoredTwin({ projects: path.join(dataRoot(), "projects"), source: temp, target: temp });
	});
}

/** A file on this computer that is not the one the editor read any more. */
export class SourceChanged extends Error {}

/**
 * Copies a file of this computer in the place of an upload, as receiveMedia. `size` and `modified` (ms)
 * are what the editor read of it: a file changed since, or while it is copied, is refused. `kept`: a file bopcut
 * keeps (another project's media, a fetched part of an online video), which nothing writes over, so a second name of it is enough.
 */
export async function receiveMediaCopy(
	id: string,
	mediaId: string,
	metadata: any,
	{ file, size, modified, kept = false }: { file: string; size: number; modified: number; kept?: boolean },
): Promise<ReceivedMedia> {
	const checkSource = async () => {
		const stat = await statFile(file);
		if (!stat) throw new SourceChanged("The file is not there any more");
		if (stat.size !== size || Math.floor(stat.mtimeMs) !== modified) throw new SourceChanged("The file changed while it was imported. Import it again.");
	};
	return receiveInto(id, mediaId, metadata, async (temp) => {
		await checkSource();
		// Never a second name of a file of the person or an agent (a hard link): writing over it later would change the project's media.
		const shared = (kept && (await linkFile(file, temp))) || (await linkStoredTwin({ projects: path.join(dataRoot(), "projects"), source: file, target: temp }));
		if (!shared) await retryTransient(() => fs.copyFile(file, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE));
		await checkSource();
		return shared;
	});
}

/** Has `write` make the received file (true: as a second name of a stored one), unless the media is stored already; a failed write leaves nothing. */
async function receiveInto(id: string, mediaId: string, metadata: any, write: (temp: string) => Promise<boolean>): Promise<ReceivedMedia> {
	const paths = mediaPaths(id, mediaId, metadata);
	if (await isMediaStored(paths, mediaId, metadata, await readJson(paths.metaFile))) return { ...paths, temp: null };
	// Same volume as the projects, so the commit is a rename; never inside a project that may be deleted meanwhile.
	const uploads = path.join(dataRoot(), "uploads");
	await fs.mkdir(uploads, { recursive: true });
	const temp = path.join(uploads, `${safeId(id)}.${mediaId}.${randomUUID()}.tmp`);
	try {
		// On the disk before it counts as stored: a recording may exist nowhere else. A shared file is there, and is not opened to write.
		if (!(await write(temp))) await toDisk(temp);
	} catch (error) {
		await fs.rm(temp, { force: true });
		throw error;
	}
	return { ...paths, temp };
}

export class MediaUploadNeedsBody extends Error {}

/** Moves a received upload into the project and writes its metadata. Run it under the project lock. */
export async function commitMedia(
	id: string,
	mediaId: string,
	metadata: any,
	received: ReceivedMedia,
	restore = false,
): Promise<string | undefined> {
	const { dir, fileName, file, metaFile, temp } = received;
	const old = await readJson(metaFile);
	if (await isMediaStored(received, mediaId, metadata, old)) return;
	// The stored file was removed while this request skipped its body: the client sends it again.
	if (!temp) throw new MediaUploadNeedsBody("Upload does not match the saved media");
	await fs.mkdir(path.dirname(metaFile), { recursive: true });
	await renameWithRetry(temp, file);
	if (!old) {
		try {
			const saved = restore ? await readJson(undoMediaMetadataPath(id, mediaId)) : null;
			await atomicWrite(
				metaFile,
				JSON.stringify({ ...(saved ?? metadata), diskFile: fileName, fileType: metadata.fileType, fileName: metadata.fileName }),
				undefined,
				{ sync: true },
			);
		} catch (error) {
			// Without metadata the file is unreachable: do not leave it behind.
			await fs.rm(file, { force: true });
			throw error;
		}
	}
	// New bytes under this id: metadata kept from a removal no longer belongs to them, nor does a file
	// kept under another extension (the new bytes replaced it).
	const kept = await keptMediaFile(id, mediaId);
	if (kept && path.basename(kept.file) !== fileName)
		await fs.rm(kept.file, { force: true }).catch((error) => console.warn("Could not delete replaced media:", error));
	await fs.rm(undoMediaMetadataPath(id, mediaId), { force: true }).catch((error) => {
		console.error("Could not clear restored media metadata:", error);
	});
	await removeRepairedThumbnail(id, mediaId);
	const stat = await statFile(path.join(dir, fileName));
	if (restore && !old && stat) await restoreMediaWaveforms(id, mediaId, stat);
	else await removeMediaWaveforms(id, mediaId);
	return stat ? mediaRevision(stat) : undefined;
}

export async function discardReceivedMedia(received: ReceivedMedia): Promise<void> {
	if (received.temp) await fs.rm(received.temp, { force: true });
}

/** Receive and commit in one step, for callers that already hold the project lock or need no lock. */
export async function saveMedia(
	id: string,
	mediaId: string,
	metadata: any,
	body: ReadableStream<Uint8Array>,
): Promise<string | undefined> {
	const received = await receiveMedia(id, mediaId, metadata, body);
	try {
		return await commitMedia(id, mediaId, metadata, received);
	} finally {
		await discardReceivedMedia(received);
	}
}

/**
 * Cache the fields needed by range requests without retaining embedded thumbnails or spoken words.
 */
type MediaLocation = { diskFile: string; fileType: string | undefined; audioTrack: number; duration?: number };
const metadataCache = new Map<string, { mtimeMs: number; size: number; meta: MediaLocation | null }>();
async function readMetadataCached(file: string): Promise<MediaLocation | null> {
	let stat: { mtimeMs: number; size: number };
	try {
		stat = await fs.stat(file);
	} catch {
		metadataCache.delete(file);
		return null;
	}
	const cached = metadataCache.get(file);
	if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.meta;
	const stored = await readJson(file);
	const meta = typeof stored?.diskFile === "string"
		? { diskFile: stored.diskFile, fileType: typeof stored.fileType === "string" ? stored.fileType : undefined, audioTrack: audioTrackOf(stored),
			...(typeof stored.duration === "number" && Number.isFinite(stored.duration) && stored.duration > 0 && { duration: stored.duration }) }
		: null;
	metadataCache.delete(file);
	metadataCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, meta });
	if (metadataCache.size > 256) metadataCache.delete(metadataCache.keys().next().value as string);
	return meta;
}

/** The stored file of a project's media, its type, its length (seconds) when known, and the audio track it is heard on; null when the media is not stored. */
export async function storedMediaFile(id: string, mediaId: string): Promise<{ file: string; fileType: string | undefined; audioTrack: number; duration?: number } | null> {
	const dir = path.join(projectDir(id), "media");
	const meta = await readMetadataCached(
		path.join(dir, "_metadata", `${safeId(mediaId)}.json`),
	);
	if (!meta || !new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(meta.diskFile)) return null;
	return { file: path.join(dir, meta.diskFile), fileType: meta.fileType, audioTrack: meta.audioTrack, ...(meta.duration !== undefined && { duration: meta.duration }) };
}

/**
 * The file of media removed with its metadata kept for Undo (see removeMedia): its bytes stay where
 * they were until purgeRemovedMedia, so the editor can still read it while an Undo puts it back.
 */
async function keptMediaFile(id: string, mediaId: string): Promise<{ file: string; fileType: string | undefined } | null> {
	const saved = await readJson(undoMediaMetadataPath(id, mediaId)).catch(() => null);
	if (typeof saved?.diskFile !== "string" || !new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(saved.diskFile)) return null;
	return { file: path.join(projectDir(id), "media", saved.diskFile), fileType: saved.fileType };
}

export async function mediaResponse(
	id: string,
	mediaId: string,
	range: string | null,
	signal?: AbortSignal,
): Promise<Response> {
	const stored = await storedMediaFile(id, mediaId) ?? await keptMediaFile(id, mediaId);
	if (!stored) return new Response(null, { status: 404 });
	return streamMediaFile(stored.file, stored.fileType, range, signal);
}

const mediaChunkBytes = 512 * 1024;

function mediaBody(handle: Awaited<ReturnType<typeof fs.open>>, start: number, end: number, signal?: AbortSignal) {
	let position = start;
	let closing: Promise<void> | undefined;
	let abort: (() => void) | undefined;
	const close = () => {
		if (abort) signal?.removeEventListener("abort", abort);
		return closing ??= handle.close();
	};

	return new ReadableStream<Uint8Array>({
		start(controller) {
			if (!signal) return;
			abort = () => {
				controller.error(signal.reason);
				void close().catch(() => {});
			};
			signal.addEventListener("abort", abort, { once: true });
			if (signal.aborted) abort();
		},
		async pull(controller) {
			try {
				const length = Math.min(mediaChunkBytes, end - position + 1);
				const { bytesRead, buffer } = await handle.read(new Uint8Array(length), 0, length, position);
				if (closing) return;
				if (!bytesRead) throw new Error("Media file ended before its advertised length");
				position += bytesRead;
				controller.enqueue(buffer.subarray(0, bytesRead));
				if (position > end) {
					controller.close();
					await close();
				}
			} catch (error) {
				if (closing) return;
				controller.error(error);
				await close().catch(() => {});
			}
		},
		cancel: close,
	}, { highWaterMark: 1 });
}

/**
 * A file as a response read in chunks from disk (whole, or the part a Range header asks for), never
 * held in memory whole. 404 when there is no such file. `extraHeaders` are added to a sent file.
 */
export async function streamMediaFile(
	file: string,
	fileType: string | undefined,
	range: string | null,
	signal?: AbortSignal,
	extraHeaders: Record<string, string> = {},
): Promise<Response> {
	// Opened (with retries on transient Windows locks) before the response starts, then streamed from
	// that handle: a lock can no longer turn into a failed body read halfway through a response.
	const handle = await retryTransient(() => fs.open(file, "r")).catch((error: unknown) => {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "ENOENT" || code === "EISDIR") return null;
		throw error;
	});
	if (!handle) return new Response(null, { status: 404 });
	let streaming = false;
	try {
		const stat = await handle.stat();
		if (!stat.isFile()) return new Response(null, { status: 404 });
		let start = 0,
			end = stat.size - 1,
			status = 200;
		const headers: Record<string, string> = {
			...extraHeaders,
			"Accept-Ranges": "bytes",
			"Content-Type": fileType || "application/octet-stream",
			"Cache-Control": "no-store",
			"X-Media-Revision": mediaRevision(stat),
			// The file's size and modification time (ms): agent drafts tell a file they already imported by
			// them. Size has its own header because Next.js drops Content-Length from route responses.
			"X-File-Size": String(stat.size),
			"X-File-Modified": String(Math.floor(stat.mtimeMs)),
		};
		if (range) {
			const match = /^bytes=(\d*)-(\d*)$/.exec(range);
			if (!match || (!match[1] && !match[2]) || !stat.size)
				return new Response(null, {
					status: 416,
					headers: { "Content-Range": `bytes */${stat.size}` },
				});
			if (!match[1]) start = Math.max(0, stat.size - Number(match[2]));
			else {
				start = Number(match[1]);
				if (match[2]) end = Math.min(end, Number(match[2]));
			}
			if (
				!Number.isSafeInteger(start) ||
				!Number.isSafeInteger(end) ||
				start > end ||
				start >= stat.size
			)
				return new Response(null, {
					status: 416,
					headers: { "Content-Range": `bytes */${stat.size}` },
				});
			status = 206;
			headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
		}
		headers["Content-Length"] = String(stat.size ? end - start + 1 : 0);
		if (!stat.size) return new Response(null, { status, headers });
		const body = mediaBody(handle, start, end, signal);
		streaming = true;
		return new Response(body, { status, headers });
	} finally {
		if (!streaming) await handle.close().catch(() => {});
	}
}

function undoMediaMetadataPath(id: string, mediaId: string): string {
	return path.join(projectDir(id), "media", "_removed", `${safeId(mediaId)}.json`);
}

/** How long removed media stays ready for Undo before its file is deleted (purgeRemovedMedia). */
export const KEEP_REMOVED_MEDIA_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes media removed for Undo longer than KEEP_REMOVED_MEDIA_MS ago: its kept metadata, and its file
 * and waveform summaries unless the media is in use again (put back, or stored again under its id).
 * Run it under the project lock.
 */
export async function purgeRemovedMedia(id: string, now = Date.now()): Promise<void> {
	const dir = path.join(projectDir(id), "media");
	const removed = path.join(dir, "_removed");
	const names = await fs.readdir(removed).catch(() => [] as string[]);
	let mediaNames: string[] | undefined;
	for (const name of names) {
		const mediaId = /^([a-zA-Z0-9_-]{1,128})\.json$/.exec(name)?.[1];
		if (!mediaId) continue;
		const undoFile = path.join(removed, name);
		try {
			const stat = await statFile(undoFile);
			if (!stat || now - stat.mtimeMs < KEEP_REMOVED_MEDIA_MS) continue;
			// Metadata that cannot be read leaves everything as it is.
			const live = await readJson(path.join(dir, "_metadata", `${mediaId}.json`));
			const own = new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`);
			// The files go first, the record of them last, so a failed delete is tried again next time.
			// In use again: only a kept file the live metadata does not name (stored again under another extension).
			mediaNames ??= await fs.readdir(dir).catch(() => [] as string[]);
			for (const file of mediaNames.filter((file) => own.test(file) && file !== live?.diskFile))
				await retryTransient(() => fs.rm(path.join(dir, file), { force: true }));
			if (!live) await removeMediaWaveforms(id, mediaId);
			await retryTransient(() => fs.rm(undoFile, { force: true }));
		} catch (error) {
			console.warn(`Could not delete media ${mediaId} removed earlier:`, error);
		}
	}
}

/** How often reading the project list also purges removed media in every project (sweepRemovedMedia). */
export const SWEEP_REMOVED_MEDIA_MS = 60 * 60 * 1000;
// Shared by every copy of this module (route handlers can each get one), as the project locks are.
const sweep = ((globalThis as { __bopcutRemovedSweep?: { last: number } }).__bopcutRemovedSweep ??= { last: Number.NEGATIVE_INFINITY });

/** For tests: the next sweepRemovedMedia call runs whenever it is. */
export function resetRemovedMediaSweep(): void {
	sweep.last = Number.NEGATIVE_INFINITY;
}

/**
 * Purges media removed for Undo in each project that has some (purgeRemovedMedia), so a project that
 * is not opened again does not keep it for good. The project list runs it, at most once an hour; a
 * project with nothing kept costs one folder listing.
 */
export async function sweepRemovedMedia(ids: readonly string[], now = Date.now()): Promise<void> {
	if (now - sweep.last < SWEEP_REMOVED_MEDIA_MS) return;
	sweep.last = now;
	for (const id of ids) {
		const kept = await fs.readdir(path.join(projectDir(id), "media", "_removed")).catch(() => [] as string[]);
		if (kept.length === 0) continue;
		await withProjectLock(id, () => purgeRemovedMedia(id, now))
			.catch((error) => console.warn(`Could not delete media removed earlier in project ${id}:`, error));
	}
}

/** Nothing takes a day to arrive: what is older was left by a server that stopped. */
const LEFT_BEHIND_MS = 24 * 60 * 60 * 1000;
const UPLOAD = /^[a-zA-Z0-9_.-]+\.[0-9a-f-]{36}\.tmp$/, OPENING = /^\.opening-[0-9a-f-]{36}$/;
const leftBehind = ((globalThis as { __bopcutLeftBehindSweep?: { last: number } }).__bopcutLeftBehindSweep ??= { last: Number.NEGATIVE_INFINITY });

/** Removes uploads and opened project files that a stopped server left half arrived, at most once a day (the project list runs it). */
export async function sweepLeftBehind(now = Date.now(), last = leftBehind.last): Promise<void> {
	if (now - last < LEFT_BEHIND_MS) return;
	leftBehind.last = now;
	for (const [dir, name, folder] of [[path.join(dataRoot(), "uploads"), UPLOAD, false], [path.join(dataRoot(), "projects"), OPENING, true]] as const) {
		for (const each of await fs.readdir(dir).catch(() => [] as string[])) {
			if (!name.test(each)) continue;
			const left = path.join(dir, each), stat = await fs.lstat(left).catch(() => null);
			// Its change time too: a link to stored media has that media's date, however new the link is.
			if (!stat || stat.isDirectory() !== folder || now - Math.max(stat.mtimeMs, stat.ctimeMs) < LEFT_BEHIND_MS) continue;
			await fs.rm(left, { recursive: folder, force: true }).catch((error) => console.warn(`Could not delete what was left of an upload (${each}):`, error));
		}
	}
}

/**
 * Undo of a removal: puts back the metadata kept in `_removed` beside the file, which never moved.
 * Returns the file's revision (the same as before the removal), or null when nothing was kept for it
 * (the client then uploads the file). Media already stored is left as it is. Run it under the project lock.
 */
export async function restoreKeptMedia(id: string, mediaId: string): Promise<string | null> {
	const dir = path.join(projectDir(id), "media");
	const metaFile = path.join(dir, "_metadata", `${safeId(mediaId)}.json`);
	const undoFile = undoMediaMetadataPath(id, mediaId);
	const live = await readJson(metaFile);
	const saved = live ?? await readJson(undoFile).catch(() => null);
	if (typeof saved?.diskFile !== "string" || !new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(saved.diskFile)) return null;
	const stat = await statFile(path.join(dir, saved.diskFile));
	if (!stat) return null;
	if (!live) await atomicWrite(metaFile, JSON.stringify(saved), undefined, { sync: true });
	await fs.rm(undoFile, { force: true }).catch((error) => {
		console.error("Could not clear restored media metadata:", error);
	});
	return mediaRevision(stat);
}

/**
 * Deletes a media file and its metadata. Also removes a file whose metadata write failed
 * (`<mediaId>.<ext>` without metadata), so a failed import leaves nothing behind. With
 * `preserveForUndo`, the metadata moves to `_removed` and the file stays where it is, so Undo
 * (restoreKeptMedia) moves nothing back and the browser copies nothing; purgeRemovedMedia deletes
 * it a day later (the route runs it after each removal, not waited for).
 */
export async function removeMedia(id: string, mediaId: string, preserveForUndo = false): Promise<void> {
	const dir = path.join(projectDir(id), "media");
	safeId(mediaId);
	const metaFile = path.join(dir, "_metadata", `${mediaId}.json`);
	let unreadable = false;
	const meta = await readJson(metaFile).catch((error) => {
		if (!(error instanceof SyntaxError)) throw error;
		unreadable = true;
		return null;
	});
	// Removed for Undo already (a repeated request, or another tab's): the kept file stays for that Undo.
	// Metadata that cannot be read is not that: it is removed with its file, as for good.
	if (!meta && !unreadable && preserveForUndo && await keptMediaFile(id, mediaId)) return;
	const own = new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`);
	const files = meta && own.test(meta.diskFile)
		? [meta.diskFile as string]
		: (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => own.test(name));
	const undoFile = undoMediaMetadataPath(id, mediaId);
	// Its file and waveform summaries stay with the metadata kept for Undo (see restoreKeptMedia).
	const preserve = preserveForUndo && typeof meta?.name === "string";
	if (preserve) {
		await fs.mkdir(path.dirname(undoFile), { recursive: true });
		await atomicWrite(undoFile, JSON.stringify(meta));
	} else if (!preserveForUndo || unreadable) {
		// For good: what was kept for an earlier Undo goes too (its file is deleted below).
		await retryTransient(() => fs.rm(undoFile, { force: true }));
	}
	if (!preserve) for (const name of files) await retryTransient(() => fs.rm(path.join(dir, name), { force: true }));
	await retryTransient(() => fs.rm(metaFile, { force: true }));
	await removeRepairedThumbnail(id, mediaId);
	if (!preserve) await removeMediaWaveforms(id, mediaId);
}
