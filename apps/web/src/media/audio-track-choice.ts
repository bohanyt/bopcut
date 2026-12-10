"use client";

// Choosing which audio track of a multi-track recording is heard (OBS can keep the mix, the microphone,
// the game and a call apart): the preview, the export, waveforms, words and the agent tools all follow it.
import { ALL_FORMATS, Input } from "mediabunny";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { mediaSource, type MediaFile } from "@/media/media-file";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";

type Editor = {
	project: { getActiveOrNull(): { metadata: { id: string } } | null };
	media: { setMediaAudioTrack(input: { id: string; track: number; tracks: number }): void };
};

/** How many audio tracks the file has (0 when it cannot be read). */
export async function countAudioTracks(file: MediaFile): Promise<number> {
	const input = new Input({ source: mediaSource(file), formats: ALL_FORMATS });
	try {
		return (await input.getAudioTracks()).length;
	} catch {
		return 0;
	} finally {
		input.dispose();
	}
}

const counted = new WeakMap<MediaFile, Promise<number>>();

/**
 * How many audio tracks the asset's file has: as recorded at import, else read from the file once per
 * file (an older import, or one with a single track), only when its menu opens. 0 while reading.
 */
export function useAudioTrackCount(asset: Pick<MediaAsset, "type" | "file" | "audioTracks" | "hasAudio">): number {
	const known = asset.audioTracks ?? (asset.type === "image" || asset.hasAudio === false ? 1 : undefined);
	const [read, setRead] = useState<{ file: MediaFile; tracks: number } | null>(null);
	useEffect(() => {
		if (known !== undefined) return;
		let live = true;
		let count = counted.get(asset.file);
		if (!count) {
			count = countAudioTracks(asset.file);
			counted.set(asset.file, count);
		}
		void count.then((tracks) => live && setRead({ file: asset.file, tracks }));
		return () => {
			live = false;
		};
	}, [known, asset.file]);
	return known ?? (read?.file === asset.file ? read.tracks : 0);
}

/** Stores the choice, then shows it; words heard on the track before are removed, and the person is told. */
export async function chooseAudioTrack(editor: Editor, asset: Pick<MediaAsset, "id" | "name" | "words">, track: number, tracks: number) {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return;
	const t = getBrowserTranslator();
	try {
		await storageService.setMediaAudioTrack({ projectId, id: asset.id, track, tracks });
	} catch (error) {
		toast.error(t("assets.audioTrackFailed", { name: asset.name }), { description: error instanceof Error ? error.message : String(error) });
		return;
	}
	if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
	editor.media.setMediaAudioTrack({ id: asset.id, track, tracks });
	if (asset.words?.length) toast.info(t("assets.audioTrackWordsCleared", { name: asset.name }));
}
