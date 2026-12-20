import { EditorCore } from "@/core";
import { Command, type CommandResult } from "@/commands/base-command";
import { updateElementInSceneTracks } from "@/timeline/track-element-update";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import { addMediaTime, maxMediaTime, type MediaTime, subMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { clipSourceRange } from "./separate-voice";

/**
 * A file in Media made from a clip's source: its media id and, for a video, its length and where it starts in the
 * old file (ticks). `reversed`: the file is that part of the old one backwards, so it starts at its end.
 */
export type ReplacementSource = { mediaId: string; duration?: MediaTime; from?: MediaTime; reversed?: boolean };

/**
 * Plays a file made from a clip's source in place of it: an upscaled or reversed video, an upscaled picture, or a picture's 3D
 * model. A video clip plays the same range of the new file (which holds the clip's range with a little to
 * spare on each side), so its timing, speed, transform, keyframes, effects and masks stay as they were; an
 * upscaled picture keeps its size on screen because the file keeps its shape. Other clips of the old file
 * keep it. One Undo step.
 */
export class ReplaceClipSourceCommand extends Command {
	private savedState: SceneTracks | null = null;

	constructor(private readonly params: { trackId: string; elementId: string; source: ReplacementSource }) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const before = editor.scenes.getActiveScene().tracks;
		const { trackId, elementId, source } = this.params;
		const track = [...before.overlay, before.main, ...before.audio].find((each) => each.id === trackId);
		const element = track?.elements.find((each) => each.id === elementId) as TimelineElement | undefined;
		if (!element || (element.type !== "video" && element.type !== "image")) return;
		if (element.type === "video" && (source.duration === undefined || source.from === undefined)) return;
		this.savedState = before;
		editor.timeline.updateTracks(updateElementInSceneTracks({
			tracks: before, trackId, elementId,
			update: (clip) => {
				if (clip.type === "image") return { ...clip, mediaId: source.mediaId };
				if (clip.type !== "video") return clip;
				const duration = source.duration!;
				const { start, span } = clipSourceRange(clip);
				// Backwards, the clip's range ends `start - from` before the file's end, the point that was its start.
				const offset = maxMediaTime({ a: ZERO_MEDIA_TIME, b: source.reversed
					? subMediaTime({ a: subMediaTime({ a: addMediaTime({ a: source.from!, b: duration }), b: start }), b: span })
					: subMediaTime({ a: start, b: source.from! }) });
				const trimEnd = maxMediaTime({ a: ZERO_MEDIA_TIME, b: subMediaTime({ a: subMediaTime({ a: duration, b: offset }), b: span }) });
				return { ...clip, mediaId: source.mediaId, trimStart: offset, trimEnd, sourceDuration: duration };
			},
		}));
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
