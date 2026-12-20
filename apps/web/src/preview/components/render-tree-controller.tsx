"use client";

import { useMemo } from "react";
import useDeepCompareEffect from "use-deep-compare-effect";
import { withClips } from "@/attach/links";
import { usePointPick } from "@/attach/point-pick";
import { previewCanvasSize } from "@/canvas/sizes";
import { useEditor } from "@/editor/use-editor";
import { useFreeView } from "@/preview/free-view-store";
import { buildScene } from "@/services/renderer/scene-builder";
import type { TimelineElement } from "@/timeline";

/** The size the preview renders at: the open Mix's canvas size, limited for the preview. */
export function usePreviewSize() {
	const canvasSize = useEditor(
		(e) => e.project.getCanvasSize(),
	);

	return previewCanvasSize(canvasSize);
}

/**
 * Builds the preview's render tree again whenever what it shows changes: the open scene's tracks, any
 * scene (a compound's contents included), media, the background or the preview size.
 */
export function RenderTreeController() {
	const editor = useEditor();
	const shown = useEditor(
		(e) => e.timeline.getPreviewTracks() ?? e.scenes.getActiveScene().tracks,
	);
	// A clip whose point is being picked is outlined only: it may be in front of the point.
	const outlined = usePointPick((state) => state.waiting?.clip.elementId);
	const tracks = useMemo(() => (outlined ? withClips(shown, (element) => (element.id === outlined ? ({ ...element, hidden: true } as TimelineElement) : element)) : shown), [shown, outlined]);
	const { id: sceneId, space } = useEditor((e) => e.scenes.getActiveScene());
	const view = useFreeView((state) => (space === "3d" && state.view?.sceneId === sceneId ? state.view.camera : undefined));
	const mediaAssets = useEditor((e) => e.media.getAssets());
	const scenes = useEditor((e) => e.timeline.getPreviewScenes());
	const activeProject = useEditor((e) => e.project.getActive());

	const { width, height } = usePreviewSize();

	useDeepCompareEffect(() => {
		if (!activeProject) return;

		const duration = editor.timeline.getTotalDuration();
		const renderTree = buildScene({
			tracks,
			mediaAssets,
			duration,
			canvasSize: { width, height },
			background: activeProject.settings.background,
			shutterAngle: activeProject.settings.shutterAngle,
			isPreview: true,
			scenes,
			space,
			view,
		});

		editor.renderer.setRenderTree({ renderTree });
	}, [tracks, space, view, mediaAssets, scenes, activeProject?.settings.background, activeProject?.settings.shutterAngle, width, height]);

	return null;
}
