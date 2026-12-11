import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TimelineTrack } from "@/timeline";
import { partsHiddenWithTheirClip } from "@/timeline/transition-link";

/**
 * The tracks a scene draws, bottom to top: overlay tracks and Main that are not hidden, without the
 * transition parts hidden with their clip. The renderer and the project card both read it.
 */
export function getVisualTracksBottomToTop(tracks: SceneTracks): TimelineTrack[] {
	const visibleTracks = [
		...tracks.overlay.filter((track) => !("hidden" in track && track.hidden)),
		...(!tracks.main.hidden ? [tracks.main] : []),
	];
	// A transition part is hidden with the clip it leads into.
	const hiddenParts = partsHiddenWithTheirClip(tracks);
	const withoutHiddenParts = <TTrack extends TimelineTrack>(track: TTrack): TTrack =>
		track.elements.some((element) => hiddenParts.has(element.id))
			? { ...track, elements: track.elements.filter((element) => !hiddenParts.has(element.id)) }
			: track;
	const shown = hiddenParts.size === 0 ? visibleTracks : visibleTracks.map(withoutHiddenParts);
	return shown.slice().reverse();
}

/** Whether a video or image clip is drawn from this medium: it is loaded and of the clip's own type. */
export function drawsMedia(
	element: { type: "video" | "image" },
	asset: MediaAsset | undefined,
): asset is MediaAsset & { url: string } {
	return !!asset?.file && !!asset.url && asset.type === element.type;
}
