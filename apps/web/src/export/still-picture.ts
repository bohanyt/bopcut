// Whether a scene is one still picture (a cover, a title card, a quote): nothing in it plays, moves or comes and
// goes. The Export panel then saves it as a PNG first, with a video one press away.
import { isLottieFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

const STILL: ReadonlySet<TimelineElement["type"]> = new Set(["image", "text", "graphic", "sticker", "effect"]);

/**
 * The stretch in which all of a still scene's clips show, or null for a scene that is not one: with a video, a
 * sound, a compound clip, a caption, a Lottie animation, anything that moves by itself or with keyframes, or
 * clips that follow one another. Hidden clips and tracks do not count.
 */
export function stillSpan(tracks: SceneTracks, assets: readonly Pick<MediaAsset, "id" | "file">[]): { from: MediaTime; to: MediaTime } | null {
	if (tracks.audio.some((track) => track.elements.length > 0)) return null;
	const shown = [...tracks.overlay, tracks.main].filter((track) => !track.hidden)
		.flatMap((track): TimelineElement[] => track.elements).filter((element) => !("hidden" in element && element.hidden));
	if (!shown.some((element) => element.type !== "effect")) return null;
	const files = new Map(assets.map(({ id, file }) => [id, file]));
	for (const element of shown) {
		if (!STILL.has(element.type) || Object.keys(element.animations ?? {}).length > 0) return null;
		if (element.type === "text" && element.caption) return null;
		const file = element.type === "image" ? files.get(element.mediaId) : undefined;
		if (file && isLottieFile(file)) return null;
	}
	const from = shown.reduce((latest, { startTime }) => (startTime > latest ? startTime : latest), shown[0].startTime);
	const ends = shown.map(({ startTime, duration }) => (startTime + duration) as MediaTime);
	const to = ends.reduce((first, end) => (end < first ? end : first), ends[0]);
	return from < to ? { from, to } : null;
}
