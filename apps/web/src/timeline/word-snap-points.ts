// The words of captions as snap points: a cut, an effect or a sticker lands right as a word starts (pure).
import type { FrameRate } from "opencut-wasm";
import type { SceneTracks, TextElement, TimelineTrack } from "@/timeline";
import type { SnapPoint } from "@/timeline/snapping";
import { type MediaTime, mediaTime, roundFrameTicks, TICKS_PER_SECOND } from "@/wasm";

/** Words come close together: each pulls over a quarter of the way to its neighbour, so there is room to stop between two. */
const PULL = 1 / 4;

/** The words of a caption whose times were heard: not those spread evenly over the text, or typed in later. */
function heardWords(caption: TextElement["caption"]): NonNullable<TextElement["caption"]>["words"] {
	if (!caption) return [];
	const heard = caption.words.filter((word) => !word.approximate);
	// A caption that is a guess as a whole does not say so on its words.
	return caption.approximate && heard.length === caption.words.length ? [] : heard;
}

/** Whether the track has a caption with heard word times. */
export const hasTimedWords = (track: TimelineTrack): boolean =>
	track.type === "text" && track.elements.some((element) => element.type === "text" && heardWords(element.caption).length > 0);

/**
 * Where each word shown by a caption starts, on whole frames. The captions in `excludeElementIds` move with
 * the edit, and so do those of a voice clip in it.
 */
export function getWordSnapPoints({ tracks, fps, excludeElementIds }: {
	tracks: SceneTracks;
	fps: FrameRate;
	excludeElementIds?: ReadonlySet<string>;
}): SnapPoint[] {
	const points: SnapPoint[] = [];
	for (const track of tracks.overlay) {
		if (track.type !== "text" || track.hidden) continue;
		for (const element of track.elements) {
			if (element.type !== "text" || element.hidden) continue;
			if (excludeElementIds?.has(element.id) || (element.captionOf && excludeElementIds?.has(element.captionOf))) continue;
			const from = element.startTime - element.trimStart, end = element.startTime + element.duration;
			for (const word of heardWords(element.caption)) {
				const ticks = roundFrameTicks({ ticks: Math.round(from + word.start * TICKS_PER_SECOND), fps });
				if (ticks >= element.startTime && ticks < end) points.push({ time: mediaTime({ ticks }), type: "word-start", elementId: element.id, trackId: track.id });
			}
		}
	}
	points.sort((a, b) => a.time - b.time);
	// Two languages of one caption have words at the same moment: one place, not two with no room between.
	const places = points.filter((point, index) => point.time !== points[index - 1]?.time);
	return places.map((point, index) => {
		const near = Math.min(point.time - (places[index - 1]?.time ?? -Infinity), (places[index + 1]?.time ?? Infinity) - point.time);
		return Number.isFinite(near) ? { ...point, reach: Math.round(near * PULL) as MediaTime } : point;
	});
}
