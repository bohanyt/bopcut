"use client";

import useDeepCompareEffect from "use-deep-compare-effect";
import { previewCanvasSize } from "@/canvas/sizes";
import { useEditor } from "@/editor/use-editor";
import { buildScene } from "@/services/renderer/scene-builder";

/** The size the preview renders at: the project's canvas size, limited for the preview. */
export function usePreviewSize() {
	const canvasSize = useEditor(
		(e) => e.project.getActive()?.settings.canvasSize,
	);

	return previewCanvasSize(canvasSize);
}

/**
 * Builds the preview's render tree again whenever what it shows changes: the open scene's tracks, any
 * scene (a compound's contents included), media, the background or the preview size.
 */
export function RenderTreeController() {
	const editor = useEditor();
	const tracks = useEditor(
		(e) => e.timeline.getPreviewTracks() ?? e.scenes.getActiveScene().tracks,
	);
	const mediaAssets = useEditor((e) => e.media.getAssets());
	const scenes = useEditor((e) => e.scenes.getScenes());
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
			isPreview: true,
			scenes,
		});

		editor.renderer.setRenderTree({ renderTree });
	}, [tracks, mediaAssets, scenes, activeProject?.settings.background, width, height]);

	return null;
}
