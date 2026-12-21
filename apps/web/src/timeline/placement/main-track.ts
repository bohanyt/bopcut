import type { SceneTracks, TimelineElement, TrackType, VideoTrack } from "@/timeline";
import { DEFAULT_TRACK_NAMES } from "@/timeline/tracks";
import { type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";

export const MAIN_TRACK_NAME = "Main Track";

type TrackNameKey = "timeline.mainTrackName" | "timeline.transitionPartPlain" | `timeline.defaultTrackName.${TrackType}`;

/** Each default name a new track is saved with, and its name in the interface language. */
const DEFAULT_NAME_KEYS = new Map<string, TrackNameKey>([
	[MAIN_TRACK_NAME, "timeline.mainTrackName"],
	// The lanes a transition's parts are put on (agent/draft-ops/transition.ts).
	["Transition flashes", "timeline.transitionPartPlain"],
	["Transitions", "timeline.transitionPartPlain"],
	...Object.entries(DEFAULT_TRACK_NAMES).map(
		([type, name]) => [name, `timeline.defaultTrackName.${type as TrackType}`] as const,
	),
]);

/**
 * A track's name as the timeline shows it: a default name ("Main Track", "Video track"…) in the interface
 * language (the saved name stays as it is, which agents and older projects use); any other name as written.
 */
export function shownTrackName(name: string, t: (key: TrackNameKey) => string): string {
	const key = DEFAULT_NAME_KEYS.get(name);
	return key ? t(key) : name;
}

/**
 * Whether a video or picture goes straight onto Main, wherever on the timeline it is dropped: the first one
 * does, while Main is empty and not locked, also with a song or titles already there. Not once a video track
 * above has a clip: the person is building without Main then.
 */
export function emptyMainTakesDrop(tracks: SceneTracks, mediaType: string): boolean {
	return mediaType !== "audio" && tracks.main.elements.length === 0 && !tracks.main.locked &&
		!tracks.overlay.some(({ type, elements }) => type === "video" && elements.length > 0);
}

/**
 * Where a video added with + or a double click goes while Main closes its gaps by itself: right after
 * the clips on Main, as on a magnetic main track, so videos added one after another play in that order
 * (dragging one along Main puts it elsewhere). Null where it goes by the playhead as before: for other
 * media, where Main keeps gaps, or on an empty or locked Main.
 */
export function addedVideoOnMain({ tracks, mediaType, mainCloses }: {
	tracks: SceneTracks;
	mediaType: string;
	mainCloses: boolean;
}): { trackId: string; startTime: MediaTime } | null {
	const { main } = tracks;
	if (!mainCloses || mediaType !== "video" || main.locked || main.elements.length === 0) return null;
	const end = main.elements.reduce((reach, clip) => Math.max(reach, clip.startTime + clip.duration), 0);
	return { trackId: main.id, startTime: end as MediaTime };
}

export function getEarliestMainTrackElement({
	mainTrack,
	excludeElementId,
}: {
	mainTrack: VideoTrack;
	excludeElementId?: string;
}): TimelineElement | null {
	const elements = mainTrack.elements.filter((element) => {
		return !excludeElementId || element.id !== excludeElementId;
	});
	if (elements.length === 0) {
		return null;
	}

	return elements.reduce((earliestElement, element) => {
		return element.startTime < earliestElement.startTime
			? element
			: earliestElement;
	});
}

export function enforceMainTrackStart({
	tracks,
	targetTrackId,
	requestedStartTime,
	excludeElementId,
}: {
	tracks: SceneTracks;
	targetTrackId: string;
	requestedStartTime: MediaTime;
	excludeElementId?: string;
}): MediaTime {
	if (tracks.main.id !== targetTrackId) {
		return requestedStartTime;
	}

	const earliestElement = getEarliestMainTrackElement({
		mainTrack: tracks.main,
		excludeElementId,
	});
	if (!earliestElement) {
		return ZERO_MEDIA_TIME;
	}

	if (requestedStartTime <= earliestElement.startTime) {
		return ZERO_MEDIA_TIME;
	}

	return requestedStartTime;
}
