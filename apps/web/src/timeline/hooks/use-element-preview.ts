import { useRef } from "react";
import { useEditor } from "@/editor/use-editor";
import { findTrackInSceneTracks, type TimelineElement } from "@/timeline";

/**
 * Returns the live (preview-aware) version of an element alongside helpers for previewing and
 * committing updates. The hook itself re-renders only when that element's object changes, so a
 * preview of another clip (a canvas drag, a slider of another panel) leaves it alone: previews keep
 * the objects of the clips they do not touch. A parent that re-renders on every committed edit (the
 * properties panel does) still renders it then; and while this element has a preview overlay of its
 * own, any preview rebuilds that overlay and renders it again.
 *
 * Use this wherever property fields need to reflect in-progress preview state
 * (e.g. a slider being dragged) rather than the last committed value.
 *
 * `shows`: what the caller shows of the element. A preview that changes nothing of it (the clip dragged on
 * the canvas, while only its length is shown) keeps the element as it was; a committed edit never does.
 */
export function useElementPreview<T extends TimelineElement>({
	trackId,
	elementId,
	fallback,
	shows,
}: {
	trackId: string;
	elementId: string;
	fallback: T;
	shows?: (element: T) => readonly unknown[];
}) {
	const editor = useEditor();
	const shown = useRef<{ element: T; values: readonly unknown[] } | null>(null);
	const renderElement =
		useEditor((e) => {
			// The preview timeline, or the open scene's tracks when nothing is previewed.
			const tracks = e.timeline.getPreviewTracks();
			if (!tracks) return undefined;
			const found = findTrackInSceneTracks({ tracks, trackId })?.elements.find((element) => element.id === elementId) as T | undefined;
			if (!found || !shows) return found;
			const values = shows(found), last = shown.current;
			if (last && last.element.id === elementId && e.timeline.isPreviewActive() &&
				values.length === last.values.length && values.every((value, index) => Object.is(value, last.values[index]))) return last.element;
			shown.current = { element: found, values };
			return found;
		}) ?? fallback;

	const previewUpdates = (updates: Partial<TimelineElement>) =>
		editor.timeline.previewElements({
			updates: [{ trackId, elementId, updates }],
		});

	const commit = () => editor.timeline.commitPreview();

	return { renderElement, previewUpdates, commit };
}
