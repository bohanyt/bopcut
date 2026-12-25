// A project as one file to send or keep (#1990): its folder (timeline, media, words, versions) in a tar file
// that ends with a list of every file with its size and SHA-256. Opening one writes it beside the projects
// under a temporary name, checks every file against that list, and only then moves it into place. A project
// already here is never replaced, and a damaged or cut-off file leaves nothing behind. Media that were already
// gone when it was saved are counted, not refused: the file may be the only copy of the rest. Scrub copies are a cache and are made again where it is opened.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { safeName } from "@/agent/export";
import { dataRoot, projectDir, renameWithRetry, safeId, withProjectLock } from "./files";
import { isDeletedProject, projectMarker } from "./project-delete";
import { usedMediaIds } from "./project-move";
import { CUT_OFF, END_OF_ARCHIVE, entryBytes, entryHeader, padding, readTar, TarError } from "./tar";

export const PROJECT_FILE_FORMAT = "bopcut-project";
export const PROJECT_FILE_VERSION = 1;
/** A file that stops early: a download or copy that did not finish. */
export const PROJECT_FILE_CUT_OFF = "The project file was cut off before its end: it was not saved or sent whole.";
export const PROJECT_FILE_EXTENSION = ".bopcut";
/** The list of files, last in the archive: it is written once every file's checksum is known. */
const MANIFEST = "bopcut-project.json";
const PREFIX = "project/";
/** Files read whole before the first byte goes out, so a save meanwhile cannot change them half way: the timeline and its notes. */
const SNAPSHOT_BYTES = 4 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;

export type ProjectFileManifest = {
	format: typeof PROJECT_FILE_FORMAT;
	version: number;
	id: string;
	name: string;
	/** The media files are in it; without them the project opens with its media missing, to be found again. */
	media: boolean;
	savedAt: string;
	files: { path: string; size: number; sha256: string }[];
};

export class ProjectFileError extends Error {
	constructor(message: string, readonly status = 400) {
		super(message);
	}
}

type Listed = { path: string; size: number; file: string; bytes?: Uint8Array };

/** A media file itself, as against its details and words in `media/_metadata/`. */
const isMediaFile = (relative: string) => /^media\/[^/]+$/.test(relative);

/** A write that is not in its place yet (atomicWrite), or was stopped before that. */
const HALF_WRITTEN = /\.[0-9a-f-]{36}\.tmp$/;

/** Media removed for Undo and not put back: the file stays a day beside the others (removeMedia), and goes with nothing. */
async function removedMedia(root: string): Promise<Set<string>> {
	const names = async (folder: string) => (await fs.readdir(path.join(root, "media", folder)).catch(() => [] as string[])).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
	const live = new Set(await names("_metadata"));
	return new Set((await names("_removed")).filter((id) => !live.has(id)));
}

async function listFolder(root: string, media: boolean, removed: ReadonlySet<string>, base = root): Promise<Listed[]> {
	const listed: Listed[] = [];
	for (const entry of (await fs.readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
		const file = path.join(root, entry.name);
		const relative = path.relative(base, file).split(path.sep).join("/");
		if (entry.isSymbolicLink()) throw new ProjectFileError(`The project folder holds a link (${relative}): it is not saved.`);
		if (relative === "media/_removed" || HALF_WRITTEN.test(entry.name)) continue;
		// The file itself, and its picture and sound summaries (`media/_waveforms/<id>.0.bin`).
		const mediaId = /^media\/(?:_[^/]+\/)?([^/.]+)\.[^/]+$/.exec(relative)?.[1];
		if (mediaId && removed.has(mediaId)) continue;
		if (entry.isDirectory()) listed.push(...await listFolder(file, media, removed, base));
		else if (entry.isFile() && (media || !isMediaFile(relative))) {
			const { size } = await fs.stat(file);
			if (size <= SNAPSHOT_BYTES || /\.jsonl?$/.test(entry.name)) {
				const bytes = new Uint8Array(await fs.readFile(file));
				listed.push({ path: relative, size: bytes.length, file, bytes });
			} else listed.push({ path: relative, size, file });
		}
	}
	return listed;
}

const manifestBytes = (manifest: ProjectFileManifest) => new TextEncoder().encode(JSON.stringify(manifest, null, "\t"));
const PLACEHOLDER = "0".repeat(64);

/**
 * The project file of project `id`: its size (known before the first byte, so a download shows how far it
 * is), the name to save it under, and the bytes as a stream.
 */
export async function projectFileStream(id: string, { media }: { media: boolean }) {
	const dir = projectDir(safeId(id));
	// Under the lock no save is half done: the timeline and what belongs to it are of one moment.
	const listed = await withProjectLock(id, async () => listFolder(dir, media, await removedMedia(dir))).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") throw new ProjectFileError("There is no such project here.", 404);
		throw error;
	});
	const timeline = listed.find(({ path }) => path === "project.json");
	if (!timeline?.bytes) throw new ProjectFileError("The project has no saved timeline yet.", 404);
	const stored = JSON.parse(new TextDecoder().decode(timeline.bytes));
	const name = typeof stored?.metadata?.name === "string" && stored.metadata.name.trim() ? stored.metadata.name : id;
	const savedAt = new Date().toISOString();
	const manifest: ProjectFileManifest = {
		format: PROJECT_FILE_FORMAT, version: PROJECT_FILE_VERSION, id, name, media, savedAt,
		files: listed.map(({ path, size }) => ({ path: PREFIX + path, size, sha256: PLACEHOLDER })),
	};
	// The list's length with every checksum's place held: a checksum is always 64 characters.
	const manifestSize = manifestBytes(manifest).length;
	const size = listed.reduce((sum, { path, size }) => sum + entryBytes(PREFIX + path, size), 0) + entryBytes(MANIFEST, manifestSize) + END_OF_ARCHIVE.length;
	const mtime = Date.parse(savedAt);

	async function* parts(): AsyncGenerator<Uint8Array> {
		for (const [index, entry] of listed.entries()) {
			yield entryHeader(PREFIX + entry.path, entry.size, mtime);
			const hash = createHash("sha256");
			if (entry.bytes) {
				hash.update(entry.bytes);
				yield entry.bytes;
			} else if (entry.size > 0) {
				let read = 0;
				for await (const chunk of createReadStream(entry.file, { start: 0, end: entry.size - 1, highWaterMark: 1024 * 1024 })) {
					const bytes = chunk as Buffer;
					hash.update(bytes);
					read += bytes.length;
					yield new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
				}
				if (read !== entry.size) throw new Error(`${entry.path} got shorter while the project was saved`);
			}
			manifest.files[index].sha256 = hash.digest("hex");
			yield new Uint8Array(padding(entry.size));
		}
		const list = manifestBytes(manifest);
		yield entryHeader(MANIFEST, list.length, mtime);
		yield list;
		yield new Uint8Array(padding(list.length));
		yield END_OF_ARCHIVE;
	}
	const iterator = parts();
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const { done, value } = await iterator.next();
			if (done) controller.close();
			else controller.enqueue(value);
		},
		async cancel() {
			await iterator.return(undefined);
		},
	});
	return { name, size, fileName: `${safeName(name) || "project"}${PROJECT_FILE_EXTENSION}`, stream };
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

/** The path inside the project folder of an archived file, or an error when it could lead anywhere else. */
function projectPath(name: string): string {
	if (!name.startsWith(PREFIX)) throw new ProjectFileError(`It holds a file outside the project (${name.slice(0, 80)}).`);
	const relative = name.slice(PREFIX.length);
	const parts = relative.split("/");
	if (relative.length > 1024 || parts.some((part) => !part || part === "." || part === ".." || part.length > 255 || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part) || RESERVED.test(part))) {
		throw new ProjectFileError(`It holds a file whose name cannot be used (${name.slice(0, 80)}).`);
	}
	return relative;
}

function readManifest(text: string | null): ProjectFileManifest {
	if (text === null) throw new ProjectFileError("This is not a bopcut project file, or it was cut off before its end.");
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new ProjectFileError("The list of files at the end of the project file is damaged.");
	}
	const manifest = value as ProjectFileManifest;
	if (manifest?.format !== PROJECT_FILE_FORMAT || !Array.isArray(manifest.files)) throw new ProjectFileError("This is not a bopcut project file.");
	if (typeof manifest.version !== "number" || manifest.version > PROJECT_FILE_VERSION) throw new ProjectFileError("This project file was made by a newer bopcut. Update bopcut, then open it again.");
	if (typeof manifest.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(manifest.id)) throw new ProjectFileError("The project file names no valid project.");
	return manifest;
}

/**
 * Opens a project file (the request's body) as a project; answers its id and name. `media`: false when the file
 * was saved without the media (they are linked again in the editor). `missing`: how many media its timeline uses
 * were already gone where it was saved.
 */
export async function openProjectFile(body: ReadableStream<Uint8Array>): Promise<{ id: string; name: string; media: boolean; missing?: number }> {
	const projects = path.join(dataRoot(), "projects");
	await fs.mkdir(projects, { recursive: true });
	const staging = path.join(projects, `.opening-${randomUUID()}`);
	await fs.mkdir(staging);
	const arrived = new Map<string, { size: number; sha256: string }>();
	let manifestText: string | null = null;
	let open: fs.FileHandle | null = null;
	try {
		try {
			await readTar(body, async ({ path: name, size }) => {
				if (manifestText !== null) throw new ProjectFileError("The project file goes on after its list of files.");
				if (name === MANIFEST) {
					if (size > MAX_MANIFEST_BYTES) throw new ProjectFileError("The list of files in the project file is too large.");
					const parts: Uint8Array[] = [];
					return { write: async (chunk) => { parts.push(chunk.slice()); }, end: async () => { manifestText = Buffer.concat(parts).toString("utf8"); } };
				}
				const relative = projectPath(name);
				if (arrived.has(relative)) throw new ProjectFileError(`It holds ${relative} twice.`);
				const target = path.join(staging, ...relative.split("/"));
				await fs.mkdir(path.dirname(target), { recursive: true });
				const handle = await fs.open(target, "wx");
				open = handle;
				const hash = createHash("sha256");
				let written = 0;
				return {
					async write(chunk) {
						hash.update(chunk);
						for (let offset = 0; offset < chunk.length;) {
							const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset, written);
							if (!bytesWritten) throw new Error(`Could not write ${relative}.`);
							offset += bytesWritten;
							written += bytesWritten;
						}
					},
					async end() {
						await handle.close();
						open = null;
						arrived.set(relative, { size: written, sha256: hash.digest("hex") });
					},
				};
			});
		} catch (error) {
			if (error instanceof TarError) throw new ProjectFileError(error.message === CUT_OFF ? PROJECT_FILE_CUT_OFF : `The project file is damaged: ${error.message}.`);
			throw error;
		}
		const manifest = readManifest(manifestText);
		const listed = new Set<string>();
		for (const { path: name, size, sha256 } of manifest.files) {
			const relative = projectPath(String(name));
			const got = arrived.get(relative);
			if (!got) throw new ProjectFileError(`The project file is missing ${relative}.`);
			if (got.size !== size || got.sha256 !== sha256) throw new ProjectFileError(`${relative} in the project file is damaged.`);
			listed.add(relative);
		}
		const extra = [...arrived.keys()].find((relative) => !listed.has(relative));
		if (extra) throw new ProjectFileError(`The project file holds ${extra}, which its list of files does not name.`);
		const stored = JSON.parse(await fs.readFile(path.join(staging, "project.json"), "utf8").catch(() => {
			throw new ProjectFileError("The project file has no timeline (project.json).");
		}));
		if (stored?.metadata?.id !== manifest.id) throw new ProjectFileError("The timeline in the project file belongs to another project.");
		const media = new Set([...arrived.keys()].filter(isMediaFile).map((relative) => relative.slice(6).replace(/\.[^.]+$/, "")));
		const missing = manifest.media ? [...usedMediaIds(stored)].filter((mediaId) => !media.has(mediaId)).length : 0;
		const name = typeof stored.metadata.name === "string" && stored.metadata.name.trim() ? stored.metadata.name : manifest.id;
		return await withProjectLock(manifest.id, async () => {
			const target = projectDir(manifest.id);
			if (await fs.stat(target).then(() => true, () => false)) {
				throw new ProjectFileError(`“${name}” is already here. Open it from the projects page, or delete it first to open this copy instead.`, 409);
			}
			// Windows refuses the move for a moment while a virus scanner reads what just arrived.
			await renameWithRetry(staging, target);
			// Deleted here before and brought back on purpose: saves of it are welcome again.
			if (await isDeletedProject(manifest.id)) await fs.rm(projectMarker(manifest.id), { force: true });
			return { id: manifest.id, name, media: manifest.media === true, ...(missing > 0 && { missing }) };
		});
	} catch (error) {
		await (open as fs.FileHandle | null)?.close().catch(() => {});
		await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
		if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new ProjectFileError("The disk is full. Free some space, then open the project file again.", 507);
		throw error;
	}
}
