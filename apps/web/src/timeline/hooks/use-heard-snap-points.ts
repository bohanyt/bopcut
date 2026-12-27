import { useCallback } from "react";
import { useEditor } from "@/editor/use-editor";
import { getBeatSnapPoints } from "@/timeline/clip-beats";
import type { SnapPoint } from "@/timeline/snapping";
import { useTimelineStore } from "@/timeline/timeline-store";
import { getWordSnapPoints } from "@/timeline/word-snap-points";

/**
 * What is heard on the open timeline now, for a gesture to snap to: the beats that are shown and the words of
 * captions, but not those of the clips it moves.
 */
export function useHeardSnapPoints(): (excludeElementIds?: ReadonlySet<string>) => SnapPoint[] {
	const editor = useEditor();
	return useCallback((excludeElementIds) => {
		const scene = editor.scenes.getActiveSceneOrNull(), fps = editor.project.getActiveOrNull()?.settings.fps;
		if (!scene || !fps) return [];
		const { tracks } = scene;
		const beats = getBeatSnapPoints({ tracks, media: editor.media.getAssets(), fps, excludeElementIds });
		return useTimelineStore.getState().wordSnappingEnabled ? [...beats, ...getWordSnapPoints({ tracks, fps, excludeElementIds })] : beats;
	}, [editor]);
}
