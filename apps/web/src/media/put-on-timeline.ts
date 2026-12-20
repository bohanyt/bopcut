// Media just added, put on the timeline one after another (Add from link's Put on the timeline, #1733).
import { BatchCommand } from "@/commands";
import { InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import type { ClipMediaAsset, MediaAsset } from "@/media/types";
import { isClipMedia } from "@/media/media-utils";
import { toElementDurationTicks } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import type { MediaTime } from "@/wasm";

/** Where the last clip on a track ends. */
export const endOfTrack = (track: { elements: readonly { startTime: number; duration: number }[] }): number =>
	track.elements.reduce((end, element) => Math.max(end, element.startTime + element.duration), 0);

type Placed = { asset: ClipMediaAsset; startTime: MediaTime; duration: MediaTime; onMain: boolean };

/**
 * Where each asset goes, in order: a video or picture after the last clip on Main, each after the one
 * before; a sound on an audio track, from the playhead on.
 */
export function placesInOrder({ assets, mainEnd, playhead }: { assets: readonly ClipMediaAsset[]; mainEnd: number; playhead: number }): Placed[] {
	let main = mainEnd;
	let sound = playhead;
	return assets.map((asset) => {
		// No length known yet (or none): the length a new clip gets, as the insert itself gives it.
		const duration = toElementDurationTicks({ seconds: asset.duration });
		const onMain = asset.type !== "audio";
		const startTime = (onMain ? main : sound) as MediaTime;
		if (onMain) main += duration;
		else sound += duration;
		return { asset, startTime, duration, onMain };
	});
}

/**
 * Puts `assets` on the open timeline in order (see placesInOrder), in one Undo step. Nothing is placed when
 * Main is locked and a picture would go there ("mainLocked"), or when no timeline is open ("none").
 */
export function putOnTimeline(editor: EditorCore, added: readonly MediaAsset[]): "placed" | "mainLocked" | "none" {
	const assets = added.filter(isClipMedia);
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene || !assets.length) return "none";
	const main = scene.tracks.main;
	if (main.locked && assets.some(({ type }) => type !== "audio")) return "mainLocked";
	const mainEnd = endOfTrack(main);
	const commands = placesInOrder({ assets, mainEnd, playhead: editor.playback.getCurrentTime() }).map(({ asset, startTime, duration, onMain }) =>
		new InsertElementCommand({
			element: buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name: asset.name, duration, startTime }),
			placement: onMain ? { mode: "explicit", trackId: main.id } : { mode: "auto" },
		}));
	editor.command.execute({ command: commands.length === 1 ? commands[0] : new BatchCommand(commands) });
	return "placed";
}
