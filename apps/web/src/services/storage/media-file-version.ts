// Keep the disk revision with the File instance without changing the imported file's metadata.
import { isRemoteMediaFile, type MediaFile } from "@/media/media-file";

const versions = new WeakMap<File, string>();

export function recordMediaFileVersion(file: File, version: string | null): void {
	if (version) versions.set(file, version);
}

/** The disk revision the file was read at; a saved file read in parts carries its own. */
export function mediaFileVersion(file: MediaFile): string | undefined {
	return isRemoteMediaFile(file) ? file.revision : versions.get(file);
}
