import { EditorCore } from "@/core";
import { cloneAnimations } from "@/animation";
import { Command, type CommandResult } from "@/commands/base-command";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import type { ImageElement, SceneTracks, VideoElement } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { maxMediaTime, type MediaTime, subMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { shiftRetime } from "@/retime";
import { clipSourceRange } from "./separate-voice";

/** The cut-out subject of a clip, in Media: its media id, its clip name and its length (ticks; a picture's is not read). */
export type CutoutPart = { mediaId: string; name: string; duration: MediaTime };

/**
 * Lays the cut-out subject of a video clip or a picture (a video or a picture with a transparent background)
 * on a new track right above the clip, as a copy of it: the same timing, speed, transform, keyframes, effects
 * and mask, playing a video's cutout from its start, which is the clip's source start. Text and graphics on tracks between the
 * two then show behind the subject. The clip itself stays as it is. One Undo step.
 */
export class CutOutSubjectCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly id = generateUUID();
	private readonly trackId = generateUUID();

	constructor(private readonly params: { trackId: string; elementId: string; cutout: CutoutPart }) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const before = editor.scenes.getActiveScene().tracks;
		const ordered = [...before.overlay, before.main, ...before.audio];
		const trackIndex = ordered.findIndex((each) => each.id === this.params.trackId);
		const element = ordered[trackIndex]?.elements.find((each) => each.id === this.params.elementId);
		if (!element || (element.type !== "video" && element.type !== "image")) return;
		const { cutout } = this.params;
		const { agentId: _agentId, humanFields: _humanFields, transitionOf: _transitionOf, transitionFrom: _transitionFrom, locked: _locked, ...view } = element;
		const own = {
			id: this.id, mediaId: cutout.mediaId, name: cutout.name,
			animations: cloneAnimations({ animations: element.animations, shouldRegenerateKeyframeIds: true, keyframeIdPrefix: this.id }),
		};
		const placed: VideoElement | ImageElement = view.type === "image" ? { ...view, ...own } : {
			...view, ...own, isSourceAudioEnabled: false,
			// The cutout starts where the clip does: a speed ramp moves with it.
			retime: shiftRetime(view.retime, -view.trimStart),
			trimStart: ZERO_MEDIA_TIME, sourceDuration: cutout.duration, trimEnd: maxMediaTime({ a: ZERO_MEDIA_TIME, b: subMediaTime({ a: cutout.duration, b: clipSourceRange(view).span }) }),
		};
		const placement = resolveTrackPlacement({
			tracks: before, trackType: "video", timeSpans: [{ startTime: placed.startTime, duration: placed.duration }],
			strategy: { type: "preferIndex", trackIndex, hoverDirection: "above", createNewTrackOnly: true },
		});
		const applied = placement && applyPlacement({ tracks: before, placementResult: placement, elements: [placed], newTrackId: this.trackId });
		if (!applied) return;
		this.savedState = before;
		editor.timeline.updateTracks(applied.updatedTracks);
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
