// Replacing the file a clip shows (or plays) and keeping the clip: its place, length, trim, speed,
// keyframes, effects and settings stay; only the source changes, and the trim moves only when the new
// file is too short for it.
import { getSourceSpanAtClipTime, getTimelineDurationForSourceSpan, shiftRetime } from "@/retime";
import type { FrameRate } from "opencut-wasm";
import { type MediaTime, TICKS_PER_SECOND, mediaTime, mediaTimeFromSeconds, roundFrameTicks, roundMediaTime } from "@/wasm";
import { isLockedElement } from "./lock";
import type { ImageElement, SceneTracks, TScene, TimelineElement, TimelineTrack, UploadAudioElement, VideoElement } from "./types";

export type MediaClip = VideoElement | ImageElement | UploadAudioElement;
/** The new file: its id, kind (`model` for a 3D model, shown by image clips), length in seconds and, for a video, whether it has sound the editor can read. */
export type ReplacementMedia = { id: string; type: "video" | "image" | "audio" | "model" | "lut"; duration?: number; hasAudio?: boolean };

/** How the clip had to change to fit the new file. */
export type ReplaceFit = "kept" | "moved-trim" | "shortened";

/** The kind of a file, with its article. */
const KINDS: Record<ReplacementMedia["type"], string> = { video: "a video", image: "an image", audio: "an audio", model: "a 3D model", lut: "a LUT" };

/** Why a clip cannot show this media, or null when it can: video clips need a video, audio clips sound (audio or video), image clips a picture or model. */
export function replaceMediaMismatch(element: MediaClip, media: Pick<ReplacementMedia, "type" | "hasAudio">): string | null {
	if (element.type === "video") return media.type === "video" ? null : `a video clip needs a video file, not ${KINDS[media.type]}`;
	if (element.type === "audio" && media.type === "video" && media.hasAudio === false) return "an audio clip needs sound, and this video has none the editor can read";
	if (element.type === "audio") return media.type === "audio" || media.type === "video" ? null : `an audio clip needs an audio or video file, not ${KINDS[media.type]}`;
	return media.type === "image" || media.type === "model" ? null : `an image clip needs an image or 3D model file, not ${KINDS[media.type]}`;
}

/** The longest frame-aligned length not past `ticks`. */
function floorToFrame(ticks: number, fps?: FrameRate): number {
	if (!fps) return Math.floor(ticks);
	const rounded = roundFrameTicks({ ticks, fps });
	if (rounded <= ticks) return rounded;
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	return Math.max(0, roundFrameTicks({ ticks: rounded - frame, fps }));
}

/**
 * The clip showing `media` instead of its file. The same part of the source plays when the new file is
 * long enough; else the trim moves back so the clip keeps its length; a file shorter than the clip
 * shortens it (its start stays). Images and models have no length: only the file changes.
 */
export function replaceClipMedia<T extends MediaClip>(element: T, media: ReplacementMedia, { fps }: { fps?: FrameRate } = {}): { element: T; fit: ReplaceFit } {
	const mismatch = replaceMediaMismatch(element, media);
	if (mismatch) throw new Error(mismatch);
	if (element.type === "image" || typeof media.duration !== "number" || !(media.duration > 0)) {
		return { element: { ...element, mediaId: media.id }, fit: "kept" };
	}
	const retime = (element as VideoElement | UploadAudioElement).retime;
	const source = mediaTimeFromSeconds({ seconds: media.duration });
	// The part of the source the clip plays now, in source ticks.
	const span = element.sourceDuration !== undefined
		? Math.max(0, element.sourceDuration - element.trimStart - element.trimEnd)
		: getSourceSpanAtClipTime({ clipTime: element.duration, trimStart: element.trimStart, retime });
	const next = { ...element, mediaId: media.id, sourceDuration: source } as T;
	if (element.trimStart + span <= source) {
		return { element: { ...next, trimEnd: mediaTime({ ticks: Math.round(source - element.trimStart - span) }) }, fit: "kept" };
	}
	// The trim moves: a speed ramp moves with it, so the clip plays as before.
	const moved = (trimStart: number) => (retime ? { retime: shiftRetime(retime, trimStart - element.trimStart) } : {});
	if (span <= source) {
		return { element: { ...next, ...moved(Math.round(source - span)), trimStart: mediaTime({ ticks: Math.round(source - span) }), trimEnd: mediaTime({ ticks: 0 }) }, fit: "moved-trim" };
	}
	const speed = { trimStart: 0, retime: shiftRetime(retime, -element.trimStart) };
	const duration = floorToFrame(getTimelineDurationForSourceSpan({ sourceSpan: source, ...speed }), fps);
	const trimEnd = Math.max(0, Math.round(source - getSourceSpanAtClipTime({ clipTime: duration, ...speed })));
	return {
		element: { ...next, ...moved(0), trimStart: mediaTime({ ticks: 0 }), trimEnd: mediaTime({ ticks: trimEnd }), duration: roundMediaTime({ time: duration }) as MediaTime },
		fit: "shortened",
	};
}

/**
 * The kind of file a relink of `id` asks for: a video when a video clip uses it (its separated sound
 * plays from the same file), else the clip's own kind.
 */
export function relinkKind({ scenes, id, kind }: { scenes: readonly TScene[]; id: string; kind: "video" | "audio" | "image" }): "video" | "audio" | "image" {
	const video = scenes.some((scene) => [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]
		.some((track) => track.elements.some((element) => element.type === "video" && element.mediaId === id)));
	return video ? "video" : kind;
}

/** The kind a relink of `id` from the media bin asks for (as relinkKind, from the clips that show it); null when none does. */
export function usedMediaKind({ scenes, id }: { scenes: readonly TScene[]; id: string }): "video" | "audio" | "image" | null {
	let kind: "audio" | "image" | null = null;
	for (const scene of scenes) {
		for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
			for (const element of track.elements) {
				if (!isMediaClip(element) || element.mediaId !== id) continue;
				if (element.type === "video") return "video";
				kind ??= element.type;
			}
		}
	}
	return kind;
}

/** Whether a clip showing `id` can take another file: one that is not locked, itself or on a locked track (as replaceMediaInScenes). */
export function hasUnlockedClip({ scenes, id }: { scenes: readonly TScene[]; id: string }): boolean {
	return scenes.some((scene) => [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio].some((track) =>
		track.elements.some((element) => isMediaClip(element) && element.mediaId === id && !isLockedElement(track as { locked?: boolean }, element))));
}

/** Whether a clip shows a file of the project (and so can have it replaced). */
export function isMediaClip(element: TimelineElement): element is MediaClip {
	return (element.type === "video" || element.type === "image" || (element.type === "audio" && element.sourceType === "upload")) && typeof (element as { mediaId?: unknown }).mediaId === "string";
}

/**
 * What a replacement changed: the clips now showing the new file (and how each fit), the locked ones
 * left as they were, and (with `skipMismatched`) the clips of a kind the file cannot serve, with the
 * first reason.
 */
export type ReplaceMediaOutcome = {
	replaced: { sceneId: string; elementId: string; fit: ReplaceFit }[];
	locked: number;
	mismatched: number;
	mismatch: string | null;
};

/**
 * Every clip showing `fromId`, in every scene (compound content included), or only `clips`, shows
 * `media` instead: each keeps its place, length, trim, keyframes and effects (see replaceClipMedia).
 * Locked clips stay as they are. A clip of a kind the file cannot serve throws, or with
 * `skipMismatched` (a relink of missing media: the video gets its file even when its separated sound
 * cannot use it) stays as it was and is counted. Pure: the editor's command below applies it.
 */
export function replaceMediaInScenes({ scenes, fromId, media, clips, fps, skipMismatched = false }: {
	scenes: readonly TScene[]; fromId: string; media: ReplacementMedia; clips?: readonly string[]; fps?: FrameRate; skipMismatched?: boolean;
}): { scenes: TScene[]; outcome: ReplaceMediaOutcome } {
	const only = clips ? new Set(clips) : null;
	const outcome: ReplaceMediaOutcome = { replaced: [], locked: 0, mismatched: 0, mismatch: null };
	const next = scenes.map((scene) => {
		let changed = false;
		const swap = <T extends TimelineTrack>(track: T): T => {
			let touched = false;
			const elements = track.elements.map((element) => {
				if (!isMediaClip(element) || element.mediaId !== fromId || (only && !only.has(element.id))) return element;
				if (isLockedElement(track as { locked?: boolean }, element)) {
					outcome.locked++;
					return element;
				}
				const mismatch = skipMismatched ? replaceMediaMismatch(element, media) : null;
				if (mismatch) {
					outcome.mismatched++;
					outcome.mismatch ??= mismatch;
					return element;
				}
				const { element: swapped, fit } = replaceClipMedia(element, media, { fps });
				outcome.replaced.push({ sceneId: scene.id, elementId: element.id, fit });
				touched = true;
				return swapped;
			});
			if (!touched) return track;
			changed = true;
			return { ...track, elements } as T;
		};
		const tracks: SceneTracks = { main: swap(scene.tracks.main), overlay: scene.tracks.overlay.map(swap), audio: scene.tracks.audio.map(swap) };
		return changed ? { ...scene, tracks, updatedAt: new Date() } : scene;
	});
	return { scenes: next, outcome };
}
