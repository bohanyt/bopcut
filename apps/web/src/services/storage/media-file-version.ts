// Keep the disk revision with the File instance without changing the imported file's metadata.
import { isRemoteMediaFile, type MediaFile } from "@/media/media-file";

const versions = new WeakMap<File, string>();

/** Where the server keeps a media file (its URL), and the file's revision there. */
export type SavedMediaFile = { url: string; revision: string };

const saved = new WeakMap<File, SavedMediaFile>();
const waiting = new WeakMap<File, ((saved: SavedMediaFile) => void)[]>();

/** Records the revision a file was saved or read at, and, with `url`, where the server keeps it. */
export function recordMediaFileVersion(file: File, version: string | null, url?: string): void {
	if (!version) return;
	versions.set(file, version);
	if (!url) return;
	const where = { url, revision: version };
	saved.set(file, where);
	const calls = waiting.get(file) ?? [];
	waiting.delete(file);
	for (const call of calls) call(where);
}

/**
 * Calls `then` with where the server keeps `file`: at once for a file read from the server or already
 * saved, or once its upload is recorded. Never for a file that is not saved.
 */
export function whenMediaFileSaved(file: MediaFile, then: (saved: SavedMediaFile) => void): void {
	if (isRemoteMediaFile(file)) {
		if (file.revision) then({ url: file.url, revision: file.revision });
		return;
	}
	const where = saved.get(file);
	if (where) then(where);
	else waiting.set(file, [...(waiting.get(file) ?? []), then]);
}

/** The disk revision the file was read at; a saved file read in parts carries its own. */
export function mediaFileVersion(file: MediaFile): string | undefined {
	return isRemoteMediaFile(file) ? file.revision : versions.get(file);
}
