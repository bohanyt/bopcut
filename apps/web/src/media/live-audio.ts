// Clip settings preview can change while the sound plays (the equalizer's, compressor's, saturation's, reverb's,
// gate's, de-esser's and limiter's), so a change to only these
// leaves the playing sound running instead of starting it again.

import { sameRetime } from "@/retime/ramp";
import { sameValue } from "@/sync/ops";
import { type AudioCapableElement, volumeCurvesOf } from "@/timeline/audio-state";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import type { AudioClipSource, LibraryAudioRequest } from "./audio";
import { EQ_PARAM_KEYS } from "./audio-eq";
import { COMP_PARAM_KEYS } from "./audio-compressor";
import { DYNAMICS_PARAM_KEYS } from "./audio-dynamics";
import { REV_PARAM_KEYS } from "./audio-reverb";
import { SAT_PARAM_KEYS } from "./audio-saturation";

export function isLiveAudioParam(key: string): boolean {
	return EQ_PARAM_KEYS.has(key) || COMP_PARAM_KEYS.has(key) || SAT_PARAM_KEYS.has(key) || REV_PARAM_KEYS.has(key) || DYNAMICS_PARAM_KEYS.has(key);
}

function sameExcept(a: object, b: object, skip: (key: string) => boolean): boolean {
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
		if (!skip(key) && !Object.is(left[key], right[key])) return false;
	}
	return true;
}

/** The same clip apart from its live settings and which of its fields a person edited (no sound in those). */
function elementDiffersOnlyLive(a: TimelineElement, b: TimelineElement): boolean {
	if (a === b) return true;
	if (a.id !== b.id || !sameExcept(a, b, (key) => key === "params" || key === "humanFields")) return false;
	const left = "params" in a ? a.params : undefined;
	const right = "params" in b ? b.params : undefined;
	if (left === right) return true;
	if (!left || !right) return false;
	return sameExcept(left, right, isLiveAudioParam);
}

function trackDiffersOnlyLive(a: TimelineTrack, b: TimelineTrack): boolean {
	if (a === b) return true;
	if (!sameExcept(a, b, (key) => key === "elements") || a.elements.length !== b.elements.length) return false;
	return a.elements.every((element, index) => elementDiffersOnlyLive(element, b.elements[index]));
}

/** Whether `after` sounds like `before` once the live settings follow: only those, if anything, changed. */
export function tracksDifferOnlyLive(before: SceneTracks, after: SceneTracks): boolean {
	if (before === after) return true;
	if (before.overlay.length !== after.overlay.length || before.audio.length !== after.audio.length) return false;
	return trackDiffersOnlyLive(before.main, after.main)
		&& before.overlay.every((track, index) => trackDiffersOnlyLive(track, after.overlay[index]))
		&& before.audio.every((track, index) => trackDiffersOnlyLive(track, after.audio[index]));
}

/** The same for every scene (compound clips play their scene's sound); a scene's save time is no change. */
export function scenesDifferOnlyLive(before: readonly TScene[], after: readonly TScene[]): boolean {
	if (before === after) return true;
	if (before.length !== after.length) return false;
	return before.every((scene, index) => {
		const other = after[index];
		return scene === other || (
			sameExcept(scene, other, (key) => key === "tracks" || key === "updatedAt")
			&& tracksDifferOnlyLive(scene.tracks, other.tracks)
		);
	});
}

/** What preview gathered to play: clips whose file is here, and library sounds still to fetch. */
export type GatheredSound = { clips: AudioClipSource[]; library: LibraryAudioRequest[] };

/** Where a clip's picture is: no sound in it. */
const isPictureParam = (key: string) => key.startsWith("transform.") || key === "opacity" || key === "blendMode";
/** A clip inside a compound plays as `<compound id>/<clip id>`. */
export const playedElementId = (clipId: string) => clipId.slice(clipId.lastIndexOf("/") + 1);

function sameSettings(a: AudioCapableElement, b: AudioCapableElement): boolean {
	return a === b || (a.type === b.type && a.sourceDuration === b.sourceDuration
		&& sameExcept(a.params, b.params, (key) => isLiveAudioParam(key) || isPictureParam(key))
		&& sameValue(volumeCurvesOf(a), volumeCurvesOf(b)));
}

/**
 * Whether the timeline still sounds as it did when its sound was gathered, apart from live settings: the same
 * parts of the same files at the same times, as loud. A title added, a picture moved or a compound clip cut
 * in two changes none of that, so the playing sound goes on.
 */
export function soundsTheSame(before: GatheredSound, after: GatheredSound): boolean {
	const [a, b] = [before, after].map(({ clips, library }) => ({ clips: clips.filter(({ muted }) => !muted), library: library.filter(({ muted }) => !muted) }));
	return a.clips.length === b.clips.length && a.library.length === b.library.length
		&& a.clips.every((clip, index) => {
			const other = b.clips[index];
			return playedElementId(clip.id) === playedElementId(other.id) && clip.file === other.file && sameRetime(clip.retime, other.retime)
				&& (["sourceKey", "startTime", "duration", "trimStart", "trimEnd", "volume", "audioTrack"] as const).every((key) => clip[key] === other[key])
				&& sameSettings(clip.timelineElement, other.timelineElement);
		})
		&& a.library.every(({ element, volume }, index) => {
			const other = b.library[index];
			return playedElementId(element.id) === playedElementId(other.element.id) && volume === other.volume && sameRetime(element.retime, other.element.retime)
				&& (["sourceUrl", "startTime", "duration", "trimStart", "trimEnd"] as const).every((key) => element[key] === other.element[key])
				&& sameSettings(element, other.element);
		});
}

/** Every clip of the tracks by id, added to `into`. */
export function collectElementsById(tracks: SceneTracks, into = new Map<string, TimelineElement>()): Map<string, TimelineElement> {
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		for (const element of track.elements) into.set(element.id, element);
	}
	return into;
}
