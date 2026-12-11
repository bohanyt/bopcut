import { releaseMediaAssetUrls } from "@/media/url-release";
import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { mediaFileUrl } from "@/media/media-file";
import { getBrowserTranslator } from "@/i18n/browser";
import { RemovedMediaGone } from "@/services/storage/removed-media-gone";
import { toast } from "sonner";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { waveformCache } from "@/services/waveform-cache/service";
import { hasMediaId } from "@/timeline/element-utils";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import type { SceneTracks, TScene, TimelineTrack } from "@/timeline";

function withoutMedia<T extends TimelineTrack>(track: T, mediaId: string): T {
	const elements = track.elements.filter(
		(element) => !(hasMediaId(element) && element.mediaId === mediaId),
	);
	return (elements.length === track.elements.length ? track : { ...track, elements }) as T;
}

export class RemoveMediaAssetCommand extends Command {
	override readonly label = "history.removeMedia" as const;
	private removedIndex = -1;
	/** All scenes before removal: clips using the asset are removed everywhere, compound content included. */
	private savedScenes: TScene[] | null = null;
	private removedAsset: MediaAsset | null = null;
	private pendingRemoval: AbortController | null = null;
	/** An Undo found the file gone from the server and took the asset out of the bin again. */
	private fileGone = false;

	constructor({
		projectId,
		assetId,
	}: {
		projectId: string;
		assetId: string;
	}) {
		super();
		this.projectId = projectId;
		this.assetId = assetId;
	}

	private projectId: string;
	private assetId: string;

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedScenes = null;
		// Redo after an Undo that found the file gone: the bin no longer lists it, its clips still go.
		const inBin = this.takeOutOfBin(editor);
		if (!inBin && (!this.fileGone || !this.removedAsset)) {
			this.removedAsset = null;
			console.error("Media asset not found:", this.assetId);
			return;
		}

		// Remove the clips here rather than through another command, so this stays one history
		// entry and its selection intent is returned below.
		let removedClips = false;
		const previousScenes = editor.scenes.getScenes();
		const nextScenes = previousScenes.map((scene) => {
			const tracks: SceneTracks = {
				overlay: scene.tracks.overlay.map((track) => withoutMedia(track, this.assetId)),
				main: withoutMedia(scene.tracks.main, this.assetId),
				audio: scene.tracks.audio.map((track) => withoutMedia(track, this.assetId)),
			};
			const changed =
				tracks.main !== scene.tracks.main ||
				tracks.overlay.some((track, index) => track !== scene.tracks.overlay[index]) ||
				tracks.audio.some((track, index) => track !== scene.tracks.audio[index]);
			if (!changed) return scene;
			removedClips = true;
			return { ...scene, tracks };
		});
		if (removedClips) {
			this.savedScenes = previousScenes;
			editor.scenes.setScenes({ scenes: nextScenes });
			editor.timeline.updateTracks(editor.scenes.getActiveScene().tracks);
		}

		// After the clips are gone, so a save still to come sends the delete once it is written.
		if (inBin) this.deleteLater(editor);

		return removedClips ? createElementSelectionResult([]) : undefined;
	}

	/** Takes the asset out of the bin, remembering where it was; false when the bin does not list it. */
	private takeOutOfBin(editor: EditorCore): boolean {
		const assets = editor.media.getAssets();
		const index = assets.findIndex((media) => media.id === this.assetId);
		if (index < 0) return false;
		const removedAsset = assets[index];
		this.removedIndex = index;
		this.removedAsset = removedAsset;
		this.fileGone = false;
		releaseMediaAssetUrls(removedAsset);

		// Each audio track has its own waveform.
		for (let track = 0; track < Math.max(1, removedAsset.audioTracks ?? 1); track++) {
			waveformCache.clearSource({
				sourceKey: buildWaveformSourceKey({ kind: "media", id: this.assetId, track }),
			});
		}

		editor.media.setAssets({
			assets: assets.filter((media) => media.id !== this.assetId),
		});
		return true;
	}

	private deleteLater(editor: EditorCore): void {
		const removedAsset = this.removedAsset;
		if (!removedAsset) return;
		void this.deleteFromStorage(editor, removedAsset).catch((error) => {
			console.error("Failed to delete media item:", error);
		});
	}

	private async deleteFromStorage(editor: EditorCore, removedAsset: MediaAsset): Promise<void> {
		editor.media.markBinChanged({ projectId: this.projectId, id: this.assetId, asset: null });
		const session = editor.save.getCurrent();
		if (editor.save.isRunning() && session?.projectId === this.projectId && session.isDirty()) {
			// The saved timeline may still use the asset: send the delete once the edits are on disk.
			// The server refuses it while the saved project still uses the asset.
			const removal = new AbortController();
			this.pendingRemoval = removal;
			const written = await session.whenSaved(undefined, removal.signal);
			if (removal.signal.aborted) return;
			this.pendingRemoval = null;
			if (!written) return;
		}
		await editor.media.persistBinChange({ projectId: this.projectId, id: this.assetId, asset: null, removedAsset });
	}

	undo(): void {
		const editor = EditorCore.getInstance();
		this.putBackInBin(editor);
		if (this.savedScenes) {
			editor.scenes.setScenes({ scenes: this.savedScenes });
			editor.timeline.updateTracks(editor.scenes.getActiveScene().tracks);
		}
	}

	// After another tab's changes, Undo and Redo move the clips by scene changes; the bin and the file are here.
	override undoOutsideScenes(): void {
		this.putBackInBin(EditorCore.getInstance());
	}

	override redoOutsideScenes(): void {
		const editor = EditorCore.getInstance();
		// A clip another tab added since still uses it: the bin keeps it, as an import's Undo does.
		if (mediaIdsInScenes(editor.scenes.getScenes()).has(this.assetId)) return;
		if (this.takeOutOfBin(editor)) this.deleteLater(editor);
	}

	/** Stops a delete still waiting for the save, and lists the asset in the bin again where it was. */
	private putBackInBin(editor: EditorCore): void {
		const pending = this.pendingRemoval;
		pending?.abort();
		this.pendingRemoval = null;

		const assets = editor.media.getAssets();
		if (this.removedAsset && !this.fileGone && !assets.some((asset) => asset.id === this.assetId)) {
			// A file read from the server stays there while its removal can be undone, and stays readable.
			const file = this.removedAsset.file;
			const restoredAsset: MediaAsset = {
				...this.removedAsset,
				file,
				url: mediaFileUrl(file),
				thumbnailUrl: this.removedAsset.thumbnailUrl?.startsWith("blob:") ? undefined : this.removedAsset.thumbnailUrl,
			};

			const restoredBin = [...assets];
			restoredBin.splice(this.removedIndex, 0, restoredAsset);
			editor.media.setAssets({ assets: restoredBin });

			editor.media.persistBinChange({ projectId: this.projectId, id: this.assetId, asset: restoredAsset, ifMissing: !!pending }).catch((error) => {
				console.error("Failed to restore media item on undo:", error);
				if (!(error instanceof RemovedMediaGone)) return;
				// Its file is gone from the server: the bin no longer lists it (as after a reload), and its
				// clips come back showing their media as missing. Redo removes them again.
				const current = editor.media.getAssets();
				if (!current.includes(restoredAsset)) return;
				this.fileGone = true;
				editor.media.setAssets({ assets: current.filter((asset) => asset !== restoredAsset) });
				toast.error(getBrowserTranslator()("media.restoreGone", { name: error.mediaName }));
			});
		}
	}
}
