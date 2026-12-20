import { atRest, resolveAnimationPathValueAtTime } from "@/animation";
import type { EditorCore } from "@/core";
import { readElementParamValue, type ElementParamDefinition } from "@/params/registry";
import { findTrackInSceneTracks, type TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

/**
 * The number of a setting in the edit in progress: the clip is being dragged, resized or turned in the
 * preview, or a keyframe in the graph. Null when the clip is as it is saved. Only to show: an edit made in
 * the field starts from the saved clip.
 */
export function liveParamValue({
	editor,
	element,
	trackId,
	param,
	localTime,
}: {
	editor: EditorCore;
	/** The clip as it is saved. */
	element: TimelineElement;
	trackId: string;
	param: ElementParamDefinition;
	localTime: MediaTime;
}): number | null {
	if (!editor.timeline.isPreviewActive()) return null;
	const tracks = editor.timeline.getPreviewTracks();
	const live = tracks && findTrackInSceneTracks({ tracks, trackId })?.elements.find(({ id }) => id === element.id);
	// A preview keeps the objects of the clips it does not touch.
	if (!live || live === element) return null;
	return Number(resolveAnimationPathValueAtTime({
		animations: atRest(live.animations),
		propertyPath: param.key,
		localTime,
		fallbackValue: readElementParamValue({ element: live, param }) ?? param.default,
	}));
}
