// The credit lines an exported video needs (#1712): sounds found online keep their licence and credit in
// their media item, and the Export panel lists the lines to paste into the video's description.
import { visibleRangeElements } from "@/agent/range-view-project";
import type { MediaAsset } from "@/media/types";
import { creditsToGive, type MediaCredit } from "@/sounds/sound-credit";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { TICKS_PER_SECOND } from "@/wasm";

export type ExportCredits = ReturnType<typeof creditsToGive>;

/**
 * The credits of the sounds heard in the export of `root` (the scene it renders), inside compound clips too, in
 * the order they first play: the lines CC BY and CC BY-SA ask for, each once, and whether one is CC BY-SA.
 * Clips on a muted or hidden track, muted clips (or inside a muted compound clip), and an export without sound
 * (`audio` false: a GIF, or audio turned off) ask for none.
 */
export function exportCredits({ root, scenes, assets, audio = true }: {
	root: TScene; scenes: TScene[]; assets: readonly Pick<MediaAsset, "id" | "credit">[]; audio?: boolean;
}): ExportCredits {
	const none = { lines: [], shareAlike: false };
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	const byId = new Map(assets.map((asset) => [asset.id, asset.credit]));
	if (!audio || !(duration > 0) || ![...byId.values()].some(Boolean)) return none;
	// A compound clip comes before the clips inside it, so a silent one is known by then.
	const silent = new Set<string>();
	const used: { start: number; credit: MediaCredit | undefined }[] = [];
	for (const { element, start, chain, track } of visibleRangeElements(root, scenes, { from: 0, to: duration, rows: 1 })) {
		if (isTrackSilent(track) || element.params.muted === true || chain.some(({ id }) => silent.has(id))) {
			silent.add(element.id);
			continue;
		}
		if ("mediaId" in element && typeof element.mediaId === "string") used.push({ start, credit: byId.get(element.mediaId) });
	}
	return creditsToGive(used.sort((a, b) => a.start - b.start).map(({ credit }) => credit));
}
