// "Import" in a setting that uses a file of the project (a LUT, a picture): the files go into the project, and the
// setting takes the first one in the same Undo step (see components/asset-field.tsx).
import { toast } from "sonner";
import { AddMediaAssetCommand } from "@/commands";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";

export interface ImportedForSetting {
	/** The files that are in the project now, in their order; one already there is used again. */
	assets: MediaAsset[];
	/** The import of each new one, for the Undo step that uses them. */
	added: AddMediaAssetCommand[];
}

/**
 * A file that is refused says why itself (see processMediaFile) and is left out. `refused` says what keeps one from
 * being used here: the file dialog can be told to show every file, and any other would be imported as a clip's.
 */
export async function importForSetting({ editor, files, refused, namesProject }: {
	editor: EditorCore; files: readonly File[]; refused: (file: File) => string | null;
	/** See addMediaAsset. */
	namesProject?: boolean;
}): Promise<ImportedForSetting> {
	const assets: MediaAsset[] = [];
	const added: AddMediaAssetCommand[] = [];
	const session = editor.media.startImport();
	if (!session) return { assets, added };
	for (const file of files) {
		const reason = refused(file);
		if (reason) {
			toast.error(reason);
			continue;
		}
		const known = editor.media.reuseImportedFile({ session, file });
		const asset = known ?? await editor.media.importFile({ session, file, ratchetFps: false, namesProject });
		// Another project is open now: nothing here is for it.
		if (session.signal.aborted) return { assets: [], added: [] };
		if (!asset) continue;
		assets.push(asset);
		if (!known) added.push(new AddMediaAssetCommand({ projectId: session.projectId, assetId: asset.id, ratchetFps: false }));
	}
	return { assets, added };
}
