import type { MediaAsset } from "@/media/types";
import { mediaSupportsAudio } from "@/media/media-utils";
import { hasNormalizableSound } from "@/media/clip-loudness";
import { isController } from "@/attach/controller";
import { canFollowFace } from "@/reframe/follow-trace";
import type { TimelineElement } from "@/timeline";
import { heardMediaId } from "@/timeline/clip-beats";
import { canCleanVoice } from "./clean-voice";
import { canDuckMusic } from "./duck-music";

/** A one-click tool for the selected clip (#1728), as Properties and the phone's strip show it. */
export type QuickToolId = "tightenPauses" | "followFace" | "cleanVoice" | "makeCaptions" | "lowerMusic" | "beats" | "fade" | "style" | "animation" | "editText" | "followPoint";

/**
 * What the clip is, for the tools that fit it:
 * - talking: a video with its own sound, or a recording, with speech heard or not read yet;
 * - music: a library sound, or a recording in which no speech was heard;
 * - sound: a recording whose words were not read, which could be either;
 * - picture: a video without sound of its own (muted, separated, or a file without any);
 * - text, or other (images, graphics, 3D, compound clips).
 */
export type ClipKind = "talking" | "music" | "sound" | "picture" | "text" | "other";

export function clipKind(element: TimelineElement, asset: MediaAsset | null): ClipKind {
	if (element.type === "text") return "text";
	// An empty list: the words were read and none was heard.
	const noSpeech = Array.isArray(asset?.words) && asset.words.length === 0;
	if (element.type === "audio") {
		if (element.sourceType === "library" || noSpeech) return "music";
		return asset?.words?.length ? "talking" : "sound";
	}
	if (element.type === "video") {
		const ownSound = element.isSourceAudioEnabled !== false && mediaSupportsAudio({ media: asset }) && asset?.hasAudio !== false;
		return ownSound && !noSpeech ? "talking" : "picture";
	}
	return "other";
}

/** At most this many tools show, so they fit one row of Properties. */
export const MAX_QUICK_TOOLS = 6;

/**
 * The tools that fit the clip, in order: none for a locked clip (its tools would change it). Each is one
 * the clip menu or a Properties tab already has; Tighten pauses reads recordings only (audio clips).
 * `fillsIn`: it is a template with words to fill in. `overVideo`: a video shows while it does, so it can follow a point in that.
 */
export function quickToolsFor({ element, asset, locked, fillsIn, overVideo }: { element: TimelineElement; asset: MediaAsset | null; locked: boolean; fillsIn?: boolean; overVideo?: boolean }): QuickToolId[] {
	if (locked) return [];
	const onPoint = !!overVideo && ((element.type === "text" && !element.caption) || element.type === "sticker" || element.type === "image" || (element.type === "graphic" && !isController(element)));
	const sound = hasNormalizableSound(element, element.type === "video" ? mediaSupportsAudio({ media: asset }) && asset?.hasAudio !== false : true);
	const kind = clipKind(element, asset);
	// A sound from the library has no file in Media to keep its beats with.
	const hasFile = !!asset && heardMediaId(element) !== null;
	const tools: (QuickToolId | false)[] =
		kind === "text" ? ["style", "animation", onPoint && "followPoint"]
		: kind === "talking" ? [
			element.type === "audio" && "tightenPauses",
			canFollowFace(element) && "followFace",
			canCleanVoice(element) && sound && "cleanVoice",
			"makeCaptions",
		]
		: kind === "music" ? [canDuckMusic(element) && "lowerMusic", hasFile && "beats", "fade"]
		: kind === "sound" ? ["tightenPauses", canCleanVoice(element) && sound && "cleanVoice", canDuckMusic(element) && "lowerMusic", hasFile && "beats", "fade", "makeCaptions"]
		: kind === "picture" ? [canFollowFace(element) && "followFace", "animation"]
		: [!!fillsIn && "editText", onPoint && "followPoint"];
	return tools.filter((tool): tool is QuickToolId => tool !== false).slice(0, MAX_QUICK_TOOLS);
}
