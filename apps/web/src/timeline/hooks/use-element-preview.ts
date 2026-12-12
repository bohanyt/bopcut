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
 */
export function useElementPreview<T extends TimelineElement>({
	trackId,
	elementId,
	fallback,
}: {
	trackId: string;
	elementId: string;
	fallback: T;
}) {
	const editor = useEditor();
	const renderElement =
		useEditor((e) => {
			// The preview timeline, or the open scene's tracks when nothing is previewed.
			const tracks = e.timeline.getPreviewTracks();
			if (!tracks) return undefined;
			return findTrackInSceneTracks({ tracks, trackId })?.elements.find((element) => element.id === elementId) as T | undefined;
		}) ?? fallback;

	const previewUpdates = (updates: Partial<TimelineElement>) =>
		editor.timeline.previewElements({
			updates: [{ trackId, elementId, updates }],
		});

	const commit = () => editor.timeline.commitPreview();

	return { renderElement, previewUpdates, commit };
}
