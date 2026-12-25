import type { EditorCore } from "@/core";
import { importedFileOf } from "@/media/imported-file";
import type { MediaAsset } from "@/media/types";
import type { ImportedFile } from "@/services/storage/types";

/** The file an asset was made from, as chosen on disk (the original of a conversion). */
export function fileOfAsset(asset: MediaAsset): ImportedFile | undefined {
	return asset.importedFrom ?? (asset.file ? importedFileOf(asset.file) : undefined);
}

const isSameFile = ({ file, other }: { file: ImportedFile | undefined; other: ImportedFile }) =>
	!!file && file.name === other.name && file.size === other.size && file.lastModified === other.lastModified;

/**
 * Media is per project: what was copied in another project uses this project's import of the same file (same
 * name, size and modification time). The ids to replace, none when all are here already; null when one of the
 * files is not in this project.
 */
export function mediaHere({ editor, mediaIds, files }: {
	editor: EditorCore; mediaIds: Iterable<string>; files: Record<string, ImportedFile> | undefined;
}): Map<string, string> | null {
	const assets = editor.media.getAssets();
	const available = new Set(assets.map((asset) => asset.id));
	const ids = new Map<string, string>();
	for (const mediaId of mediaIds) {
		if (available.has(mediaId)) continue;
		const file = files?.[mediaId];
		const here = file && assets.find((asset) => isSameFile({ file: fileOfAsset(asset), other: file }));
		if (!here) return null;
		ids.set(mediaId, here.id);
	}
	return ids;
}
