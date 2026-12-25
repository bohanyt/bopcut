// A piece of a multicam clip as ordinary clips (#1816): the recording it shows, and the sounds that are heard.
import type { AudioElement, AudioTrack, CompoundElement, OverlayTrack, TScene, VideoTrack } from "@/timeline/types";
import { buildSeparatedAudioElement, isSourceAudioEnabled } from "@/timeline/audio-separation";
import { isElementSilent } from "@/timeline/audio-state";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { generateUUID } from "@/utils/id";
import { angleOf, angleTracks } from "./angles";

/** An angle whose sound is off has clips without sound, so they can go on a track that is heard. */
const silenced = (track: VideoTrack): VideoTrack => ({
	...track, muted: false,
	elements: track.muted ? track.elements.map((element) => (element.type === "image" ? element : { ...element, params: { ...element.params, muted: true } })) : track.elements,
});

/** The sound of an angle that does not show but is heard, as sound clips in the same places. */
function soundOf(track: VideoTrack): AudioTrack | null {
	if (isTrackSilent(track)) return null;
	const elements = track.elements.flatMap((element): AudioElement[] => (element.type === "video" && isSourceAudioEnabled({ element }) && !isElementSilent({ element })
		? [{ ...buildSeparatedAudioElement({ sourceElement: element }), id: generateUUID() } as AudioElement] : []));
	return elements.length > 0 ? { ...buildEmptyTrack({ id: `${track.id}-sound`, type: "audio" }), name: track.name, ...(track.audioFx && { audioFx: track.audioFx }), elements } : null;
}

/**
 * The scene of a multicam clip with only what `piece` shows and lets hear. The angle goes back to the track the
 * piece is on (`hostTrackId`), and pieces that are opened one after another share their other tracks. An
 * ordinary compound clip's scene comes back as it is.
 */
export function contentOfPiece({ scene, piece, hostTrackId }: { scene: TScene; piece: CompoundElement; hostTrackId: string }): TScene {
	const shown = angleOf(scene, piece)?.track;
	if (!shown) return scene;
	const angles = new Set(angleTracks(scene).map(({ id }) => id));
	const heard = scene.tracks.overlay.flatMap((track) => (angles.has(track.id) && track.id !== shown.id ? soundOf(track as VideoTrack) ?? [] : []));
	return {
		...scene,
		tracks: {
			overlay: scene.tracks.overlay.flatMap((track): OverlayTrack[] => (track.id === shown.id ? [silenced(shown)] : angles.has(track.id) ? [] : [track])),
			main: scene.tracks.main,
			audio: [...heard, ...scene.tracks.audio.filter((track) => !isTrackSilent(track))],
		},
		compoundOrigin: {
			hostTrackOrder: scene.compoundOrigin?.hostTrackOrder ?? [],
			trackSources: { ...scene.compoundOrigin?.trackSources, ...Object.fromEntries(heard.map(({ id }) => [id, id])), [shown.id]: hostTrackId },
		},
	};
}
