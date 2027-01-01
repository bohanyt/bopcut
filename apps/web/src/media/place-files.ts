import { toast } from "sonner";
import { AddMediaAssetCommand, BatchCommand } from "@/commands";
import { InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import type { MediaImportSession } from "@/core/managers/media-manager";
import { getBrowserTranslator } from "@/i18n/browser";
import { isClipMedia } from "@/media/media-utils";
import { type ImportFailure, showMediaUploadToast } from "@/media/upload-toast";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { type MediaTime, mediaTimeFromSeconds } from "@/wasm";

/** The spot of the timeline that files pasted or dropped on the preview go to, and the frame rate as it was then. */
export type Place = { sceneId: string | undefined; startTime: MediaTime; fpsEditRevision: symbol | undefined };
export const placeNow = (editor: EditorCore): Place => ({
	sceneId: editor.scenes.getActiveSceneOrNull()?.id,
	startTime: editor.playback.getCurrentTime(),
	fpsEditRevision: editor.project.getFpsEditRevision(),
});

/** Brings files in and puts each on the timeline at `place`; says what came and what could not be read. */
export async function placeFilesAt({ editor, session, files: given, place }: {
	editor: EditorCore; session: MediaImportSession; files: File[]; place: Place;
}): Promise<void> {
	const files = await editor.media.joinSplitFiles({ session, files: given });
	if (session.signal.aborted || !files?.length) return;
	try {
		await showMediaUploadToast({
			filesCount: files.length,
			promise: async () => {
				if (session.signal.aborted) return { uploadedCount: 0 };
				let kept = false;
				const assetNames: string[] = [];
				const reusedNames: string[] = [];
				const luts: string[] = [];
				const failed: ImportFailure[] = [];

				for (const file of files) {
					if (session.signal.aborted) break;
					// A file already in Media is placed from there: no second copy, and Undo leaves it in Media.
					const existing = editor.media.reuseImportedFile({ session, file });
					const asset = existing ?? await editor.media.importFile({
						session, file, ratchetFps: false,
						// Two files or more: a failure shows no toast of its own, the batch sums them up.
						quiet: files.length > 1, onFailure: (reason) => failed.push({ name: file.name, reason }),
					});
					if (session.signal.aborted) break;
					if (!asset || !editor.media.getAssets().some(({ id }) => id === asset.id)) continue;
					if (!isClipMedia(asset)) {
						luts.push(asset.name);
						continue;
					}
					// Another scene was opened meanwhile: it was not meant for that one, and waits in Media.
					if (editor.scenes.getActiveSceneOrNull()?.id !== place.sceneId) {
						(existing ? reusedNames : assetNames).push(asset.name);
						kept = true;
						continue;
					}
					const adjustFps = editor.project.getFpsEditRevision() === place.fpsEditRevision;
					if (adjustFps) editor.project.ratchetFpsForImportedMedia({ importedAssets: [asset] });
					const duration =
						asset.duration != null
							? mediaTimeFromSeconds({ seconds: asset.duration })
							: DEFAULT_NEW_ELEMENT_DURATION;
					const trackType = asset.type === "audio" ? "audio" : "video";

					const element = buildElementFromMedia({
						mediaId: asset.id,
						mediaType: asset.type,
						name: asset.name,
						duration,
						startTime: place.startTime,
						buffer:
							asset.type === "audio"
								? new AudioBuffer({ length: 1, sampleRate: 44100 })
								: undefined,
					});

					const insertCmd = new InsertElementCommand({
						element,
						placement: { mode: "auto", trackType },
						initializeFps: adjustFps,
					});
					if (existing) {
						editor.command.execute({ command: insertCmd });
						reusedNames.push(asset.name);
						continue;
					}
					const addMedia = new AddMediaAssetCommand({
						projectId: session.projectId, assetId: asset.id, ratchetFps: adjustFps,
					});
					editor.command.execute({ command: new BatchCommand([addMedia, insertCmd]) });
					assetNames.push(asset.name);
				}

				if (kept) toast.info(getBrowserTranslator()("media.sceneChanged"));
				return { uploadedCount: assetNames.length, assetNames, reusedNames, luts, failed };
			},
		});
	} catch (error) {
		console.error("Failed to add media:", error);
	}
}
