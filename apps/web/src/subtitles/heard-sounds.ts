// Which sounds of the timeline captions listen to. Everything playing at once is one mix for the recognizer, and
// over music it writes words nobody said: music that is known to be music stays out of that mix, and the person
// can leave out any other sound.
import type { AudibleClip, TranscriptMedia } from "@/agent/packed-transcript";
import type { MediaBeats } from "@/media/beats";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";

type SoundMedia = TranscriptMedia & { beats?: MediaBeats };

/** A file of the project heard on the timeline. `heard`: captions listen to it. */
export type HeardSound = { id: string; name: string; heard: boolean };

/** Read for words and none was found, or not read and its beats were found: a song, or a sound without speech. */
const isMusic = ({ words, beats }: SoundMedia) => (Array.isArray(words) ? words.length === 0 : !!beats?.at.length);

/**
 * The files among `clips` (audibleClips of the timeline), in the order they come in. Music is left out unless nothing
 * else plays. `choose`: there is something to choose, more than one file with a sound on its own (music, a
 * voice-over) or a song among them; only then `choices` (by media ID) count, and they go before the guess. Sounds
 * from the library are not listed: they are no speech.
 */
export function heardSounds(clips: readonly AudibleClip<SoundMedia>[], choices: Readonly<Record<string, boolean>> = {}): { sounds: HeardSound[]; choose: boolean } {
	const files = new Map<string, { asset: SoundMedia; start: number }>();
	let alone = false;
	for (const { asset, start, element } of clips) {
		if (!asset) continue;
		alone ||= element.type === "audio";
		if (start < (files.get(asset.id)?.start ?? Infinity)) files.set(asset.id, { asset, start });
	}
	const assets = [...files.values()].sort((a, b) => a.start - b.start).map(({ asset }) => asset);
	const onlyMusic = assets.every(isMusic);
	const choose = assets.length > 1 && (alone || (!onlyMusic && assets.some(isMusic)));
	return { choose, sounds: assets.map((asset) => ({ id: asset.id, name: asset.name, heard: (choose ? choices[asset.id] : undefined) ?? (onlyMusic || !isMusic(asset)) })) };
}

const isLibrary = (element: TimelineElement) => element.type === "audio" && element.sourceType === "library";

/** The clips that captions hear: without the files left out, and without library sounds when a file is heard. */
export function heardClips<M extends TranscriptMedia>(clips: readonly AudibleClip<M>[], sounds: readonly HeardSound[]): AudibleClip<M>[] {
	const heard = new Set(sounds.filter((sound) => sound.heard).map(({ id }) => id));
	return clips.filter(({ element, asset }) => (isLibrary(element) ? !heard.size : !asset || heard.has(asset.id)));
}

const silenced = <T extends TimelineElement>(element: T): T => ({ ...element, params: { ...element.params, muted: true } });

/**
 * The scene and the project's scenes as captions hear them: the files left out are muted, and library sounds too
 * when a file is heard. What is unchanged is returned as it is.
 */
export function onlyHeardSounds(root: TScene, scenes: TScene[], sounds: readonly HeardSound[]): { root: TScene; scenes: TScene[] } {
	const left = new Set(sounds.filter(({ heard }) => !heard).map(({ id }) => id));
	const anyHeard = sounds.some(({ heard }) => heard);
	const leftOut = (element: TimelineElement) => (isLibrary(element) ? anyHeard : "mediaId" in element && (element.type === "audio" || element.type === "video") && left.has(element.mediaId));
	const track = <T extends TimelineTrack>(each: T): T => (each.elements.some(leftOut) ? { ...each, elements: each.elements.map((element) => (leftOut(element) ? silenced(element) : element)) } : each);
	const tracks = ({ overlay, main, audio }: SceneTracks): SceneTracks => ({ overlay: overlay.map(track), main: track(main), audio: audio.map(track) });
	const has = ({ overlay, main, audio }: SceneTracks) => [...overlay, main, ...audio].some((each) => each.elements.some(leftOut));
	const scene = (each: TScene): TScene => (has(each.tracks) ? { ...each, tracks: tracks(each.tracks) } : each);
	return { root: scene(root), scenes: scenes.map(scene) };
}
