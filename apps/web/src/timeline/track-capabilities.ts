import type {
	TimelineTrack,
	VideoTrack,
	AudioTrack,
	GraphicTrack,
	TextTrack,
	EffectTrack,
} from "@/timeline";

export function canTrackHaveAudio(
	track: TimelineTrack,
): track is VideoTrack | AudioTrack {
	return track.type === "audio" || track.type === "video";
}

/** A track with nothing on it that could be heard: a mute there would look like something is wrong. */
export const hasOnlyPictures = (track: TimelineTrack): boolean =>
	track.type === "video" && track.elements.length > 0 && track.elements.every(({ type }) => type === "image");

export function canTrackBeHidden(
	track: TimelineTrack,
): track is VideoTrack | TextTrack | GraphicTrack | EffectTrack {
	return track.type !== "audio";
}

/**
 * A track nobody hears: muted, or hidden. What is hidden is gone from the preview and the export,
 * its sound too; a sound to keep is separated from its video first (the separated clip plays on).
 */
export function isTrackSilent(track: TimelineTrack): boolean {
	return (canTrackHaveAudio(track) && track.muted) || (canTrackBeHidden(track) && track.hidden === true);
}
