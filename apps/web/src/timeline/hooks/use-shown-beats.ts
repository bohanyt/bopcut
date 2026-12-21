import { useCallback } from "react";
import { useEditor } from "@/editor/use-editor";
import { getBeatSnapPoints } from "@/timeline/clip-beats";
import type { SnapPoint } from "@/timeline/snapping";

/** The beats shown on the open timeline now, for a gesture to snap to, but those of the clips it moves. */
export function useBeatSnapPoints(): (excludeElementIds?: ReadonlySet<string>) => SnapPoint[] {
	const editor = useEditor();
	return useCallback((excludeElementIds) => {
		const scene = editor.scenes.getActiveSceneOrNull(), fps = editor.project.getActiveOrNull()?.settings.fps;
		return scene && fps ? getBeatSnapPoints({ tracks: scene.tracks, media: editor.media.getAssets(), fps, excludeElementIds }) : [];
	}, [editor]);
}
