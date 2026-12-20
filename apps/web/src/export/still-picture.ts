// Whether a scene can be saved as one picture (a cover, a title card, a quote), and whether anything in it moves.
// The Export panel saves one that stands still as a PNG first, with a video one press away; one that moves is a
// video first, with the picture one press away.
import { readPresetSettings } from "@/animation/presets";
import { getGraphicDefinition } from "@/graphics";
import { isLottieFile, isModelFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import { model3dState } from "@/model3d/state";
import type { SceneTracks, TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

const PICTURED: ReadonlySet<TimelineElement["type"]> = new Set(["image", "text", "graphic", "sticker", "effect"]);

export interface PictureSpan {
	/** When all of the clips show. */
	from: MediaTime;
	to: MediaTime;
	/** A clip has keyframes, comes in or goes out with a preset, draws itself, or is a 3D model that may play. */
	moves: boolean;
}

/**
 * The stretch in which all clips of a scene of pictures, text, graphics and stickers show, or null for a scene
 * that is no single picture: with a video, a sound, a compound clip, a caption or a Lottie animation, or with
 * clips that follow one another. Hidden clips and tracks do not count. Grain is no movement here.
 */
export function pictureSpan(tracks: SceneTracks, assets: readonly Pick<MediaAsset, "id" | "file">[]): PictureSpan | null {
	if (tracks.audio.some((track) => track.elements.length > 0)) return null;
	const shown = [...tracks.overlay, tracks.main].filter((track) => !track.hidden)
		.flatMap((track): TimelineElement[] => track.elements).filter((element) => !("hidden" in element && element.hidden));
	if (!shown.some((element) => element.type !== "effect")) return null;
	const files = new Map(assets.map(({ id, file }) => [id, file]));
	let moves = false;
	for (const element of shown) {
		if (!PICTURED.has(element.type) || (element.type === "text" && element.caption)) return null;
		const file = element.type === "image" ? files.get(element.mediaId) : undefined;
		if (file && isLottieFile(file)) return null;
		const preset = readPresetSettings(element.params);
		moves ||= Object.keys(element.animations ?? {}).length > 0 || !!preset.in || !!preset.out
			|| (element.type === "graphic" && !!getGraphicDefinition({ definitionId: element.definitionId }).animated)
			|| (!!file && isModelFile(file) && model3dState(element.params).animation === "play");
	}
	const from = shown.reduce((latest, { startTime }) => (startTime > latest ? startTime : latest), shown[0].startTime);
	const ends = shown.map(({ startTime, duration }) => (startTime + duration) as MediaTime);
	const to = ends.reduce((first, end) => (end < first ? end : first), ends[0]);
	return from < to ? { from, to, moves } : null;
}

/**
 * The moment to save: the playhead, where the preview shows it, or else one with every clip (halfway when they
 * move, so what comes in is there).
 */
export function pictureMoment({ from, to, moves }: PictureSpan, playhead: MediaTime): MediaTime {
	if (playhead >= from && playhead < to) return playhead;
	return moves ? ((from + Math.floor((to - from) / 2)) as MediaTime) : from;
}
