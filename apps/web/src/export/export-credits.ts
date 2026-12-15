// The credit lines an exported video needs (#1712): sounds found online keep their licence and credit in
// their media item, and the Export panel lists the lines to paste into the video's description.
import { visibleRangeElements } from "@/agent/range-view-project";
import type { MediaAsset } from "@/media/types";
import { creditsToGive } from "@/sounds/sound-credit";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

export type ExportCredits = ReturnType<typeof creditsToGive>;

/**
 * The credits of the media that `root` (the scene the export renders) uses, inside compound clips too, in the
 * order they first play: the lines CC BY and CC BY-SA ask for, each once, and whether one is CC BY-SA.
 */
export function exportCredits({ root, scenes, assets }: { root: TScene; scenes: TScene[]; assets: readonly Pick<MediaAsset, "id" | "credit">[] }): ExportCredits {
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	const byId = new Map(assets.map((asset) => [asset.id, asset.credit]));
	if (!(duration > 0) || ![...byId.values()].some(Boolean)) return { lines: [], shareAlike: false };
	const used = Array.from(visibleRangeElements(root, scenes, { from: 0, to: duration, rows: 1 }))
		.flatMap(({ element, start }) => ("mediaId" in element && typeof element.mediaId === "string" ? [{ start, credit: byId.get(element.mediaId) }] : []))
		.sort((a, b) => a.start - b.start);
	return creditsToGive(used.map(({ credit }) => credit));
}
