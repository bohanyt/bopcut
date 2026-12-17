import type { OverlayTrack, TimelineElement, VideoTrack } from "@/timeline";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";

/**
 * The layer a design goes on when none was chosen: the topmost one for pictures, if it is free there. Never one
 * below it, where what the topmost shows would cover the design. Undefined: it needs a layer of its own on top.
 */
export function freeLayerOnTop(overlay: readonly OverlayTrack[], span: Pick<TimelineElement, "startTime" | "duration">): VideoTrack | undefined {
	for (const track of overlay) {
		if (track.type !== "video" || track.hidden) continue;
		const free = canPlaceTimeSpansOnTrack({ track, timeSpans: [span] });
		if (free && track.locked) continue;
		return free ? track : undefined;
	}
	return undefined;
}
