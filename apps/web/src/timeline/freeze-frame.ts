// Freeze frame: a video clip is split at a time and a still of that frame is held there for a while,
// as an image clip that looks the same as the frame (pure).
import { effectsAt } from "@/effects/at-time";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import { withoutPresetSide } from "@/animation/presets";
import type { AnimationPath } from "@/animation/types";
import { masksAt } from "@/masks/at-time";
import type { ImageElement, SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { splitElementAt } from "@/timeline/split";
import { followClipLinks, isLinkedCaption } from "@/timeline/caption-link";
import { isLockedElement } from "@/timeline/lock";
import { EQ_PARAM_KEYS } from "@/media/audio-eq";
import { AUDIO_CHAIN_PARAM_KEYS } from "@/media/audio-chain";
import { COMP_PARAM_KEYS } from "@/media/audio-compressor";
import { DYNAMICS_PARAM_KEYS } from "@/media/audio-dynamics";
import { REV_PARAM_KEYS } from "@/media/audio-reverb";
import { SAT_PARAM_KEYS } from "@/media/audio-saturation";
import { getSourceTimeAtClipTime } from "@/retime";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

/** The still's file name: the clip's name without the parts that splits add, and the moment frozen. */
export function stillFileName(clipName: string, sourceSeconds: number): string {
	const base = clipName.replace(/(?:\s+\((?:left|right|freeze)\))+$/u, "").trim() || "Clip";
	return `${base} freeze ${sourceSeconds.toFixed(2)}s.png`;
}

/** Which second of its file a video clip shows at `at` (timeline time). */
export function sourceSecondsAt(clip: VideoElement, at: MediaTime): number {
	return (clip.trimStart + getSourceTimeAtClipTime({ clipTime: at - clip.startTime, trimStart: clip.trimStart, retime: clip.retime })) / TICKS_PER_SECOND;
}

/** How long a freeze frame holds when nothing else is asked (seconds). */
export const DEFAULT_FREEZE_SECONDS = 2;

/** Params of a video that only concern its sound: a still has none. */
const SOUND_PARAMS = ["volume", "fadeIn", "fadeOut", "muted", "audioEffect", "audioEffectAmount", "pitch", ...EQ_PARAM_KEYS, ...COMP_PARAM_KEYS, ...SAT_PARAM_KEYS, ...REV_PARAM_KEYS, ...DYNAMICS_PARAM_KEYS, ...AUDIO_CHAIN_PARAM_KEYS];

type ClipTrack = { id: string; locked?: boolean; elements: TimelineElement[] };

function tracksOf(tracks: SceneTracks): ClipTrack[] {
	return [tracks.main, ...tracks.overlay, ...tracks.audio] as ClipTrack[];
}

/** The video clip and its track, or null. */
export function findVideoClip(tracks: SceneTracks, trackId: string, elementId: string): VideoElement | null {
	const track = tracksOf(tracks).find(({ id }) => id === trackId);
	const element = track?.elements.find(({ id }) => id === elementId);
	return element?.type === "video" ? element : null;
}

/**
 * The still's params: the clip's, with every keyframed value fixed at the frozen moment (the start of
 * `from`, whose keyframes begin there), no sound and no in or out animation.
 */
function stillParams(from: VideoElement): ImageElement["params"] {
	let params: ImageElement["params"] = { ...from.params };
	for (const path of Object.keys(from.animations ?? {}) as AnimationPath[]) {
		if (!(path in params)) continue;
		params[path] = resolveAnimationPathValueAtTime({ animations: from.animations, propertyPath: path, localTime: 0, fallbackValue: params[path] });
	}
	for (const key of SOUND_PARAMS) delete params[key];
	params = withoutPresetSide(withoutPresetSide(params, "in"), "out");
	return params;
}

/**
 * The tracks with a freeze frame at `at` (timeline time, inside the clip, or at its start): the part
 * before stays, a still of the frame at `at` holds for `duration`, then the rest of the clip plays. What
 * starts at or after `at` on the clip's track moves right by `duration`; with `ripple`, on every track.
 * Transition parts move with the clips they lead into, captions with the words of theirs. `space`: in a 3D scene. Null when `at` is not inside the clip.
 */
export function freezeFrameTracks({ tracks, trackId, elementId, at, duration, mediaId, newId, ripple = false, space }: {
	tracks: SceneTracks;
	trackId: string;
	elementId: string;
	at: MediaTime;
	duration: MediaTime;
	/** The still's image media. */
	mediaId: string;
	newId: () => string;
	ripple?: boolean;
	space?: boolean;
}): { tracks: SceneTracks; stillId: string; afterId: string } | null {
	const clip = findVideoClip(tracks, trackId, elementId);
	if (!clip || at < clip.startTime || at >= clip.startTime + clip.duration || duration <= 0) return null;
	// A locked clip (or one on a locked track) is not split. Clips after it may still move, as ripple moves them.
	if (isLockedElement([...tracks.overlay, tracks.main, ...tracks.audio].find((track) => track.id === trackId), clip)) return null;
	const split = at > clip.startTime ? splitElementAt({ element: clip, splitTime: at, rightId: newId() }) : null;
	if (at > clip.startTime && !split) return null;
	const left = split?.left as VideoElement | undefined;
	const right = (split?.right ?? clip) as VideoElement;
	const stillId = newId();
	const still: ImageElement = {
		id: stillId,
		type: "image",
		mediaId,
		name: `${clip.name.replace(/(?:\s+\((?:left|right|freeze)\))+$/u, "")} (freeze)`,
		startTime: at,
		duration,
		trimStart: 0 as MediaTime,
		trimEnd: 0 as MediaTime,
		params: stillParams(right),
		...(clip.hidden ? { hidden: true } : {}),
		// Effects and masks too as they are at the frozen moment.
		...(clip.effects?.length ? { effects: structuredClone(effectsAt(clip.effects, right.animations, 0)) } : {}),
		...(clip.masks?.length ? { masks: structuredClone(masksAt(right.masks, right.animations, 0)) } : {}),
	};
	const later = (element: TimelineElement) => ({ ...element, startTime: (element.startTime + duration) as MediaTime });
	const there = new Set(tracksOf(tracks).flatMap(({ elements }) => elements.map(({ id }) => id)));
	// Where such a caption goes is up to the clip that speaks it (followClipLinks).
	const followsVoice = (element: TimelineElement) => isLinkedCaption(element) && !element.locked && there.has(element.captionOf);
	const move = <T extends ClipTrack>(track: T): T => {
		if (track.id === trackId) {
			const elements = track.elements.flatMap((element): TimelineElement[] => {
				if (element.id !== clip.id) return element.startTime >= at ? [later(element)] : [element];
				return [...(left ? [left] : []), still, later(right)];
			});
			return { ...track, elements };
		}
		if (!ripple) return track;
		return { ...track, elements: track.elements.map((element) => element.startTime >= at && !(followsVoice(element) && !track.locked) ? later(element) : element) };
	};
	return {
		tracks: followClipLinks({
			before: tracks,
			after: { ...tracks, main: move(tracks.main), overlay: tracks.overlay.map(move), audio: tracks.audio.map(move) },
			space,
		}),
		stillId,
		/** The part of the clip that plays after the still (the clip itself when frozen at its start). */
		afterId: right.id,
	};
}
