import { EditorCore } from "@/core";
import { Command, type CommandResult } from "@/commands/base-command";
import { getSourceSpanAtClipTime, shiftRetime } from "@/retime";
import { buildSeparatedAudioElement } from "@/timeline/audio-separation";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import { updateElementInSceneTracks } from "@/timeline/track-element-update";
import type { SceneTracks, TimelineElement, UploadAudioElement, VideoElement } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { maxMediaTime, type MediaTime, roundMediaTime, subMediaTime, ZERO_MEDIA_TIME } from "@/wasm";

/** A clip whose sound can be separated: an audio clip of a stored file, or a video clip with its own sound. */
export type SeparableClip = UploadAudioElement | VideoElement;

/** Where a clip's sound comes from in its file (source ticks): from `start`, `span` long. */
export function clipSourceRange(element: SeparableClip): { start: MediaTime; span: MediaTime } {
	const span = element.sourceDuration !== undefined
		? subMediaTime({ a: subMediaTime({ a: element.sourceDuration, b: element.trimEnd }), b: element.trimStart })
		: roundMediaTime({ time: getSourceSpanAtClipTime({ clipTime: element.duration, trimStart: element.trimStart, retime: element.retime }) });
	return { start: element.trimStart, span };
}

/** One part of the separated sound, in Media: its media id, its clip name and its length (ticks). */
export type SeparatedPart = { mediaId: string; name: string; duration: MediaTime };

/**
 * Lays sound made from a clip's range (its separated voice and background, or its denoised sound) on new
 * tracks right under the clip's, lined up with it (each part starts at the clip's source start, so it plays
 * from its own start with the clip's timing, speed, volume, fades and audio effects), and mutes the clip so
 * the sound does not play twice. One Undo step.
 */
export class SeparateVoiceCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly ids: string[];
	private readonly trackIds: string[];

	constructor(private readonly params: { trackId: string; elementId: string; parts: readonly SeparatedPart[] }) {
		super();
		this.ids = params.parts.map(() => generateUUID());
		this.trackIds = params.parts.map(() => generateUUID());
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const before = editor.scenes.getActiveScene().tracks;
		const track = [...before.overlay, before.main, ...before.audio].find((each) => each.id === this.params.trackId);
		const element = track?.elements.find((each) => each.id === this.params.elementId) as TimelineElement | undefined;
		if (!element || !(element.type === "video" || (element.type === "audio" && element.sourceType === "upload"))) return;
		const { span } = clipSourceRange(element);
		let tracks = before;
		let above = this.params.trackId;
		for (const [index, part] of this.params.parts.entries()) {
			const placed = {
				...buildSeparatedAudioElement({ sourceElement: element, keyframeIdPrefix: this.ids[index] }),
				id: this.ids[index], mediaId: part.mediaId, name: part.name,
				trimStart: ZERO_MEDIA_TIME, sourceDuration: part.duration, trimEnd: maxMediaTime({ a: ZERO_MEDIA_TIME, b: subMediaTime({ a: part.duration, b: span }) }),
				// The new file starts where the clip does: a speed ramp moves with it.
				retime: shiftRetime(element.retime, -element.trimStart),
			};
			placed.params = { ...placed.params, muted: false };
			const trackIndex = [...tracks.overlay, tracks.main, ...tracks.audio].findIndex((each) => each.id === above);
			const placement = resolveTrackPlacement({
				tracks, trackType: "audio", timeSpans: [{ startTime: placed.startTime, duration: placed.duration }],
				strategy: { type: "preferIndex", trackIndex, hoverDirection: "below", createNewTrackOnly: true },
			});
			const applied = placement && applyPlacement({ tracks, placementResult: placement, elements: [placed], newTrackId: this.trackIds[index] });
			if (!applied) return;
			tracks = applied.updatedTracks;
			above = applied.targetTrackId;
		}
		this.savedState = before;
		editor.timeline.updateTracks(updateElementInSceneTracks({
			tracks, trackId: this.params.trackId, elementId: this.params.elementId,
			update: (clip) => ({ ...clip, params: { ...clip.params, muted: true } }) as TimelineElement,
		}));
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
