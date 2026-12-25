import type { FrameRate } from "opencut-wasm";
import { collectAudibleCandidates } from "@/media/audio";
import type { MediaAsset } from "@/media/types";
import type { TimelineElement, TScene } from "@/timeline";
import { isElementSilent } from "@/timeline/audio-state";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

/** The time before the first picture of a timeline: `end` in ticks, on a frame; `heard` when a sound plays in it. */
export type EmptyStart = { end: number; heard: boolean };

/**
 * The start of `scene` where nothing is seen, as when its first clip was deleted and the others stayed. Null when
 * a picture is there from the first frame, or nowhere. An effect alone has nothing to show.
 */
export function emptyStart({ scene, scenes, assets, fps }: {
	scene: TScene;
	scenes: TScene[];
	assets: readonly Pick<MediaAsset, "id" | "type" | "hasAudio">[];
	fps: FrameRate;
}): EmptyStart | null {
	const { tracks } = scene;
	const first = [tracks.main, ...tracks.overlay]
		.filter(({ hidden }) => !hidden)
		.flatMap(({ elements }): TimelineElement[] => elements)
		.reduce((start, element) => (element.type === "effect" || ("hidden" in element && element.hidden) ? start : Math.min(start, element.startTime)), Infinity);
	if (first === Infinity) return null;
	// The first frame that shows it: one earlier would still be empty.
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const end = Math.round(Math.ceil(first / frame - 0.001) * frame);
	if (end <= 0) return null;
	return { end, heard: collectAudibleCandidates({ tracks, scenes, mediaAssets: [...assets], duration: end }).some(({ element }) => !isElementSilent({ element })) };
}
