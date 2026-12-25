import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import { finishFocusedField } from "@/utils/browser";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { useEditor } from "@/editor/use-editor";
import { useShiftKey } from "@/hooks/use-shift-key";
import { getMaskDefinition } from "@/masks";
import { getElementLocalTime } from "@/animation";
import { activeMaskOf } from "@/masks/active-mask";
import { maskAt, maskPatch } from "@/masks/at-time";
import { appendPointToFreeformPathMask } from "@/masks/freeform/definition";
import { isCanvasLocked, maskInElementSpace, paramsLockedToCanvas } from "@/masks/canvas-lock";
import { canvasToFrame, elementFrame, handleToCanvas, overlayToCanvas, snapLinesToCanvas, uprightBounds } from "@/masks/element-frame";
import { drawnMasks } from "@/masks/modes";
import type { RectangleMaskParams } from "@/masks/types";
import {
	getVisibleElementsWithBounds,
	type ElementBounds,
} from "@/preview/element-bounds";
import {
	SNAP_THRESHOLD_SCREEN_PIXELS,
	type SnapLine,
} from "@/preview/preview-snap";
import type { SelectedMaskPointSelection } from "@/selection/editor-selection";
import type { Mask, MaskHandleId, MaskInteractionResult, MaskOverlay } from "@/masks/types";
import type { ElementRef, MaskableElement, SceneTracks } from "@/timeline";
import { isMaskableElement } from "@/timeline/element-utils";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { mediaTime, type MediaTime } from "@/wasm";

interface DragState {
	trackId: string;
	elementId: string;
	handleId: MaskHandleId;
	startClientX: number;
	startClientY: number;
	startCanvasX: number;
	startCanvasY: number;
	startParams: Mask["params"];
}

interface PendingSegmentInsertState {
	trackId: string;
	elementId: string;
	maskId: string;
	segmentIndex: number;
	startClientX: number;
	startClientY: number;
	startCanvasX: number;
	startCanvasY: number;
	startParams: Mask["params"];
	canvasPoint: { x: number; y: number };
	bounds: ElementBounds;
}

/** A press that moves less than this is a click. */
const CLICK_DRAG_THRESHOLD_PX = 4;

function isMaskSelectionForElement({
	trackId,
	elementId,
	maskId,
	selection,
}: {
	trackId: string;
	elementId: string;
	maskId: string;
	selection: SelectedMaskPointSelection | null;
}): boolean {
	if (!selection) {
		return false;
	}
	return (
		selection.trackId === trackId &&
		selection.elementId === elementId &&
		selection.maskId === maskId
	);
}

/** A mask's shape alone, without what only serves its handles: a dashed box around it, a path's segments. */
const shapeOnly = (overlays: readonly MaskOverlay[]): MaskOverlay[] =>
	overlays.filter((overlay) => overlay.handleId?.kind !== "segment" && !(overlay.type === "rect" && overlay.dashed));

/** The mask, other than the active one, whose shape in the preview lies under the pointer. */
function otherMaskUnder(event: React.PointerEvent): string | null {
	for (const element of event.currentTarget.ownerDocument.elementsFromPoint(event.clientX, event.clientY)) {
		const id = element.closest("[data-other-mask]")?.getAttribute("data-other-mask");
		if (id) return id;
	}
	return null;
}

/** The clip's update when its mask, shown as `storedMask` at `localTime`, gets these settings there. */
function patchOf(
	{ element, storedMask, localTime, handleBounds }: { element: MaskableElement; storedMask: Mask; localTime: MediaTime; handleBounds: ElementBounds },
	params: object,
): Partial<MaskableElement> {
	return maskPatch({ masks: element.masks ?? [], animations: element.animations, maskId: storedMask.id, from: storedMask.params, to: params, localTime, bounds: handleBounds });
}

/** A locked clip keeps its masks: its handles say so instead of editing. */
function refuseLocked(editor: { scenes: { getActiveSceneOrNull(): { tracks: SceneTracks } | null } }, ref: ElementRef): boolean {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	const locked = !!tracks && lockedRefs(tracks, [{ trackId: ref.trackId, elementId: ref.elementId }]).length > 0;
	if (locked) toastLockedClips(1);
	return locked;
}

/** Whether the one selected clip has masks: only then do its handles follow the playhead. */
export function selectedClipHasMasks(tracks: SceneTracks, selected: ElementRef | null): boolean {
	if (!selected) return false;
	const element = [tracks.main, ...tracks.overlay, ...tracks.audio]
		.find((track) => track.id === selected.trackId)
		?.elements.find((candidate) => candidate.id === selected.elementId);
	return !!element && isMaskableElement(element) && (element.masks?.length ?? 0) > 0;
}

export function useMaskHandles({
	onSnapLinesChange,
}: {
	onSnapLinesChange?: (lines: SnapLine[]) => void;
}) {
	const editor = useEditor();
	const isShiftHeldRef = useShiftKey();
	const viewport = usePreviewViewport();
	const { pointerCapture } = viewport;
	const [activeHandleId, setActiveHandleId] = useState<MaskHandleId | null>(null);
	const dragStateRef = useRef<DragState | null>(null);
	const gestureOwner = useRef<PreviewGesture | null>(null);
	const pendingSegmentInsertRef = useRef<PendingSegmentInsertState | null>(
		null,
	);
	const captureRef = useRef<{ release: () => void; pointerId: number } | null>(
		null,
	);

	const tracks = useEditor(
		(e) => e.timeline.getPreviewTracks() ?? e.scenes.getActiveScene().tracks,
	);
	const mediaAssets = useEditor((e) => e.media.getAssets());
	const canvasSize = useEditor(
		(e) => e.project.getCanvasSize(),
	);
	const selectedElements = useEditor((e) => e.selection.getSelectedElements());
	const selected = selectedElements.length === 1 ? selectedElements[0] : null;
	// The playhead only matters for a selected clip with masks: other clips would render on every playback frame.
	const selectedHasMasks = selectedClipHasMasks(tracks, selected);
	const currentTime = useEditor((e) => selectedHasMasks ? e.playback.getCurrentTime() : null);
	const selectedMaskPointSelection = useEditor((e) =>
		e.selection.getSelectedMaskPointSelection(),
	);
	const recentMasks = useEditor((e) => e.selection.getRecentMasks());

	const selectedWithMask =
		selected && currentTime !== null
			? (() => {
					const [entry] = getVisibleElementsWithBounds({
						tracks,
						currentTime,
						canvasSize,
						mediaAssets,
						onlyElements: [selected],
						includeCompound: true,
					});
					if (!entry) return null;
					if (!isMaskableElement(entry.element)) return null;
					const element = entry.element;
					const masks = element.masks ?? [];
					const active = activeMaskOf({ elementId: element.id, masks, recent: recentMasks });
					if (!active) return null;
					const localTime = mediaTime({ ticks: getElementLocalTime({ timelineTime: currentTime, elementStartTime: element.startTime, elementDuration: element.duration }) });
					const frame = elementFrame(entry.bounds);
					const shown = (candidate: Mask) => {
						// As its keyframes make it at the playhead.
						const storedMask = maskAt(candidate, element.animations, localTime);
						// Handles work in the element's space: a canvas-locked box is shown there and stored back in canvas fractions.
						const mask = maskInElementSpace({ mask: storedMask, frame: entry.bounds, canvas: canvasSize });
						// A mask turns and flips with its clip: its handles are worked out upright, then mapped like the render.
						return { mask, storedMask, frame: frame.upright ? null : frame, handleBounds: uprightBounds(entry.bounds) };
					};
					// One that is Off or has no shape yet leaves no trace in the picture, so it shows only while it is worked on.
					const others = drawnMasks(masks).filter(({ mask }) => mask !== active).map(({ mask }) => shown(mask));
					return { ...entry, element, localTime, ...shown(active), others };
				})()
			: null;

	const interactionOf = ({ mask, frame, handleBounds }: Pick<NonNullable<typeof selectedWithMask>, "mask" | "frame" | "handleBounds">): MaskInteractionResult => {
		const { x: scaleX, y: scaleY } = viewport.getDisplayScale();
		const result = getMaskDefinition(mask.type).interaction.getInteraction({
			params: mask.params,
			bounds: handleBounds,
			displayScale: (scaleX + scaleY) / 2,
			scaleX,
			scaleY,
		});
		return frame
			? { handles: result.handles.map((handle) => handleToCanvas(frame, handle)), overlays: result.overlays.map((overlay) => overlayToCanvas(frame, overlay)) }
			: result;
	};
	const { handles: baseHandlePositions, overlays }: MaskInteractionResult = selectedWithMask ? interactionOf(selectedWithMask) : { handles: [], overlays: [] };
	const otherMasks = (selectedWithMask?.others ?? []).map((other) => ({ id: other.mask.id, overlays: shapeOnly(interactionOf(other).overlays) }));

	const selectedPointIds = new Set(
		selectedWithMask &&
			isMaskSelectionForElement({
				trackId: selectedWithMask.trackId,
				elementId: selectedWithMask.elementId,
				maskId: selectedWithMask.mask.id,
				selection: selectedMaskPointSelection,
			})
			? (selectedMaskPointSelection?.pointIds ?? [])
			: [],
	);

	const handlePositions = baseHandlePositions.map((handle) => {
		if (handle.id.kind !== "anchor") {
			return handle;
		}
		return {
			...handle,
			isSelected: selectedPointIds.has(handle.id.pointId),
		};
	});

	const customMaskPointIds = useMemo(
		() =>
			selectedWithMask?.mask.type === "freeform"
				? handlePositions
						.filter((h) => h.kind === "point")
						.map((h) => {
							return h.id.kind === "anchor" ? h.id.pointId : null;
						})
						.filter((id): id is string => id !== null)
				: [],
		[handlePositions, selectedWithMask?.mask.type],
	);
	const isCreatingFreeformPathMask =
		selectedWithMask?.mask.type === "freeform" &&
		(!selectedWithMask.mask.params.closed || customMaskPointIds.length === 0);

	useEffect(() => {
		if (!selectedMaskPointSelection) {
			return;
		}
		if (
			!selectedWithMask ||
			selectedWithMask.mask.type !== "freeform" ||
			!isMaskSelectionForElement({
				trackId: selectedWithMask.trackId,
				elementId: selectedWithMask.elementId,
				maskId: selectedWithMask.mask.id,
				selection: selectedMaskPointSelection,
			})
		) {
			editor.selection.clearMaskPointSelection();
			return;
		}

		const availablePointIds = new Set(customMaskPointIds);
		const nextSelectedPointIds = selectedMaskPointSelection.pointIds.filter(
			(pointId) => availablePointIds.has(pointId),
		);
		if (
			nextSelectedPointIds.length === selectedMaskPointSelection.pointIds.length
		) {
			return;
		}
		if (nextSelectedPointIds.length === 0) {
			editor.selection.clearMaskPointSelection();
			return;
		}

		editor.selection.setSelectedMaskPoints({
			selection: {
				...selectedMaskPointSelection,
				pointIds: nextSelectedPointIds,
			},
		});
	}, [
		customMaskPointIds,
		editor.selection,
		selectedMaskPointSelection,
		selectedWithMask,
	]);

	const updateFreeformPathMaskPointSelection = useCallback(
		({
			pointId,
			toggleSelection,
		}: {
			pointId: string;
			toggleSelection: boolean;
		}) => {
			if (!selectedWithMask || selectedWithMask.mask.type !== "freeform") {
				return;
			}

			const isSelectionForCurrentMask = isMaskSelectionForElement({
				trackId: selectedWithMask.trackId,
				elementId: selectedWithMask.elementId,
				maskId: selectedWithMask.mask.id,
				selection: selectedMaskPointSelection,
			});
			const currentPointIds = isSelectionForCurrentMask
				? (selectedMaskPointSelection?.pointIds ?? [])
				: [];
			const nextPointIds = toggleSelection
				? currentPointIds.includes(pointId)
					? currentPointIds.filter(
							(currentPointId) => currentPointId !== pointId,
						)
					: [...currentPointIds, pointId]
				: [pointId];

			if (nextPointIds.length === 0) {
				editor.selection.clearMaskPointSelection();
				return;
			}

			editor.selection.setSelectedMaskPoints({
				selection: {
					trackId: selectedWithMask.trackId,
					elementId: selectedWithMask.elementId,
					maskId: selectedWithMask.mask.id,
					pointIds: nextPointIds,
				},
			});
		},
		[editor.selection, selectedMaskPointSelection, selectedWithMask],
	);

	const clearMaskHandleState = useCallback(() => {
		dragStateRef.current = null;
		pendingSegmentInsertRef.current = null;
		setActiveHandleId(null);
		onSnapLinesChange?.([]);
	}, [onSnapLinesChange]);

	const releaseCapturedPointer = useCallback(() => {
		const capture = captureRef.current;
		captureRef.current = null;
		capture?.release();
	}, []);

	const capturePointer = useCallback((event: React.PointerEvent) => {
		const release = pointerCapture.tryCapture(event, () => gestureOwner.current?.cancel());
		if (!release) return false;
		gestureOwner.current = editor.timeline.beginPreviewGesture(() => {
			gestureOwner.current = null;
			clearMaskHandleState();
			releaseCapturedPointer();
		});
		captureRef.current = { release, pointerId: event.pointerId };
		return true;
	}, [clearMaskHandleState, editor.timeline, pointerCapture, releaseCapturedPointer]);

	useLayoutEffect(() => () => gestureOwner.current?.cancel(), [
		selectedWithMask?.trackId,
		selectedWithMask?.elementId,
		selectedWithMask?.mask.id,
	]);

	const handlePointerDown = useCallback(
		({
			event,
			handleId,
		}: {
			event: React.PointerEvent;
			handleId: MaskHandleId;
		}) => {
			if (!selectedWithMask) return;
			if (event.button !== 0 || pointerCapture.isActive) return;
			event.stopPropagation();
			finishFocusedField(event.currentTarget);
			if (refuseLocked(editor, selectedWithMask)) return;
			const anchorHandle =
				selectedWithMask.mask.type === "freeform" && handleId.kind === "anchor"
					? handleId
					: null;
			const segmentHandle =
				selectedWithMask.mask.type === "freeform" && handleId.kind === "segment"
					? handleId
					: null;
			if (isCreatingFreeformPathMask) {
				const firstPointId = customMaskPointIds[0];
				if (
					firstPointId &&
					handleId.kind === "anchor" &&
					handleId.pointId === firstPointId &&
					customMaskPointIds.length >= 3 &&
					selectedWithMask.mask.type === "freeform"
				) {
					editor.timeline.updateElements({
						updates: [
							{
								trackId: selectedWithMask.trackId,
								elementId: selectedWithMask.elementId,
								patch: patchOf(selectedWithMask, { ...selectedWithMask.mask.params, closed: true }),
							},
						],
					});
				}
				return;
			}

			const pos = viewport.screenToCanvas({
				clientX: event.clientX,
				clientY: event.clientY,
			});
			if (!pos) return;

			if (segmentHandle && selectedWithMask.mask.type === "freeform") {
				if (!capturePointer(event)) return;
				setActiveHandleId(handleId);
				pendingSegmentInsertRef.current = {
					trackId: selectedWithMask.trackId,
					elementId: selectedWithMask.elementId,
					maskId: selectedWithMask.mask.id,
					segmentIndex: segmentHandle.index,
					startClientX: event.clientX,
					startClientY: event.clientY,
					startCanvasX: pos.x,
					startCanvasY: pos.y,
					startParams: { ...selectedWithMask.mask.params },
					// In the clip's upright frame, like the mask.
					canvasPoint: selectedWithMask.frame ? canvasToFrame(selectedWithMask.frame, pos) : pos,
					bounds: selectedWithMask.handleBounds,
				};
				return;
			}

			if (anchorHandle) {
				updateFreeformPathMaskPointSelection({
					pointId: anchorHandle.pointId,
					toggleSelection: event.shiftKey,
				});
				if (event.shiftKey) {
					return;
				}
			} else if (selectedWithMask.mask.type === "freeform") {
				editor.selection.clearMaskPointSelection();
			}

			if (!capturePointer(event)) return;
			dragStateRef.current = {
				trackId: selectedWithMask.trackId,
				elementId: selectedWithMask.elementId,
				handleId,
				startClientX: event.clientX,
				startClientY: event.clientY,
				startCanvasX: pos.x,
				startCanvasY: pos.y,
				startParams: { ...selectedWithMask.mask.params },
			};
			setActiveHandleId(handleId);
		},
		[
			capturePointer,
			customMaskPointIds,
			editor,
			editor.selection,
			editor.timeline,
			isCreatingFreeformPathMask,
			pointerCapture,
			selectedWithMask,
			updateFreeformPathMaskPointSelection,
			viewport,
		],
	);

	const handleCanvasPointerDown = useCallback(
		({ event }: { event: React.PointerEvent }) => {
			if (!selectedWithMask || !isCreatingFreeformPathMask) {
				return;
			}
			if (event.button !== 0 || pointerCapture.isActive) {
				return;
			}
			if (selectedWithMask.mask.type !== "freeform") {
				return;
			}
			if (refuseLocked(editor, selectedWithMask)) {
				event.stopPropagation();
				return;
			}

			event.stopPropagation();
			const pos = viewport.screenToCanvas({
				clientX: event.clientX,
				clientY: event.clientY,
			});
			if (!pos) {
				return;
			}

			const nextParams = appendPointToFreeformPathMask({
				params: selectedWithMask.mask.params,
				canvasPoint: selectedWithMask.frame ? canvasToFrame(selectedWithMask.frame, pos) : pos,
				bounds: selectedWithMask.handleBounds,
			});

			editor.timeline.updateElements({
				updates: [
					{
						trackId: selectedWithMask.trackId,
						elementId: selectedWithMask.elementId,
						patch: patchOf(selectedWithMask, nextParams),
					},
				],
			});
		},
		[editor, editor.timeline, isCreatingFreeformPathMask, pointerCapture, selectedWithMask, viewport],
	);

	const handlePointerMove = useCallback(
		({ event }: { event: React.PointerEvent }) => {
			if (captureRef.current?.pointerId !== event.pointerId) return;
			const pendingSegmentInsert = pendingSegmentInsertRef.current;
			if (pendingSegmentInsert && !dragStateRef.current) {
				const distance = Math.hypot(
					event.clientX - pendingSegmentInsert.startClientX,
					event.clientY - pendingSegmentInsert.startClientY,
				);
				if (distance >= CLICK_DRAG_THRESHOLD_PX) {
					dragStateRef.current = {
						trackId: pendingSegmentInsert.trackId,
						elementId: pendingSegmentInsert.elementId,
						handleId: { kind: "position" },
						startClientX: pendingSegmentInsert.startClientX,
						startClientY: pendingSegmentInsert.startClientY,
						startCanvasX: pendingSegmentInsert.startCanvasX,
						startCanvasY: pendingSegmentInsert.startCanvasY,
						startParams: pendingSegmentInsert.startParams,
					};
					pendingSegmentInsertRef.current = null;
					setActiveHandleId({ kind: "position" });
				}
			}

			const drag = dragStateRef.current;
			if (!drag || !selectedWithMask) return;

			const pos = viewport.screenToCanvas({
				clientX: event.clientX,
				clientY: event.clientY,
			});
			if (!pos) return;

			// On a turned or flipped clip the drag is measured in the clip's upright frame, like its handles.
			const { frame } = selectedWithMask;
			const start = frame ? canvasToFrame(frame, { x: drag.startCanvasX, y: drag.startCanvasY }) : { x: drag.startCanvasX, y: drag.startCanvasY };
			const current = frame ? canvasToFrame(frame, pos) : pos;
			const deltaX = current.x - start.x;
			const deltaY = current.y - start.y;
			const def = getMaskDefinition(selectedWithMask.mask.type);

			const rawParams = def.computeParamUpdate({
				handleId: drag.handleId,
				startParams: drag.startParams,
				deltaX,
				deltaY,
				startCanvasX: start.x,
				startCanvasY: start.y,
				bounds: selectedWithMask.handleBounds,
				canvasSize,
			});
			const proposedParams = { ...drag.startParams, ...rawParams };

			const snapThreshold = viewport.screenPixelsToLogicalThreshold({
				screenPixels: SNAP_THRESHOLD_SCREEN_PIXELS,
			});
			// Snapping lines are along the canvas; on a turned clip they would pull along the wrong axes.
			const { params: nextParams, activeLines } = isShiftHeldRef.current || frame?.turned
				? { params: proposedParams, activeLines: [] as SnapLine[] }
				: (def.interaction.snap?.({
						handleId: drag.handleId,
						startParams: drag.startParams,
						proposedParams,
						bounds: selectedWithMask.handleBounds,
						canvasSize,
						snapThreshold,
					}) ?? { params: proposedParams, activeLines: [] as SnapLine[] });

			onSnapLinesChange?.(frame ? snapLinesToCanvas(frame, activeLines, canvasSize) : activeLines);

			const params = isCanvasLocked(selectedWithMask.storedMask)
				? paramsLockedToCanvas({ params: nextParams as RectangleMaskParams, frame: selectedWithMask.bounds, canvas: canvasSize })
				: nextParams;
			editor.timeline.previewElements({
				updates: [
					{
						trackId: drag.trackId,
						elementId: drag.elementId,
						updates: patchOf(selectedWithMask, params),
					},
				],
			});
		},
		[
			selectedWithMask,
			canvasSize,
			editor,
			isShiftHeldRef,
			onSnapLinesChange,
			viewport,
		],
	);

	const activateMask = useCallback((maskId: string) => {
		if (selectedWithMask) editor.selection.setActiveMask({ elementId: selectedWithMask.elementId, maskId });
	}, [editor.selection, selectedWithMask]);

	const handleOtherMaskPointerDown = useCallback(({ event, maskId }: { event: React.PointerEvent; maskId: string }) => {
		if (event.button !== 0 || pointerCapture.isActive) return;
		event.stopPropagation();
		finishFocusedField(event.currentTarget);
		activateMask(maskId);
	}, [activateMask, pointerCapture]);

	const handlePointerUp = useCallback((event: React.PointerEvent) => {
		if (captureRef.current?.pointerId !== event.pointerId) return;
		if (event.type === "pointercancel" || event.type === "lostpointercapture") {
			gestureOwner.current?.cancel();
			return;
		}
		// The active mask lies over the others: a drag there moves it, a click picks the mask under it.
		const drag = dragStateRef.current;
		if (drag?.handleId.kind === "position" && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < CLICK_DRAG_THRESHOLD_PX) {
			const under = otherMaskUnder(event);
			if (under) {
				gestureOwner.current?.cancel();
				activateMask(under);
				return;
			}
		}
		const pendingSegmentInsert = pendingSegmentInsertRef.current;
		const wasDragging = dragStateRef.current !== null;
		gestureOwner.current?.finish();
		gestureOwner.current = null;
		clearMaskHandleState();
		releaseCapturedPointer();
		if (pendingSegmentInsert && !wasDragging) {
			editor.timeline.insertFreeformPathMaskPoint({
				trackId: pendingSegmentInsert.trackId,
				elementId: pendingSegmentInsert.elementId,
				maskId: pendingSegmentInsert.maskId,
				segmentIndex: pendingSegmentInsert.segmentIndex,
				canvasPoint: pendingSegmentInsert.canvasPoint,
				bounds: pendingSegmentInsert.bounds,
			});
		} else if (wasDragging) {
			editor.timeline.commitPreview();
		}
	}, [activateMask, clearMaskHandleState, editor, releaseCapturedPointer]);

	return {
		selectedWithMask,
		handlePositions,
		overlays,
		otherMasks,
		isCreatingFreeformPathMask,
		handleCanvasPointerDown,
		handleOtherMaskPointerDown,
		activeHandleId,
		handlePointerDown,
		handlePointerMove,
		handlePointerUp,
	};
}
