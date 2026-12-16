// "Import .cube file" in the LUT effect: the files go into the project, and the effect takes the first one in the
// same Undo step (see lut-field.tsx).
import { toast } from "sonner";
import { AddMediaAssetCommand } from "@/commands";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isLutFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";

export interface ImportedLuts {
	/** The files that are LUTs of the project now, in their order; one already there is used again. */
	luts: MediaAsset[];
	/** The import of each new one, for the Undo step that uses them. */
	added: AddMediaAssetCommand[];
}

/** A file that is refused says why itself (see processMediaFile) and is left out. */
export async function importLuts({ editor, files }: { editor: EditorCore; files: readonly File[] }): Promise<ImportedLuts> {
	const luts: MediaAsset[] = [];
	const added: AddMediaAssetCommand[] = [];
	const session = editor.media.startImport();
	if (!session) return { luts, added };
	for (const file of files) {
		// The file dialog can be told to show every file, and any other would be imported as a clip's.
		if (!isLutFile(file)) {
			toast.error(getBrowserTranslator()("properties.lutNotCube", { name: file.name }));
			continue;
		}
		const known = editor.media.reuseImportedFile({ session, file });
		const lut = known ?? await editor.media.importFile({ session, file, ratchetFps: false });
		// Another project is open now: nothing here is for it.
		if (session.signal.aborted) return { luts: [], added: [] };
		if (!lut) continue;
		luts.push(lut);
		if (!known) added.push(new AddMediaAssetCommand({ projectId: session.projectId, assetId: lut.id, ratchetFps: false }));
	}
	return { luts, added };
}
