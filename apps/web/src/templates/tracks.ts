import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";

export const trackList = ({ overlay, main, audio }: SceneTracks): TimelineTrack[] => [...overlay, main, ...audio];
/** Every clip, the topmost layer's first. */
export const clipList = (tracks: SceneTracks): TimelineElement[] => trackList(tracks).flatMap(({ elements }) => elements as TimelineElement[]);
export const mapTracks = ({ overlay, main, audio }: SceneTracks, change: <T extends TimelineTrack>(track: T) => T): SceneTracks =>
	({ overlay: overlay.map(change), main: change(main), audio: audio.map(change) });
/** Each clip changed, on the layer it is on. */
export const mapClips = (tracks: SceneTracks, change: <E extends TimelineElement>(element: E) => E): SceneTracks =>
	mapTracks(tracks, (track) => ({ ...track, elements: track.elements.map(change) }) as typeof track);
