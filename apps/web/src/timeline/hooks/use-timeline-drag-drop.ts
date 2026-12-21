import { useEffect, useReducer, useState, type RefObject } from "react";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { addEffectFromEditor } from "@/effects/add-to-clips";
import { useI18n } from "@/i18n/provider";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { cutAt } from "@/timeline/components/transition-picker";
import { dropTransition } from "@/timeline/components/transition-menu";
import { TICKS_PER_SECOND } from "@/wasm";
import { processMediaFile } from "@/media/processing";
import {
	DragDropController,
	type DragDropConfig,
} from "@/timeline/controllers/drag-drop-controller";

interface UseTimelineDragDropProps {
	containerRef: RefObject<HTMLDivElement | null>;
	headerRef?: RefObject<HTMLElement | null>;
	tracksScrollRef?: RefObject<HTMLDivElement | null>;
	zoomLevel: number;
	getTrackExpansionHeight?: (trackIndex: number) => number;
}

export function useTimelineDragDrop({
	containerRef,
	headerRef,
	tracksScrollRef,
	zoomLevel,
	getTrackExpansionHeight,
}: UseTimelineDragDropProps) {
	const editor = useEditor();
	const { locale, t, style } = useI18n();

	const config: DragDropConfig = {
		zoomLevel,
		getTrackExtraHeight: getTrackExpansionHeight,
		getContainerEl: () => containerRef.current,
		getHeaderEl: () => headerRef?.current ?? null,
		getTracksScrollEl: () => tracksScrollRef?.current ?? null,
		getActiveProjectFps: () => editor.project.getActiveOrNull()?.settings.fps ?? null,
		getCanvasSize: () => editor.project.getCanvasSizeOrNull() ?? null,
		startMediaImport: () => editor.media.startImport(),
		getSceneId: () => editor.scenes.getActiveSceneOrNull()?.id ?? null,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(),
		getMediaAssets: () => editor.media.getAssets(),
		dragSource: editor.timeline.dragSource,
		joinSplitFiles: (args) => editor.media.joinSplitFiles(args),
		importMediaFile: (args) => editor.media.importFile(args),
		readMediaFile: (args) => processMediaFile(args),
		findImportedMedia: (file, session) => editor.media.reuseImportedFile({ session, file }),
		isImportedMedia: (file) => editor.media.findImportedFile(file) !== undefined,
		executeCommand: (command) => editor.command.execute({ command }),
		insertElement: (args) => editor.timeline.insertElement(args),
		addTemplate: (args) => void import("@/templates/place").then(({ placeTemplate }) => placeTemplate({ editor, locale, ...args }))
			.catch((error) => {
				console.error("Failed to place the template:", error);
				toast.error(t("template.loadFailed"));
			}),
		cutAt: ({ track, time }) => {
			const fps = editor.project.getActiveOrNull()?.settings.fps;
			return cutAt({ track, time, frameTicks: fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : TICKS_PER_SECOND / 30 });
		},
		addTransition: (args) => void dropTransition({ editor, t, style, ...args }),
		addClipEffect: ({ trackId, elementId, effectType }) => void addEffectFromEditor({ editor, elements: [{ trackId, elementId }], effectType }),
	};
	const configRef = useCommittedRef(config);
	const [controller] = useState(() => new DragDropController({ configRef }));

	const [, rerender] = useReducer((n: number) => n + 1, 0);
	useEffect(() => controller.subscribe(rerender), [controller]);
	useEffect(() => () => controller.destroy(), [controller]);

	return {
		isDragOver: controller.isDragOver,
		isDropping: controller.isDropping,
		dropTarget: controller.dropTarget,
		dragElementType: controller.dragElementType,
		dragProps: {
			onDragEnter: controller.onDragEnter,
			onDragOver: controller.onDragOver,
			onDragLeave: controller.onDragLeave,
			onDrop: controller.onDrop,
		},
	};
}
