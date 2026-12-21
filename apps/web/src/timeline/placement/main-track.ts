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
