import { EditorCore } from "@/core";
import { Command, type CommandResult } from "@/commands/base-command";
import { reverseRetime, shiftRetime } from "@/retime";
import { updateElementInSceneTracks } from "@/timeline/track-element-update";
import { showsSameContent } from "@/timeline/transition-link";
import { isSeparatedAudioOf, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { isLockedElement } from "@/timeline/lock";
import type { SceneTracks, TimelineElement, UploadAudioElement } from "@/timeline/types";
import { addMediaTime, maxMediaTime, type MediaTime, subMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { clipSourceRange } from "./separate-voice";

/**
 * A file in Media made from a clip's source: its media id and, for a video, its length and where it starts in the
 * old file (ticks). `reversed`: the file is that part of the old one backwards, so it starts at its end.
 */
export type ReplacementSource = { mediaId: string; duration?: MediaTime; from?: MediaTime; reversed?: boolean };

/** The same sound from a file that holds the old one's from `from` on for `duration`; as it is when that does not hold all of it. */
function playedFrom(piece: UploadAudioElement, mediaId: string, from: MediaTime, duration: MediaTime): UploadAudioElement {
	const { start, span } = clipSourceRange(piece);
	const trimStart = subMediaTime({ a: start, b: from }), trimEnd = subMediaTime({ a: subMediaTime({ a: duration, b: trimStart }), b: span });
	if (trimStart < 0 || trimEnd < 0) return piece;
	const retime = shiftRetime(piece.retime, -from);
	return { ...piece, mediaId, trimStart, trimEnd, sourceDuration: duration, ...(retime && { retime }) };
}

/**
 * Plays a file made from a clip's source in place of it: an upscaled or reversed video, an upscaled picture, or a picture's 3D
 * model. A video clip plays the same range of the new file (which holds the clip's range with a little to
 * spare on each side), so its timing, speed, transform, keyframes, effects and masks stay as they were (a speed
 * ramp stays on the same pictures); an upscaled picture keeps its size on screen because the file keeps its
 * shape. A transition out of the clip goes on showing the new file, and the sound taken out of the clip plays from it too,
 * so it still belongs to the clip (not of a reversed one). Other clips of the old file keep it. One Undo step.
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
		// A crossfade or slide out of the clip shows its footage past the cut: it goes on from the new file
		// (followTransitionSources sets where).
		const continues = (part: TimelineElement) => part.transitionFrom === elementId && showsSameContent(part, element);
		const swap = <T extends { elements: TimelineElement[] }>(each: T): T => !each.elements.some(continues) ? each : { ...each, elements: each.elements.map((part) =>
			continues(part) ? { ...part, mediaId: source.mediaId, ...(source.duration !== undefined && { sourceDuration: source.duration }) } : part) };
		const heard = element.type === "video" && !source.reversed && isSourceAudioSeparated({ element })
			&& editor.media.getAssets().some(({ id, hasAudio }) => id === source.mediaId && hasAudio !== false);
		const audio = !heard ? before.audio : before.audio.map((each) => ({ ...each, elements: each.elements.map((piece) =>
			piece.type !== "audio" || piece.sourceType !== "upload" || isLockedElement(each, piece) || !isSeparatedAudioOf({ audio: piece, video: element }) ? piece : playedFrom(piece, source.mediaId, source.from!, source.duration!)) }));
		editor.timeline.updateTracks(updateElementInSceneTracks({
			tracks: { ...before, overlay: before.overlay.map(swap), main: swap(before.main), audio }, trackId, elementId,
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
				const retime = source.reversed ? reverseRetime(clip.retime, source.from! + duration) : shiftRetime(clip.retime, -source.from!);
				return { ...clip, mediaId: source.mediaId, trimStart: offset, trimEnd, sourceDuration: duration, ...(retime && { retime }) };
			},
		}));
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
