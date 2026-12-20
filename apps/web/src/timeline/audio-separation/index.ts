import { cloneAnimations } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import type { MediaAsset } from "@/media/types";
import { getSourceSpanAtClipTime } from "@/retime";
import { DEFAULTS } from "@/timeline/defaults";
import { EQ_PARAM_KEYS } from "@/media/audio-eq";
import { AUDIO_CHAIN_PARAM_KEYS } from "@/media/audio-chain";
import { COMP_PARAM_KEYS } from "@/media/audio-compressor";
import { DYNAMICS_PARAM_KEYS } from "@/media/audio-dynamics";
import { REV_PARAM_KEYS } from "@/media/audio-reverb";
import { SAT_PARAM_KEYS } from "@/media/audio-saturation";
import type {
	CreateUploadAudioElement,
	TimelineElement,
	AudioElement,
	UploadAudioElement,
	VideoElement,
} from "../types";

type MediaAudioState = Pick<MediaAsset, "hasAudio">;

export function isSourceAudioEnabled({
	element,
}: {
	element: VideoElement;
}): boolean {
	return element.isSourceAudioEnabled !== false;
}

export function isSourceAudioSeparated({
	element,
}: {
	element: VideoElement;
}): boolean {
	return !isSourceAudioEnabled({ element });
}

export function canExtractSourceAudio(
	element: TimelineElement,
	mediaAsset: MediaAudioState | null | undefined,
): element is VideoElement {
	return (
		element.type === "video" &&
		isSourceAudioEnabled({ element }) &&
		!!mediaAsset &&
		mediaAsset.hasAudio !== false
	);
}

export function canRecoverSourceAudio(
	element: TimelineElement,
): element is VideoElement {
	return element.type === "video" && isSourceAudioSeparated({ element });
}

/**
 * Whether an audio clip is the separated audio of a video clip: the same file, starting inside the
 * video clip at the source moment the video plays there. That is the clip Extract audio made, or a
 * piece of it still in sync after a split or trim; a clip moved elsewhere is no longer one.
 */
export function isSeparatedAudioOf({
	audio,
	video,
}: {
	audio: TimelineElement;
	video: VideoElement;
}): boolean {
	if (audio.type !== "audio" || audio.sourceType !== "upload" || audio.mediaId !== video.mediaId) return false;
	const offset = audio.startTime - video.startTime;
	if (offset < 0 || offset >= video.duration) return false;
	const expected = video.trimStart + getSourceSpanAtClipTime({ clipTime: offset, trimStart: video.trimStart, retime: video.retime });
	// Splits round the source point to a tick.
	return Math.abs(audio.trimStart - expected) <= 2;
}

export function canToggleSourceAudio(
	element: TimelineElement,
	mediaAsset: MediaAudioState | null | undefined,
): element is VideoElement {
	return (
		canRecoverSourceAudio(element) || canExtractSourceAudio(element, mediaAsset)
	);
}

export function doesElementHaveEnabledAudio({
	element,
	mediaAsset,
}: {
	element: AudioElement | VideoElement;
	mediaAsset?: MediaAudioState | null;
}): boolean {
	if (element.type === "audio") {
		return true;
	}

	return (
		!!mediaAsset &&
		mediaAsset.hasAudio !== false &&
		isSourceAudioEnabled({ element })
	);
}

/** What shapes a clip's sound after its volume: its chain of effects (gate, equalizer, compressor, de-esser, audio effect, limiter). */
const SOUND_SHAPING = new Set([...EQ_PARAM_KEYS, ...COMP_PARAM_KEYS, ...SAT_PARAM_KEYS, ...REV_PARAM_KEYS, ...DYNAMICS_PARAM_KEYS, ...AUDIO_CHAIN_PARAM_KEYS, "audioEffect", "audioEffectAmount"]);

/**
 * An audio clip that plays a clip's sound as it plays (its timing, speed, volume, fades, volume keys,
 * equalizer and audio effect).
 */
export function buildSeparatedAudioElement({
	sourceElement,
	keyframeIdPrefix,
}: {
	sourceElement: VideoElement | UploadAudioElement;
	keyframeIdPrefix?: string;
}): CreateUploadAudioElement {
	return {
		type: "audio",
		sourceType: "upload",
		mediaId: sourceElement.mediaId,
		name: sourceElement.name,
		duration: sourceElement.duration,
		startTime: sourceElement.startTime,
		trimStart: sourceElement.trimStart,
		trimEnd: sourceElement.trimEnd,
		sourceDuration: sourceElement.sourceDuration,
		params: {
			volume:
				typeof sourceElement.params.volume === "number"
					? sourceElement.params.volume
					: DEFAULTS.element.volume,
			muted: sourceElement.params.muted === true,
			...(typeof sourceElement.params.fadeIn === "number" ? { fadeIn: sourceElement.params.fadeIn } : {}),
			...(typeof sourceElement.params.fadeOut === "number" ? { fadeOut: sourceElement.params.fadeOut } : {}),
			...Object.fromEntries(Object.entries(sourceElement.params).filter(([key, value]) => SOUND_SHAPING.has(key) && value !== undefined)),
		},
		retime: sourceElement.retime && { ...sourceElement.retime },
		animations: cloneVolumeAnimations({
			animations: sourceElement.animations,
			keyframeIdPrefix,
		}),
	};
}

export function getSourceAudioActionLabel({
	element,
}: {
	element: VideoElement;
}): "Extract audio" | "Recover audio" {
	return isSourceAudioSeparated({ element })
		? "Recover audio"
		: "Extract audio";
}

function cloneVolumeAnimations({
	animations,
	keyframeIdPrefix,
}: {
	animations: ElementAnimations | undefined;
	keyframeIdPrefix?: string;
}): ElementAnimations | undefined {
	const volumeData = animations?.volume;
	if (!volumeData) {
		return undefined;
	}

	return cloneAnimations({
		animations: { volume: volumeData },
		shouldRegenerateKeyframeIds: true,
		keyframeIdPrefix,
	});
}
