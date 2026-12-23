// Loading the assets a draft or bundle asks for, in the editor: files from AGENT_FILES_ROOT, sections
// the retrieve endpoint fetched, found songs and sound effects, and media already in the project.
// Browser only (it imports through the editor); the element builders in ./elements stay server-safe.
import { EditorCore } from "@/core";
import type { MediaImportSession } from "@/core/managers/media-manager";
import type { MediaAsset } from "@/media/types";
import { processMediaFile } from "@/media/processing";
import type { UndecodableVideoDetails } from "@/media/video-probe";
import { generateUUID } from "@/utils/id";
import type { SfxFile } from "@/sounds/sfx-types";
import type { MusicFile } from "@/sounds/music-types";
import type { MediaCredit } from "@/sounds/sound-credit";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { isImportedFile } from "@/media/imported-file";
import { checkMediaFileReadable, RemoteMediaFile } from "@/media/media-file";
import type { ImportedFile } from "@/services/storage/types";
import type { AgentAsset, AgentElement, LoadedMedia, RetrievedAsset } from "./elements";

/**
 * An asset that could not be imported: "Failed to save asset: <path>: <reason>", and `video` when the reason is
 * a video the browser cannot decode (a draft's result then has it as data, see bridge-drafts).
 */
export class AssetLoadError extends Error {
	readonly path: string;
	readonly video: UndecodableVideoDetails | undefined;
	constructor(path: string, reason: string, video?: UndecodableVideoDetails) {
		super(`Failed to save asset: ${path}: ${reason}`);
		this.path = path;
		this.video = video;
	}
}

/** Find a song by name (best match) and save it under AGENT_FILES_ROOT. */
export async function findAgentMusic(asset: AgentAsset, signal?: AbortSignal): Promise<MusicFile> {
	const res = await fetch("/api/agent/music", {
		method: "POST",
		signal,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ kind: "find", query: asset.music, ...(asset.musicSources ? { sources: asset.musicSources } : {}) }),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Cannot find song "${asset.music}": ${body.error ?? res.status}`);
	return body as MusicFile;
}

/** Find a sound effect by name (best match) and save it under AGENT_FILES_ROOT. */
export async function findAgentSfx(asset: AgentAsset, signal?: AbortSignal): Promise<SfxFile> {
	const res = await fetch("/api/agent/sfx", {
		method: "POST",
		signal,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ kind: "find", query: asset.sfx, ...(asset.sfxSources ? { sources: asset.sfxSources } : {}) }),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Cannot find sound "${asset.sfx}": ${body.error ?? res.status}`);
	return body as SfxFile;
}

/** Fetch a `url` asset's section through the retrieve endpoint; returns where it was saved. */
export async function retrieveAgentAsset(asset: AgentAsset, signal?: AbortSignal): Promise<RetrievedAsset> {
	const res = await fetch("/api/agent/retrieve", {
		method: "POST",
		signal,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ kind: "section", url: asset.url, start: asset.start, end: asset.end, duration: asset.duration, height: asset.height, audioOnly: asset.audioOnly }),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Cannot retrieve ${asset.url}: ${body.error ?? res.status}`);
	return body as RetrievedAsset;
}

/**
 * A video or sound of this size or more is read from the server in parts, and copied into the project
 * there. Held whole in the page instead, it is copied twice more, and Chrome refuses it ("Failed to
 * fetch") when the disk with its profile has little room left.
 */
export const READ_IN_PARTS_BYTES = 16 * 1024 * 1024;

/**
 * Where an asset's file is: a file from AGENT_FILES_ROOT, or, for a `url` asset,
 * the section the retrieve endpoint fetched first, or, for an `sfx`/`music` asset, the best match.
 */
async function readAgentAsset(asset: AgentAsset, signal: AbortSignal, reuse?: ReuseAgentFile) {
	if (!asset.path && !asset.url && !asset.sfx?.trim() && !asset.music?.trim()) throw new Error(`Asset "${asset.name}" needs a path, a url, an sfx name or a music name`);
	const words = asset.words === undefined ? undefined : parseSourceWords(asset.words);
	if (words === null) throw new Error(`Asset "${asset.name}": words must be a list of {text, start, end} in seconds`);
	const retrieved = asset.path || !asset.url ? undefined : await retrieveAgentAsset(asset, signal);
	const sfx = asset.path || asset.url || !asset.sfx?.trim() ? undefined : await findAgentSfx(asset, signal);
	const music = asset.path || asset.url || sfx || !asset.music?.trim() ? undefined : await findAgentMusic(asset, signal);
	const filePath = asset.path ?? retrieved?.path ?? sfx?.path ?? (music as MusicFile).path;
	signal.throwIfAborted();
	const url = `/api/agent/file?p=${encodeURIComponent(filePath)}`;
	const res = await fetch(url, { signal });
	if (!res.ok) throw new Error(`Cannot read asset: ${filePath}${res.status === 404 ? " (there is no such file in the files folder, AGENT_FILES_ROOT)" : ""}`);
	const fileName = filePath.split("/").pop() ?? asset.name;
	const read = { filePath, name: asset.name || retrieved?.name || sfx?.name || music?.name || fileName, retrieved, sfx, music, words };
	const importedFrom = agentFileOf(filePath, res.headers);
	const existing = importedFrom && reuse?.(importedFrom, words);
	// A saved copy the server no longer has (or that changed there) is not reused: the file is imported again.
	if (existing && await stillReadable(existing.file, signal)) {
		void res.body?.cancel().catch(() => {});
		return { ...read, existing };
	}
	const type = res.headers.get("Content-Type") ?? "";
	if (importedFrom && importedFrom.size >= READ_IN_PARTS_BYTES && /^(video|audio)\//.test(type)) {
		void res.body?.cancel().catch(() => {});
		const { size, lastModified } = importedFrom;
		const file = new RemoteMediaFile({ name: fileName, type, size, lastModified, url, modified: lastModified, agentPath: filePath });
		return { ...read, file, importedFrom };
	}
	const blob = await res.blob();
	const file = new File([blob], fileName, { type: blob.type, ...(importedFrom && { lastModified: importedFrom.lastModified }) });
	return { ...read, file, importedFrom };
}

/** Whether a media file can still be read (see checkMediaFileReadable); an aborted read still throws. */
async function stillReadable(file: MediaAsset["file"], signal: AbortSignal): Promise<boolean> {
	try {
		await checkMediaFileReadable(file, signal);
		return true;
	} catch {
		signal.throwIfAborted();
		return false;
	}
}

/** Media already in the project for a file the agent names again, so it is not stored twice. */
type ReuseAgentFile = (from: ImportedFile, words: SourceWord[] | undefined) => MediaAsset | undefined;

/**
 * The identity of a file under AGENT_FILES_ROOT: its path there, size and modification time. The
 * same path with the same size and time is the same file, also in a later draft.
 */
function agentFileOf(filePath: string, headers: Headers): ImportedFile | undefined {
	const size = headers.get("X-File-Size");
	const from = { name: filePath, size: Number(size), lastModified: Number(headers.get("X-File-Modified")) };
	return size !== null && isImportedFile(from) ? from : undefined;
}

/** The project's asset imported from this file, unless the draft gives it other words. */
function importedAgentFile(from: ImportedFile, words: SourceWord[] | undefined): MediaAsset | undefined {
	return EditorCore.getInstance().media.getAssets().find((media) =>
		media.importedFrom?.name === from.name && media.importedFrom.size === from.size &&
		media.importedFrom.lastModified === from.lastModified &&
		(words === undefined || sameWords(media.words, words)));
}

function sameWords(a: SourceWord[] | undefined, b: SourceWord[]): boolean {
	return a?.length === b.length && a.every((word, index) =>
		word.text === b[index].text && word.start === b[index].start && word.end === b[index].end);
}

const loadedMedia = (asset: AgentAsset, media: MediaAsset, read: Awaited<ReturnType<typeof readAgentAsset>>): LoadedMedia => ({
	id: media.id, type: asset.type === "model" ? "model" : media.type, width: media.width, height: media.height, duration: media.duration,
	...(media.hasAudio !== undefined ? { hasAudio: media.hasAudio } : {}),
	...(media.words ? { words: media.words } : {}),
	...(read.retrieved ? { retrieved: read.retrieved } : {}),
	...(read.sfx ? { sfx: read.sfx } : {}),
	...(read.music ? { music: read.music } : {}),
});

/** The licence and credit of an `sfx` or `music` asset found on Openverse, kept with its media item. */
function readCredit(read: { sfx?: SfxFile; music?: MusicFile }): MediaCredit | undefined {
	const found = read.sfx ?? read.music;
	return found?.credit && { ...found.credit, title: found.name, ...(found.pageUrl && { pageUrl: found.pageUrl }) };
}

/** Prepare a bundle asset before the new project is opened. The caller owns its URLs. */
export async function prepareBundleAsset({ asset, signal }: { asset: AgentAsset; signal: AbortSignal }) {
	const read = await readAgentAsset(asset, signal);
	if (!("file" in read)) throw new Error(`Failed to read asset: ${read.filePath}`);
	let reason = "media could not be imported";
	let video: UndecodableVideoDetails | undefined;
	const processed = await processMediaFile({ file: read.file, signal, onFailure: (why, details) => { reason = why; video = details; } });
	if (!processed) throw new AssetLoadError(read.filePath, reason, video);
	const credit = readCredit(read);
	const mediaAsset = { ...processed, id: generateUUID(), name: read.name, words: read.words, ...(read.importedFrom && { importedFrom: read.importedFrom }), ...(credit && { credit }) };
	return { mediaAsset, loaded: loadedMedia(asset, mediaAsset, read) };
}

/** Load an asset for the draft that requested it. */
export async function loadAgentAsset({ session, asset, stagedIds }: {
	session: MediaImportSession;
	asset: AgentAsset;
	stagedIds?: string[];
}): Promise<LoadedMedia> {
	session.signal.throwIfAborted();
	const read = await readAgentAsset(asset, session.signal, importedAgentFile);
	if ("existing" in read) return loadedMedia(asset, read.existing, read);
	let video: UndecodableVideoDetails | undefined;
	try {
		let reason = "media could not be imported";
		// The project or bundle decides the frame rate for these imports.
		const credit = readCredit(read);
		const imported = await EditorCore.getInstance().media.importFile({
			session, file: read.file, name: read.name, words: read.words, ratchetFps: false, stagedIds, importedFrom: read.importedFrom, ...(credit && { credit }),
			onFailure: (why, details) => { reason = why; video = details; },
		});
		if (!imported) throw new Error(reason);
		return loadedMedia(asset, imported, read);
	} catch (error) {
		throw new AssetLoadError(read.filePath, error instanceof Error ? error.message : String(error), video);
	}
}

/** Media already in the project, for an element with `mediaId` (`model3d` elements use it as a model). */
export function existingAgentMedia(e: AgentElement): LoadedMedia {
	const media = EditorCore.getInstance().media;
	const asset = media.getAssets().find((m) => m.id === e.mediaId);
	if (!asset) {
		const missing = media.getMissingMedia().find(({ id }) => id === e.mediaId);
		if (missing) throw new Error(`Media ${missing.name} (${missing.id}) could not be read when the project opened: ${missing.error}`);
		throw new Error(`Media not in project: ${e.mediaId}`);
	}
	return {
		id: asset.id, type: e.model3d ? "model" : asset.type, name: asset.name, width: asset.width, height: asset.height, duration: asset.duration,
		...(asset.hasAudio !== undefined ? { hasAudio: asset.hasAudio } : {}), ...(asset.words ? { words: asset.words } : {}),
	};
}

/**
 * Fails when the file of project media `id` can no longer be read. A saved file is read from the
 * server as it plays, so one removed or changed there since the project opened would leave clips that
 * show and play nothing; a draft that would place it is refused before the timeline changes.
 */
export async function checkExistingMediaReadable(id: string): Promise<void> {
	const asset = EditorCore.getInstance().media.getAssets().find((m) => m.id === id);
	if (!asset) return;
	try {
		await checkMediaFileReadable(asset.file);
	} catch (error) {
		throw new Error(`Media ${asset.name} (${id}) cannot be used: ${error instanceof Error ? error.message : String(error)}`);
	}
}
