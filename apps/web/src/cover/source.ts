// The picture a cover is made of: the video or picture clip at the playhead, looked for inside compound clips
// too, without the captions, text and effects on it (pure).
import { isDrawnFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import { tracksShownBy } from "@/multicam/angles";
import { isCompoundElement } from "@/timeline/compound";
import { getNestedTimeAtParentTime } from "@/timeline/compound-navigation";
import { sourceSecondsAt } from "@/timeline/freeze-frame";
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import type { MediaTime } from "@/wasm";

/** The clip's name and file, and which second of a video it shows (a picture has none). */
export interface CoverSource {
	name: string;
	asset: MediaAsset;
	seconds?: number;
}

/**
 * What a cover made at `at` shows: the one selected clip there, else the clip on Main, else the topmost one. Hidden
 * clips and tracks, 3D models and Lottie animations are no picture to make a cover of.
 */
export function coverSource({ scenes, tracks, at, assets, selected = [] }: {
	scenes: readonly TScene[]; tracks: SceneTracks; at: MediaTime; assets: readonly MediaAsset[]; selected?: readonly ElementRef[];
}): CoverSource | null {
	const files = new Map(assets.map((asset) => [asset.id, asset]));
	const inside = (element: TimelineElement, time: MediaTime): CoverSource | null => {
		if (time < element.startTime || time >= element.startTime + element.duration || ("hidden" in element && element.hidden)) return null;
		if (isCompoundElement(element)) {
			const content = scenes.find(({ id }) => id === element.sceneId);
			const nested = getNestedTimeAtParentTime({ element, parentTime: time });
			return content && nested !== null ? pick(tracksShownBy(content, element), nested) : null;
		}
		if (element.type !== "video" && element.type !== "image") return null;
		const asset = files.get(element.mediaId);
		if (!asset || asset.type !== element.type || isDrawnFile(asset.file ?? asset)) return null;
		return { name: element.name, asset, ...(element.type === "video" && { seconds: sourceSecondsAt(element, time) }) };
	};
	const pick = ({ overlay, main }: SceneTracks, time: MediaTime): CoverSource | null => {
		for (const track of [main, ...overlay] as TimelineTrack[]) {
			if ("hidden" in track && track.hidden) continue;
			for (const element of track.elements) {
				const found = inside(element, time);
				if (found) return found;
			}
		}
		return null;
	};
	const chosen = selected.flatMap(({ trackId, elementId }) => {
		const track = [...tracks.overlay, tracks.main].find(({ id }) => id === trackId);
		const element = track && !("hidden" in track && track.hidden) && track.elements.find(({ id }) => id === elementId);
		return (element && inside(element, at)) || [];
	});
	// Several at once (Select all) name none of them.
	return chosen.length === 1 ? chosen[0] : pick(tracks, at);
}
