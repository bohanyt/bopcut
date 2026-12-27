// Which sounds of the timeline captions listen to. Everything playing at once is one mix for the recognizer, and
// over music it writes words nobody said: music that is known to be music stays out of that mix, and the person
// can leave out any other sound.
import { audibleClips, type TranscriptMedia } from "@/agent/packed-transcript";
import type { MediaBeats } from "@/media/beats";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";

type SoundMedia = TranscriptMedia & { beats?: MediaBeats };

/** A file of the project heard on the timeline. `heard`: captions listen to it. */
export type HeardSound = { id: string; name: string; heard: boolean };

/** Read for words and none was found, or its beats were counted: a song, or a sound without speech. */
const isMusic = (media: SoundMedia) => !!media.beats || (Array.isArray(media.words) && media.words.length === 0);

/**
 * The files heard on `root`, in the order they come in. Music is left out unless nothing else plays; `choices`
 * (by media ID) go before that guess. Sounds from the library are not listed: they are no speech.
 */
export function heardSounds(root: TScene, scenes: TScene[], media: readonly SoundMedia[], choices: Readonly<Record<string, boolean>> = {}): HeardSound[] {
	const files = new Map<string, { asset: SoundMedia; start: number }>();
	for (const { asset, start } of audibleClips(root, scenes, media)) {
		if (asset && start < (files.get(asset.id)?.start ?? Infinity)) files.set(asset.id, { asset, start });
	}
	const sounds = [...files.values()].sort((a, b) => a.start - b.start).map(({ asset }) => asset);
	const onlyMusic = sounds.every(isMusic);
	return sounds.map((asset) => ({ id: asset.id, name: asset.name, heard: choices[asset.id] ?? (onlyMusic || !isMusic(asset)) }));
}

/** Whether there is something to choose: more than one file is heard, and one of them is a sound on its own (music, a voice-over). */
export function canChooseSounds(root: TScene, scenes: TScene[], media: readonly SoundMedia[]): boolean {
	const clips = audibleClips(root, scenes, media).filter(({ asset }) => asset);
	return new Set(clips.map(({ asset }) => asset?.id)).size > 1 && clips.some(({ element }) => element.type === "audio");
}

const silenced = <T extends TimelineElement>(element: T): T => ({ ...element, params: { ...element.params, muted: true } });

/**
 * The scene and the project's scenes as captions hear them: the files left out are muted, and library sounds too
 * when a file is heard. What is unchanged is returned as it is.
 */
export function onlyHeardSounds(root: TScene, scenes: TScene[], sounds: readonly HeardSound[]): { root: TScene; scenes: TScene[] } {
	const left = new Set(sounds.filter(({ heard }) => !heard).map(({ id }) => id));
	const anyHeard = sounds.some(({ heard }) => heard);
	const leftOut = (element: TimelineElement) => (element.type === "audio" && element.sourceType === "library" ? anyHeard : (element.type === "audio" || element.type === "video") && left.has(element.mediaId));
	const track = <T extends TimelineTrack>(each: T): T => (each.elements.some(leftOut) ? { ...each, elements: each.elements.map((element) => (leftOut(element) ? silenced(element) : element)) } : each);
	const tracks = ({ overlay, main, audio }: SceneTracks): SceneTracks => ({ overlay: overlay.map(track), main: track(main), audio: audio.map(track) });
	const has = ({ overlay, main, audio }: SceneTracks) => [...overlay, main, ...audio].some((each) => each.elements.some(leftOut));
	const scene = (each: TScene): TScene => (has(each.tracks) ? { ...each, tracks: tracks(each.tracks) } : each);
	return { root: scene(root), scenes: scenes.map(scene) };
}
