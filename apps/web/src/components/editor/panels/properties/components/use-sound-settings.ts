import { useCallback } from "react";
import { useEditor } from "@/editor/use-editor";
import { trackAudioFx, trackSoundId } from "@/media/track-sound";
import type { ParamValue } from "@/params";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";

/** Whose sound effects are shown: a clip's, or those a whole track has for all its clips. */
export type SoundOwner = { element: TimelineElement; trackId: string; track?: undefined } | { track: TimelineTrack; element?: undefined; trackId?: undefined };

const NONE: Record<string, ParamValue> = {};

function liveSettings(tracks: SceneTracks | null, { element, track }: SoundOwner): Record<string, ParamValue> {
	const all: TimelineTrack[] = tracks ? [...tracks.overlay, tracks.main, ...tracks.audio] : [];
	if (track) return trackAudioFx(all.find(({ id }) => id === track.id) ?? track);
	const live = all.flatMap(({ elements }): TimelineElement[] => elements).find(({ id }) => id === element.id) ?? element;
	return "params" in live ? live.params : NONE;
}

/**
 * The sound settings of a clip or a track as preview shows them, so a drag in progress moves what shows them too,
 * and how to change them: `preview` is heard at once while it plays, `commit` saves it as one Undo step. `id` is
 * what plays and is measured (AudioManager).
 */
export function useSoundSettings(owner: SoundOwner) {
	const editor = useEditor();
	const { element, trackId, track } = owner;
	const params = useEditor(useCallback((e) => liveSettings(e.timeline.getPreviewTracks(), { element, trackId, track } as SoundOwner), [element, trackId, track]));
	const clipId = element?.id, ownTrackId = track?.id;
	const preview = useCallback((patch: Record<string, ParamValue>) => {
		if (ownTrackId !== undefined) editor.timeline.previewTrackAudio({ trackId: ownTrackId, params: patch });
		else if (clipId !== undefined && trackId !== undefined) editor.timeline.previewElements({ updates: [{ trackId, elementId: clipId, updates: { params: patch } as Partial<TimelineElement> }] });
	}, [editor, trackId, clipId, ownTrackId]);
	const commit = useCallback(() => editor.timeline.commitPreview(), [editor]);
	return { id: track ? trackSoundId(track.id) : element.id, params, preview, commit };
}
