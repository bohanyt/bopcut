import { atRest, resolveAnimationPathValueAtTime } from "@/animation";
import { useEditor } from "@/editor/use-editor";
import type { ParamValue } from "@/params";
import { readElementParamValue, type ElementParamDefinition } from "@/params/registry";
import { findTrackInSceneTracks, type TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

/**
 * The number a field shows: the one of the edit in progress (the clip is being dragged, resized or turned
 * in the preview, or a keyframe in the graph), and otherwise the saved one. Only to show: an edit made in
 * the field starts from the saved clip. The field renders again only when its own number changes.
 */
export function useShownParamValue<T extends ParamValue>({
	element,
	trackId,
	param,
	localTime,
	saved,
}: {
	/** The clip as it is saved. */
	element: TimelineElement;
	trackId: string;
	param: ElementParamDefinition;
	localTime: MediaTime;
	saved: T;
}): T | number {
	return useEditor((editor) => {
		if (param.type !== "number" || !editor.timeline.isPreviewActive()) return saved;
		const tracks = editor.timeline.getPreviewTracks();
		const live = tracks && findTrackInSceneTracks({ tracks, trackId })?.elements.find(({ id }) => id === element.id);
		// A preview keeps the objects of the clips it does not touch.
		if (!live || live === element) return saved;
		return Number(resolveAnimationPathValueAtTime({
			animations: atRest(live.animations),
			propertyPath: param.key,
			localTime,
			fallbackValue: readElementParamValue({ element: live, param }) ?? param.default,
		}));
	});
}
