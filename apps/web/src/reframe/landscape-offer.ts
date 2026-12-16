import { fillScale } from "@/media/fill-scale";
import type { MediaAsset } from "@/media/types";
import { buildTransformFromParams } from "@/rendering";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import type { ElementRef } from "@/timeline/types";
import { isLockedElement } from "@/timeline/lock";

type Size = { width: number; height: number };

/** The visual tracks, Main first: a frame that turns vertical offers Main's first landscape clip. */
const visualTracks = (tracks: SceneTracks): TimelineTrack[] => [tracks.main, ...tracks.overlay];

/** The recordings of the video clips on the timeline's visual tracks. */
export function recordingsOn(tracks: SceneTracks): Set<string> {
	return new Set(visualTracks(tracks).flatMap((track) => track.elements.flatMap((element) => (element.type === "video" ? [element.mediaId] : []))));
}

/** A clip still as it lands: the whole picture fit in the frame, not moved, sized, animated, masked or attached to another. */
function asLanded(element: TimelineElement): boolean {
	const { scaleX, scaleY, position, rotate } = buildTransformFromParams({ params: element.params });
	const animated = Object.keys(element.animations ?? {}).some((path) => path.startsWith("transform"));
	const masked = "masks" in element && !!element.masks?.length;
	return scaleX === 1 && scaleY === 1 && position.x === 0 && position.y === 0 && rotate === 0 && !animated && !masked && !element.attachedTo;
}

const isLandscape = (size: Partial<Size> | null | undefined) => !!size?.width && !!size.height && size.width > size.height;
const isVertical = (size: Size | null) => !!size && size.height > size.width;

/** Video clips of `mediaId` on the visual tracks that are still as they landed, and not locked. */
function landedClips(tracks: SceneTracks, mediaId: string): { track: TimelineTrack; element: TimelineElement }[] {
	return visualTracks(tracks).flatMap((track) => track.elements
		.filter((element) => element.type === "video" && element.mediaId === mediaId && !isLockedElement(track, element) && asLanded(element))
		.map((element) => ({ track, element })));
}

/**
 * The clip to offer a vertical layout for (#1727): a video clip of a landscape recording that is new to
 * this timeline (not in `known`) and not offered yet, in a vertical frame, still as it landed (bars above
 * and below). Null for none.
 */
export function landscapeOffer({ known, tracks, assets, canvas, asked }: {
	known: ReadonlySet<string>;
	tracks: SceneTracks;
	assets: readonly MediaAsset[];
	canvas: Size | null;
	asked: (mediaId: string) => boolean;
}): { clip: ElementRef; mediaId: string } | null {
	if (!isVertical(canvas)) return null;
	for (const track of visualTracks(tracks)) {
		for (const element of track.elements) {
			if (element.type !== "video" || known.has(element.mediaId) || asked(element.mediaId)) continue;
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
	const track = visualTracks(tracks).find(({ id }) => id === clip.trackId);
	const element = track?.elements.find(({ id }) => id === clip.elementId);
	return !!track && !!element && !isLockedElement(track, element) && asLanded(element);
}

/**
 * Fill the frame: every clip of the recording still as it landed, sized to cover the frame (cropping
 * the sides), centred. One update each, for one Undo step; only the size is patched (params merge).
 */
export function fillUpdates({ tracks, mediaId, asset, canvas }: { tracks: SceneTracks; mediaId: string; asset: MediaAsset | null; canvas: Size | null }) {
	const scale = fillScale({ media: asset, canvas });
	if (scale === null) return [];
	return landedClips(tracks, mediaId).map(({ track, element }) => ({
		trackId: track.id,
		elementId: element.id,
		patch: { params: { "transform.scaleX": scale, "transform.scaleY": scale } },
	}));
}

/**
 * The recordings each timeline (project and Mix) has had, and whether its frame was vertical, while this
 * tab is open: the preview mounting again (fullscreen, another layout) does not make old clips new, and
 * recordings only add up, so an Undo or a split that brings a clip of one back does not either.
 */
export function createTimelineMemory() {
	const timelines = new Map<string, { recordings: Set<string>; vertical: boolean }>();
	return {
		/**
		 * The recordings `timeline` had when last looked at (null the first time: nothing on it is new), and
		 * whether its frame turned vertical since, which makes all of them new to the offer. Remembers now.
		 */
		look(timeline: string, tracks: SceneTracks, canvas: Size | null): { known: ReadonlySet<string> } | null {
			const was = timelines.get(timeline);
			const vertical = isVertical(canvas);
			timelines.set(timeline, { recordings: new Set([...(was?.recordings ?? []), ...recordingsOn(tracks)]), vertical });
			if (!was) return null;
			return { known: vertical && !was.vertical ? new Set() : was.recordings };
		},
	};
}

export const timelineMemory = createTimelineMemory();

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
