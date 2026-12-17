import { useI18n } from "@/i18n/provider";
import { useEffect, useState } from "react";
import { usePreviewCaptureTarget, usePreviewViewport } from "@/preview/components/preview-viewport";
import { usePreviewInteraction } from "@/preview/hooks/use-preview-interaction";
import type { SnapLine } from "@/preview/preview-snap";
import { TransformHandles } from "./transform-handles";
import { MaskHandles } from "./mask-handles";
import { SnapGuides } from "./snap-guides";
import { ControllerMarks, PointedClip } from "./controller-marks";
import { Scene3dLayer } from "./scene3d-layer";
import { endFreeViewElsewhere } from "@/preview/free-view-actions";
import { TextEditOverlay, type TextPlace } from "./text-edit-overlay";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { useEditor } from "@/editor/use-editor";
import { useBookmarkArea } from "@/timeline/bookmarks/area-state";

export function PreviewInteractionOverlay() {
	const { t } = useI18n();
	const [snapLines, setSnapLines] = useState<SnapLine[]>([]);
	const editor = useEditor();
	const areaEditing = useBookmarkArea((state) => state.editing !== null);
	const viewport = usePreviewViewport();
	const captureTarget = usePreviewCaptureTarget();
	const selectedElements = useEditor((e) => e.selection.getSelectedElements());
	const activeTabPerType = usePropertiesStore((s) => s.activeTabPerType);

	const selectedRef =
		selectedElements.length === 1 ? selectedElements[0] : null;
	// The selected clip's kind, when it has a mask to work on: one without keeps its own handles, also with
	// its Masks chosen.
	const maskedType = useEditor((e) => {
		const element = selectedRef && e.timeline.getTrackById({ trackId: selectedRef.trackId })?.elements.find(({ id }) => id === selectedRef.elementId);
		return element && "masks" in element && element.masks?.length ? element.type : null;
	});
	// In a 3D scene a clip is not where its flat frame has it: no mask handles there.
	const inSpace = useEditor((e) => e.scenes.getActiveScene().space === "3d");
	const openSceneId = useEditor((e) => e.scenes.getActiveScene().id);
	useEffect(() => endFreeViewElsewhere(editor), [editor, openSceneId, inSpace]);
	const isMaskMode = maskedType !== null && !inSpace && activeTabPerType[maskedType] === "masks";

	const {
		onPointerDown,
		onPointerMove,
		onPointerUp,
		onDoubleClick,
		editText,
		editingText,
		commitTextEdit,
		cancelTextEdit,
		previewTextEdit,
	} = usePreviewInteraction({
		onSnapLinesChange: setSnapLines,
		isMaskMode,
	});

	const handlePointerDown = (event: React.PointerEvent) => {
		if (viewport.handlePanPointerDown({ event })) {
			return;
		}

		onPointerDown(event);
	};

	const textEditor = editingText
		? (place?: TextPlace | null) => (
			<TextEditOverlay
				element={editingText.element}
				inside={editingText.field?.inside}
				place={place}
				onPreview={previewTextEdit}
				onCommit={commitTextEdit}
				onCancel={cancelTextEdit}
			/>
		)
		: null;

	if (inSpace) {
		return (
			<div className={areaEditing ? "invisible absolute inset-0" : "absolute inset-0"}>
				<Scene3dLayer key={openSceneId} editText={editText} textEditor={textEditor} />
			</div>
		);
	}

	return (
		<div className={areaEditing ? "invisible absolute inset-0" : "absolute inset-0"}>
			<div
				ref={captureTarget}
				className="absolute inset-0 touch-none pointer-events-auto"
				role="application"
				aria-label={t("preview.canvasLabel")}
				style={{
					cursor: viewport.isPanning
						? "grabbing"
						: viewport.canPan
							? "default"
							: undefined,
				}}
				onPointerDown={handlePointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerUp}
				onLostPointerCapture={onPointerUp}
				onDoubleClick={onDoubleClick}
				onDragStart={(e) => e.preventDefault()}
			/>
			{textEditor ? (
				textEditor()
			) : isMaskMode ? (
				<MaskHandles onSnapLinesChange={setSnapLines} />
			) : (
				<>
					<ControllerMarks />
					<TransformHandles onSnapLinesChange={setSnapLines} />
					<PointedClip />
				</>
			)}
			<SnapGuides lines={snapLines} />
		</div>
	);
}
