import { fillScale } from "@/media/fill-scale";
import type { MediaAsset } from "@/media/types";
import { buildTransformFromParams } from "@/rendering";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import type { ElementRef } from "@/timeline/types";
import { isLockedElement } from "@/timeline/lock";

type Size = { width: number; height: number };

/** The ids of every clip on the timeline's tracks, to tell the clips that came in since. */
export function clipIds(tracks: SceneTracks): Set<string> {
	return new Set([...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) => track.elements.map(({ id }) => id)));
}

/** A clip still as it lands: the whole picture fit in the frame, not moved, sized or animated. */
function asLanded(element: TimelineElement): boolean {
	const { scaleX, scaleY, position, rotate } = buildTransformFromParams({ params: element.params });
	const animated = Object.keys(element.animations ?? {}).some((path) => path.startsWith("transform"));
	return scaleX === 1 && scaleY === 1 && position.x === 0 && position.y === 0 && rotate === 0 && !animated;
}

const isLandscape = (size: Partial<Size> | null | undefined) => !!size?.width && !!size.height && size.width > size.height;
const isVertical = (size: Size | null) => !!size && size.height > size.width;

/** Video clips of `mediaId` on the visual tracks that are still as they landed, and not locked. */
function landedClips(tracks: SceneTracks, mediaId: string): { track: TimelineTrack; element: TimelineElement }[] {
	return [...tracks.overlay, tracks.main].flatMap((track) => track.elements
		.filter((element) => element.type === "video" && element.mediaId === mediaId && !isLockedElement(track, element) && asLanded(element))
		.map((element) => ({ track, element })));
}

/**
 * The clip to offer a vertical layout for (#1727): a video clip that came in since `before`, from a
 * landscape recording, into a vertical frame, still as it landed (bars above and below), from a
 * recording not offered yet. Null for none.
 */
export function landscapeOffer({ before, tracks, assets, canvas, asked }: {
	before: ReadonlySet<string>;
	tracks: SceneTracks;
	assets: readonly MediaAsset[];
	canvas: Size | null;
	asked: (mediaId: string) => boolean;
}): { clip: ElementRef; mediaId: string } | null {
	if (!isVertical(canvas)) return null;
	for (const track of [...tracks.overlay, tracks.main]) {
		for (const element of track.elements) {
			if (element.type !== "video" || before.has(element.id) || asked(element.mediaId)) continue;
			const asset = assets.find(({ id }) => id === element.mediaId);
			if (!isLandscape(asset) || isLockedElement(track, element) || !asLanded(element)) continue;
			return { clip: { trackId: track.id, elementId: element.id }, mediaId: element.mediaId };
		}
	}
	return null;
}

/** Whether the offered clip is still there and as it landed: once it is moved, sized or deleted, the offer goes. */
export function offerStands({ tracks, clip, canvas }: { tracks: SceneTracks; clip: ElementRef; canvas: Size | null }): boolean {
	if (!isVertical(canvas)) return false;
	const track = [...tracks.overlay, tracks.main].find(({ id }) => id === clip.trackId);
	const element = track?.elements.find(({ id }) => id === clip.elementId);
	return !!track && !!element && !isLockedElement(track, element) && asLanded(element);
}

/**
 * Fill the frame: every clip of the recording still as it landed, sized to cover the frame (cropping
 * the sides), centred. One update each, for one Undo step.
 */
export function fillUpdates({ tracks, mediaId, asset, canvas }: { tracks: SceneTracks; mediaId: string; asset: MediaAsset | null; canvas: Size | null }) {
	const scale = fillScale({ media: asset, canvas });
	if (scale === null) return [];
	return landedClips(tracks, mediaId).map(({ track, element }) => ({
		trackId: track.id,
		elementId: element.id,
		patch: { params: { ...element.params, "transform.scaleX": scale, "transform.scaleY": scale } },
	}));
}

const ASKED_KEY = "landscape-offers";
/** Recordings remembered as offered: the oldest go past this many. */
const ASKED_LIMIT = 300;

/** The recordings the bar was shown for, per project, kept in this browser so each is offered once. */
export function createAskedRecordings(storage: () => Pick<Storage, "getItem" | "setItem"> | null) {
	const read = (): string[] => {
		try {
			const value: unknown = JSON.parse(storage()?.getItem(ASKED_KEY) ?? "[]");
			return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
		} catch {
			return [];
		}
	};
	const key = (projectId: string, mediaId: string) => `${projectId}/${mediaId}`;
	return {
		has: (projectId: string, mediaId: string) => read().includes(key(projectId, mediaId)),
		add: (projectId: string, mediaId: string) => {
			const entries = read();
			if (entries.includes(key(projectId, mediaId))) return;
			try {
				storage()?.setItem(ASKED_KEY, JSON.stringify([...entries, key(projectId, mediaId)].slice(-ASKED_LIMIT)));
			} catch {
				// No storage (private mode, full): the bar may show again after a reload.
			}
		},
	};
}

export const askedRecordings = createAskedRecordings(() => (typeof window === "undefined" ? null : window.localStorage));
