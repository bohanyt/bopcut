// The credit lines an exported video needs (#1712): sounds found online, and pictures that came with a template,
// keep their licence and credit in their media item, and the Export panel lists the lines to paste into the
// video's description.
import { visibleRangeElements } from "@/agent/range-view-project";
import type { MediaAsset } from "@/media/types";
import { creditsToGive, type MediaCredit } from "@/sounds/sound-credit";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { TICKS_PER_SECOND } from "@/wasm";
import type { ExportRange } from "./range";

export type ExportCredits = ReturnType<typeof creditsToGive>;

/**
 * The credits of the sounds heard and the pictures seen in the export of `root` (the scene it renders), inside
 * compound clips too, in the order they first play: the lines CC BY and CC BY-SA ask for, each once, and whether
 * one is CC BY-SA. Nothing hidden asks for any, and a sound only where it is heard: not on a muted track, as or in
 * a muted clip, or in an export without sound (`audio` false: a GIF, or audio turned off). An export of only the
 * sound shows no picture (`picture` false), and one of only a `part` has what is in it.
 */
export function exportCredits({ root, scenes, assets, audio = true, picture = true, part }: {
	root: TScene; scenes: TScene[]; assets: readonly Pick<MediaAsset, "id" | "credit">[]; audio?: boolean; picture?: boolean; part?: ExportRange | null;
}): ExportCredits {
	const none = { lines: [], shareAlike: false };
	const from = (part?.start ?? 0) / TICKS_PER_SECOND, to = (part?.end ?? calculateTotalDuration({ tracks: root.tracks })) / TICKS_PER_SECOND;
	const byId = new Map(assets.map((asset) => [asset.id, asset.credit]));
	if (!(to > from) || ![...byId.values()].some(Boolean)) return none;
	// A compound clip comes before the clips inside it, so a silent one is known by then.
	const silent = new Set<string>();
	const used: { start: number; credit: MediaCredit | undefined }[] = [];
	for (const { element, start, chain, track } of visibleRangeElements(root, scenes, { from, to, rows: 1 })) {
		const unheard = !audio || isTrackSilent(track) || element.params.muted === true || chain.some(({ id }) => silent.has(id));
		if (unheard) silent.add(element.id);
		if (unheard && !(picture && element.type === "image")) continue;
		if ("mediaId" in element && typeof element.mediaId === "string") used.push({ start, credit: byId.get(element.mediaId) });
	}
	return creditsToGive(used.sort((a, b) => a.start - b.start).map(({ credit }) => credit));
}
