import { useEditor } from "@/editor/use-editor";
import { findTrackInSceneTracks, type TimelineElement } from "@/timeline";

/**
 * Returns the live (preview-aware) version of an element alongside helpers for previewing and
 * committing updates. Re-renders only when that element changes: a preview of another clip (a canvas
 * drag, a slider of another panel) or an edit elsewhere on the timeline leaves it alone, since
 * previews and edits keep the objects of the clips they do not touch.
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
		useEditor(
			(e) =>
				findTrackInSceneTracks({
					tracks: e.timeline.getPreviewTracks() ?? e.scenes.getActiveScene().tracks,
					trackId,
				})?.elements.find((element) => element.id === elementId) as T | undefined,
		) ?? fallback;

	const previewUpdates = (updates: Partial<TimelineElement>) =>
		editor.timeline.previewElements({
			updates: [{ trackId, elementId, updates }],
		});

	const commit = () => editor.timeline.commitPreview();

	return { renderElement, previewUpdates, commit };
}
