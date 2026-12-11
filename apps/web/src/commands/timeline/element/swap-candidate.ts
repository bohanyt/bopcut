import { EditorCore } from "@/core";
import { Command, type CommandResult, createElementSelectionResult } from "@/commands/base-command";
import type { CreateAudioElement, CreateImageElement, CreateVideoElement, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline/types";
import { addMediaTime, maxMediaTime, type MediaTime, minMediaTime, subMediaTime, ZERO_MEDIA_TIME } from "@/wasm";

export type CandidateClip = CreateVideoElement | CreateImageElement | CreateAudioElement;

/** Element fields that belong to the file and its range: everything else is how the person made the clip look. */
const FILE_FIELDS = new Set(["id", "agentId", "humanFields", "name", "mediaId", "sourceType", "sourceUrl", "buffer", "startTime", "duration", "trimStart", "trimEnd", "sourceDuration", "retime"]);

/**
 * Puts another candidate in the place of a goal's picked clip: the same clip id, track and start, the new
 * file and range. Of the same kind (a video for a video), the clip keeps its look: transform, opacity,
 * keyframes, effects, masks, muted source sound. It plays no further than the next clip on its track,
 * cutting the rest off its end. One Undo step.
 */
export class SwapCandidateCommand extends Command {
	private savedState: SceneTracks | null = null;

	constructor(private readonly params: { trackId: string; elementId: string; element: CandidateClip }) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const before = editor.scenes.getActiveScene().tracks;
		const { trackId, elementId, element: next } = this.params;
		const track = [...before.overlay, before.main, ...before.audio].find((each) => each.id === trackId);
		const slot = track?.elements.find((each) => each.id === elementId);
		if (!track || !slot || track.locked || slot.locked || !["video", "image", "audio"].includes(slot.type) || (slot.type === "audio") !== (next.type === "audio")) return;
		const room = track.elements.filter((each) => each.id !== slot.id && each.startTime >= slot.startTime)
			.reduce<MediaTime | null>((nearest, each) => nearest === null ? each.startTime : minMediaTime({ a: nearest, b: each.startTime }), null);
		const fits = room === null ? next.duration : minMediaTime({ a: next.duration, b: subMediaTime({ a: room, b: slot.startTime }) });
		const cut = subMediaTime({ a: next.duration, b: fits });
		const look = slot.type !== next.type ? {} : Object.fromEntries(Object.entries(slot).filter(([key]) => !FILE_FIELDS.has(key)));
		const placed = {
			...next, ...look, id: slot.id, ...(slot.agentId !== undefined && { agentId: slot.agentId }), startTime: slot.startTime, duration: fits,
			trimEnd: next.type === "image" ? ZERO_MEDIA_TIME : maxMediaTime({ a: ZERO_MEDIA_TIME, b: addMediaTime({ a: next.trimEnd, b: cut }) }),
		} as TimelineElement;
		const swap = <T extends TimelineTrack>(each: T): T => each.id !== trackId ? each
			: { ...each, elements: each.elements.map((element) => element.id === slot.id ? placed : element) };
		this.savedState = before;
		editor.timeline.updateTracks({ ...before, overlay: before.overlay.map(swap), main: swap(before.main), audio: before.audio.map(swap) });
		return createElementSelectionResult([{ trackId, elementId: slot.id }]);
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
