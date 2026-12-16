// The first clip on Main always starts at 0 (update-pipeline.ts, placement/main-track.ts and
// group-move/resolve-move.ts hold it there). When that rule holds back a trim or a drag, the person is told
// why instead of the clip quietly staying put.
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import type { SceneTracks } from "@/timeline";
import { ZERO_MEDIA_TIME, type MediaTime } from "@/wasm";

/**
 * Whether asking a clip to start at `startTime` on its track is undone by the rule: the track is Main, the
 * time is after 0, and no other clip on Main starts before it (the update pipeline then puts it back at 0).
 */
export function isHeldAtMainStart({
	tracks,
	trackId,
	elementId,
	startTime,
}: {
	tracks: SceneTracks;
	trackId: string;
	elementId: string;
	startTime: MediaTime;
}): boolean {
	if (trackId !== tracks.main.id || startTime <= ZERO_MEDIA_TIME) return false;
	return tracks.main.elements.every((element) => element.id === elementId || startTime <= element.startTime);
}

/**
 * A trim of the clip's start leaves a gap after it, which `closeGap` closes from the hint's Close the gap
 * button (#1722); a drag leaves it where it was.
 */
export function showMainStartHint(kind: "trim" | "move", closeGap?: () => void): void {
	const t = getBrowserTranslator();
	toast.info(t(kind === "trim" ? "timeline.mainStartTrim" : "timeline.mainStartMove"), {
		id: "main-start",
		...(kind === "trim" && closeGap && { action: { label: t("timeline.closeTheGap"), onClick: closeGap } }),
	});
}
