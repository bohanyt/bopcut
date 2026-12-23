// The sound effects of a whole track (#1689): every clip on it goes through them together, after its own
// effects, so one compressor hears them all and an echo rings on from one clip into the next. Stored on the
// track as `audioFx`, with the settings a clip keeps its effects in. Preview (AudioManager) and export
// (audio-mixdown) both send a clip's sound along `trackBuses`.

import type { ParamValue, ParamValues } from "@/params";
import { sameValue } from "@/sync/ops";
import type { TimelineTrack } from "@/timeline/types";
import { AUDIO_CHAIN_PARAM_KEYS, readAudioChain } from "./audio-chain";
import { COMP_PARAM_KEYS } from "./audio-compressor";
import { DYNAMICS_PARAM_KEYS } from "./audio-dynamics";
import { EQ_PARAM_KEYS } from "./audio-eq";
import { REV_PARAM_KEYS } from "./audio-reverb";
import { SAT_PARAM_KEYS } from "./audio-saturation";

/** Every setting a track's effects have: a clip's, without its volume, fades and pitch. */
export const TRACK_SOUND_PARAM_KEYS: ReadonlySet<string> = new Set([
	...EQ_PARAM_KEYS, ...COMP_PARAM_KEYS, ...SAT_PARAM_KEYS, ...REV_PARAM_KEYS, ...DYNAMICS_PARAM_KEYS, ...AUDIO_CHAIN_PARAM_KEYS, "audioEffect", "audioEffectAmount",
]);

const NONE: Record<string, ParamValue> = Object.freeze({});

/** The track's effect settings; none for a track without them. */
export function trackAudioFx(track: TimelineTrack): Record<string, ParamValue> {
	const stored = "audioFx" in track ? track.audioFx : undefined;
	return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : NONE;
}

export const trackHasEffects = (track: TimelineTrack): boolean => readAudioChain(trackAudioFx(track)).length > 0;

/** Whether sound on the one track goes through the same effects as on the other. */
export function sameTrackEffects(a: TimelineTrack, b: TimelineTrack): boolean {
	return trackHasEffects(a) === trackHasEffects(b) && (!trackHasEffects(a) || sameValue(trackAudioFx(a), trackAudioFx(b)));
}

/** A track with effects on a clip's way to the mix. */
export interface TrackBus {
	/** `track:<track id>`, after `<compound id>/` for one inside a compound clip. */
	id: string;
	params: ParamValues;
}

/** A track taken out of a compound clip (expandCompoundAudioTracks), with the tracks that clip is on. */
export type HeardTrack = TimelineTrack & { outerBuses?: TrackBus[] };

/** What plays, or is measured, for a track's effects: the counterpart of a clip's id. */
export const trackSoundId = (trackId: string): string => {
	const inside = trackId.lastIndexOf("/") + 1;
	return `${trackId.slice(0, inside)}track:${trackId.slice(inside)}`;
};

/** The tracks with effects a clip on this one goes through, the innermost first. */
export function trackBuses(track: HeardTrack): TrackBus[] {
	const outer = track.outerBuses ?? [];
	return trackHasEffects(track) ? [{ id: trackSoundId(track.id), params: trackAudioFx(track) }, ...outer] : outer;
}
