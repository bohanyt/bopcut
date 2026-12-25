import { useEffect } from "react";
import { toast } from "sonner";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { useEditor } from "@/editor/use-editor";
import { type ImportFailure, showMediaUploadToast } from "@/media/upload-toast";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { AddMediaAssetCommand, BatchCommand } from "@/commands";
import { InsertElementCommand } from "@/commands/timeline";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { getBrowserTranslator } from "@/i18n/browser";
import { mediaTimeFromSeconds } from "@/wasm";
import { isTypableDOMElement } from "@/utils/browser";
import { pastedMediaLinks } from "@/media/web-drop";
import { fetchDroppedMedia } from "@/media/web-drop-import";
import { CLIPS_CLIPBOARD_MARKER } from "@/core/managers/clipboard-manager";
import { extractMediaFilesFromClipboard, isClipMedia } from "@/media/media-utils";

export function usePasteMedia() {
	const editor = useEditor();

	useEffect(() => {
		const handlePaste = async (event: ClipboardEvent) => {
			const activeElement = document.activeElement as HTMLElement;
			const copiedClips = event.clipboardData?.getData("text/plain") === CLIPS_CLIPBOARD_MARKER;

			if (activeElement && isTypableDOMElement({ element: activeElement })) {
				// The marker stands for clips copied in the editor; typed into a field it is just noise.
				if (copiedClips) event.preventDefault();
				return;
			}

			// Under a dialog or a menu nothing is pasted behind it, as with the other keys (useKeybindingsListener).
			const { overlayDepth, isRecording, isLoadingProject } = useKeybindingsStore.getState();
			if (overlayDepth > 0 || isRecording || isLoadingProject) return;

			// Clips copied in the editor are newer than anything else on the clipboard.
			if (copiedClips) {
				event.preventDefault();
				editor.clipboard.paste();
				return;
			}

			const session = editor.media.startImport();
			if (!session) return;
			const fpsEditRevision = editor.project.getFpsEditRevision();
			// Where and when it was pasted: a link can take a while to fetch.
			const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
			const startTime = editor.playback.getCurrentTime();

			let files = extractMediaFilesFromClipboard({
				clipboardData: event.clipboardData,
			});
			if (files.length === 0) {
				event.preventDefault();
				// A pasted image link (or HTML with an image) becomes media; anything else pastes copied clips.
				const links = pastedMediaLinks(event.clipboardData);
				if (links.length === 0) {
					editor.clipboard.paste();
					return;
				}
				files = await fetchDroppedMedia({ groups: [links], signal: session.signal, kind: "paste" });
				if (session.signal.aborted || files.length === 0) return;
			}

			event.preventDefault();
			const pasted = await editor.media.joinSplitFiles({ session, files });
			if (session.signal.aborted || !pasted?.length) return;
			files = pasted;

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
							if (editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
								(existing ? reusedNames : assetNames).push(asset.name);
								kept = true;
								continue;
							}
							const adjustFps = editor.project.getFpsEditRevision() === fpsEditRevision;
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
								startTime,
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
				console.error("Failed to paste media:", error);
			}
		};

		window.addEventListener("paste", handlePaste);
		return () => window.removeEventListener("paste", handlePaste);
	}, [editor]);
}
