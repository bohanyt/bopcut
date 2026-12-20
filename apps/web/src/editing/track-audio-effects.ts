import { copyAudioFx } from "@/media/audio-chain";
import type { MediaAsset } from "@/media/types";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { isSourceAudioEnabled } from "@/timeline/audio-separation";
import { isLockedElement } from "@/timeline/lock";
import type { ElementUpdate } from "@/timeline/update-pipeline";

/** Whether the clip takes audio effects: it plays its own sound, and its file has some. */
function takesAudioEffects(element: TimelineElement, mediaAssets: readonly MediaAsset[]): boolean {
	if (element.type === "audio") return true;
	return element.type === "video" && isSourceAudioEnabled({ element }) && mediaAssets.find(({ id }) => id === element.mediaId)?.hasAudio !== false;
}

const trackOf = (tracks: SceneTracks, trackId: string) => [...tracks.overlay, tracks.main, ...tracks.audio].find(({ id }) => id === trackId);

/** The other clips on a clip's track that can have its audio effects, and how many more could but are locked. */
export function otherSoundClips({ tracks, source, mediaAssets }: {
	tracks: SceneTracks;
	source: ElementRef;
	mediaAssets: readonly MediaAsset[];
}): { clips: TimelineElement[]; locked: number } {
	const track = trackOf(tracks, source.trackId);
	const elements: readonly TimelineElement[] = track?.elements ?? [];
	const others = elements.filter((element) => element.id !== source.elementId && takesAudioEffects(element, mediaAssets));
	const clips = others.filter((element) => !isLockedElement(track, element));
	return { clips, locked: others.length - clips.length };
}

/** The updates that give those clips the source's audio effects, in place of their own: only for the ones that differ. */
export function planTrackAudioEffects({ tracks, source, mediaAssets }: {
	tracks: SceneTracks;
	source: ElementRef;
	mediaAssets: readonly MediaAsset[];
}): { updates: ElementUpdate[]; locked: number } {
	const elements: readonly TimelineElement[] = trackOf(tracks, source.trackId)?.elements ?? [];
	const from = elements.find(({ id }) => id === source.elementId);
	const { clips, locked } = otherSoundClips({ tracks, source, mediaAssets });
	if (!from || !("params" in from)) return { updates: [], locked };
	const updates = clips.flatMap((element): ElementUpdate[] => {
		if (!("params" in element)) return [];
		const params = copyAudioFx(from.params, element.params);
		return Object.keys(params).length ? [{ trackId: source.trackId, elementId: element.id, patch: { params } as Partial<TimelineElement> }] : [];
	});
	return { updates, locked };
}
