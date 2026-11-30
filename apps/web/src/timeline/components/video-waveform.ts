import type { MediaAsset } from "@/media/types";
import { mediaSupportsAudio } from "@/media/media-utils";
import { isSourceAudioSeparated } from "@/timeline/audio-separation";
import type { ImageElement, VideoElement } from "@/timeline";

/**
 * Whether a clip on a video row draws its sound in a strip at the bottom: a video whose file has a
 * sound track that was not extracted to its own clip. Footage known to be silent (hasAudio false) draws none.
 */
export function showsVideoWaveform({ element, media }: { element: VideoElement | ImageElement; media: MediaAsset | undefined }): boolean {
	return element.type === "video" && media !== undefined && mediaSupportsAudio({ media }) &&
		media.hasAudio !== false && !isSourceAudioSeparated({ element });
}
