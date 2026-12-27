import {
	useState,
	useCallback,
	useEffect,
	useRef,
	type RefObject,
} from "react";
import { useHeardSnapPoints } from "@/timeline/hooks/use-heard-snap-points";
import { useEditor } from "@/editor/use-editor";
import { finishFocusedField } from "@/utils/browser";
import { registerCanceller } from "@/editor/cancel-interaction";
import { beginTimelineGesture } from "@/timeline/gesture-state";
import { useShiftKey } from "@/hooks/use-shift-key";
import { TIMELINE_DRAG_THRESHOLD_PX } from "@/timeline/components/interaction";
import { getMouseTimeFromClientX } from "@/timeline/drag-utils";
import {
	buildTimelineSnapPoints,
	getTimelineSnapThresholdInTicks,
	resolveTimelineSnap,
	type SnapPoint,
} from "@/timeline/snapping";
import { getBookmarkSnapPoints } from "../snap-source";
import { getElementEdgeSnapPoints } from "@/timeline/element-snap-source";
import { getPlayheadSnapPoints } from "@/timeline/playhead-snap-source";
import { getAnimationKeyframeSnapPointsForTimeline } from "@/timeline/animation-snap-points";
import type { Bookmark } from "@/timeline";
import { roundFrameTime, type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";

export interface BookmarkDragState {
	isDragging: boolean;
	bookmark: Bookmark | null;
	currentTime: MediaTime;
}

interface PendingBookmarkDrag {
	bookmark: Bookmark;
	startMouseX: number;
	startMouseY: number;
}

interface UseBookmarkDragProps {
	zoomLevel: number;
	scrollRef: RefObject<HTMLElement | null>;
	snappingEnabled: boolean;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
}

export function useBookmarkDrag({
	zoomLevel,
	scrollRef,
	snappingEnabled,
	onSnapPointChange,
}: UseBookmarkDragProps) {
	const editor = useEditor();
	const isShiftHeldRef = useShiftKey();
	const getHeard = useHeardSnapPoints();
	const tracks = editor.scenes.getActiveScene().tracks;
	const activeScene = editor.scenes.getActiveScene();
	const bookmarks = activeScene?.bookmarks ?? [];
	const duration = editor.timeline.getTotalDuration();

	const [dragState, setDragState] = useState<BookmarkDragState>({
		isDragging: false,
		bookmark: null,
		currentTime: ZERO_MEDIA_TIME,
	});
	const [isPendingDrag, setIsPendingDrag] = useState(false);
	const pendingDragRef = useRef<PendingBookmarkDrag | null>(null);
	// The mouse, finger or pen that pressed the bookmark: another pointer does not move or drop it.
	const dragPointerRef = useRef<number | null>(null);
	const lastMouseXRef = useRef(0);
	const releaseGesture = useRef<(() => void) | undefined>(undefined);
	/** What a drag snaps to besides the playhead, put together once a drag: an hour has thousands of words. */
	const restingPoints = useRef<{ tracks: typeof tracks; excludeBookmarkTime: MediaTime; points: SnapPoint[] } | null>(null);
	const release = useCallback(() => {
		releaseGesture.current?.();
		releaseGesture.current = undefined;
	}, []);
	useEffect(() => release, [release]);

	const startDrag = useCallback(
		({
			bookmark,
			initialCurrentTime,
		}: {
			bookmark: Bookmark;
			initialCurrentTime: MediaTime;
		}) => {
			releaseGesture.current ??= beginTimelineGesture();
			setDragState({
				isDragging: true,
				bookmark,
				currentTime: initialCurrentTime,
			});
		},
		[],
	);

	const endDrag = useCallback(() => {
		release();
		restingPoints.current = null;
		pendingDragRef.current = null;
		setIsPendingDrag(false);
		setDragState({
			isDragging: false,
			bookmark: null,
			currentTime: ZERO_MEDIA_TIME,
		});
	}, [release]);

	useEffect(() => {
		if (!dragState.isDragging && !isPendingDrag) return;
		const cancel = () => {
			endDrag();
			onSnapPointChange?.(null);
		};
		const unregister = registerCanceller({ fn: cancel });
		window.addEventListener("blur", cancel);
		window.addEventListener("pointercancel", cancel);
		return () => {
			unregister();
			window.removeEventListener("blur", cancel);
			window.removeEventListener("pointercancel", cancel);
		};
	}, [dragState.isDragging, isPendingDrag, endDrag, onSnapPointChange]);

	const getSnapResult = useCallback(
		({
			rawTime,
			excludeBookmarkTime,
		}: {
			rawTime: MediaTime;
			excludeBookmarkTime: MediaTime;
		}): { snappedTime: MediaTime; snapPoint: SnapPoint | null } => {
			const shouldSnap = snappingEnabled && !isShiftHeldRef.current;
			if (!shouldSnap) {
				return { snappedTime: rawTime, snapPoint: null };
			}

			let resting = restingPoints.current;
			if (resting?.tracks !== tracks || resting.excludeBookmarkTime !== excludeBookmarkTime) {
				resting = restingPoints.current = {
					tracks, excludeBookmarkTime,
					points: buildTimelineSnapPoints({
						sources: [
							() => getElementEdgeSnapPoints({ tracks }),
							() => getBookmarkSnapPoints({ bookmarks, excludeBookmarkTime }),
							() => getAnimationKeyframeSnapPointsForTimeline({ tracks }),
							() => getHeard(),
						],
					}),
				};
			}
			const snapPoints = [...resting.points, ...getPlayheadSnapPoints({ playheadTime: editor.playback.getCurrentTime() })];
			const result = resolveTimelineSnap({
				targetTime: rawTime,
				snapPoints,
				maxSnapDistance: getTimelineSnapThresholdInTicks({ zoomLevel }),
			});
			return {
				snappedTime: result.snappedTime,
				snapPoint: result.snapPoint,
			};
		},
		[
			snappingEnabled,
			tracks,
			editor,
			bookmarks,
			zoomLevel,
			isShiftHeldRef,
			getHeard,
		],
	);

	useEffect(() => {
		if (!dragState.isDragging && !isPendingDrag) return;

		const handleMouseMove = (event: PointerEvent) => {
			if (dragPointerRef.current !== null && event.pointerId !== dragPointerRef.current) return;
			lastMouseXRef.current = event.clientX;

			const scrollContainer = scrollRef.current;
			if (!scrollContainer) return;

			if (isPendingDrag && pendingDragRef.current) {
				const { startMouseX, startMouseY, bookmark } =
					pendingDragRef.current;
				const deltaX = Math.abs(event.clientX - startMouseX);
				const deltaY = Math.abs(event.clientY - startMouseY);

				if (
					deltaX <= TIMELINE_DRAG_THRESHOLD_PX &&
					deltaY <= TIMELINE_DRAG_THRESHOLD_PX
				) {
					return;
				}

				const activeProject = editor.project.getActive();
				if (!activeProject) return;

				const scrollLeft = scrollContainer.scrollLeft;
				const mouseTime = getMouseTimeFromClientX({
					clientX: event.clientX,
					containerRect: scrollContainer.getBoundingClientRect(),
					zoomLevel,
					scrollLeft,
				});
				const clampedTime =
					mouseTime > duration ? duration : mouseTime;
				const frameSnappedTime = roundFrameTime({
					time: clampedTime,
					fps: activeProject.settings.fps,
				});
				const { snappedTime: initialTime } = getSnapResult({
					rawTime: frameSnappedTime,
					excludeBookmarkTime: bookmark.time,
				});

				startDrag({
					bookmark,
					initialCurrentTime: initialTime,
				});
				pendingDragRef.current = null;
				setIsPendingDrag(false);
				return;
			}

			followPointer(event.clientX);
		};

		// The time under the pointer while a bookmark is dragged, also when the timeline scrolls under a
		// still pointer (edge scrolling, a wheel).
		const followPointer = (clientX: number) => {
			const scrollContainer = scrollRef.current;
			if (!scrollContainer || !dragState.isDragging || !dragState.bookmark) return;

			const activeProject = editor.project.getActive();
			if (!activeProject) return;

			const scrollLeft = scrollContainer.scrollLeft;
			const mouseTime = getMouseTimeFromClientX({
				clientX,
				containerRect: scrollContainer.getBoundingClientRect(),
				zoomLevel,
				scrollLeft,
			});
			const clampedTime =
				mouseTime > duration ? duration : mouseTime;
			const frameSnappedTime = roundFrameTime({
				time: clampedTime,
				fps: activeProject.settings.fps,
			});
			const snapResult = getSnapResult({
				rawTime: frameSnappedTime,
				excludeBookmarkTime: dragState.bookmark.time,
			});

			// Moves within one frame keep the state, so the timeline does not re-render on every pixel.
			setDragState((previousDragState) =>
				previousDragState.currentTime === snapResult.snappedTime
					? previousDragState
					: { ...previousDragState, currentTime: snapResult.snappedTime },
			);
			onSnapPointChange?.(snapResult.snapPoint);
		};

		document.addEventListener("pointermove", handleMouseMove);
		const scrollEl = dragState.isDragging ? scrollRef.current : null;
		const onScroll = () => followPointer(lastMouseXRef.current);
		scrollEl?.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			document.removeEventListener("pointermove", handleMouseMove);
			scrollEl?.removeEventListener("scroll", onScroll);
		};
	}, [
		dragState.isDragging,
		dragState.bookmark,
		zoomLevel,
		duration,
		editor.project,
		scrollRef,
		isPendingDrag,
		startDrag,
		getSnapResult,
		onSnapPointChange,
	]);

	useEffect(() => {
		if (!dragState.isDragging) return;

		const handleMouseUp = (event: PointerEvent) => {
			if (dragPointerRef.current !== null && event.pointerId !== dragPointerRef.current) return;
			if (!dragState.bookmark) {
				endDrag();
				onSnapPointChange?.(null);
				return;
			}

			const clampedTime =
				dragState.currentTime > duration ? duration : dragState.currentTime;

			editor.scenes.moveBookmark({
				fromTime: dragState.bookmark.time,
				toTime: clampedTime,
				bookmark: dragState.bookmark,
			});

			endDrag();
			onSnapPointChange?.(null);
		};

		document.addEventListener("pointerup", handleMouseUp);
		return () => document.removeEventListener("pointerup", handleMouseUp);
	}, [
		dragState.isDragging,
		dragState.bookmark,
		dragState.currentTime,
		duration,
		endDrag,
		onSnapPointChange,
		editor.scenes,
	]);

	useEffect(() => {
		if (!isPendingDrag) return;

		const handleMouseUp = (event: PointerEvent) => {
			if (dragPointerRef.current !== null && event.pointerId !== dragPointerRef.current) return;
			pendingDragRef.current = null;
			setIsPendingDrag(false);
			onSnapPointChange?.(null);
		};

		document.addEventListener("pointerup", handleMouseUp);
		return () => document.removeEventListener("pointerup", handleMouseUp);
	}, [isPendingDrag, onSnapPointChange]);

	// A press with the mouse, a finger or a pen: the drag then follows that pointer.
	const handleBookmarkPointerDown = useCallback(
		({ event, bookmark }: { event: React.PointerEvent; bookmark: Bookmark }) => {
			if (event.button !== 0) return;
			dragPointerRef.current = event.pointerId;
			restingPoints.current = null;

			finishFocusedField(event.currentTarget);
			event.preventDefault();
			event.stopPropagation();

			pendingDragRef.current = {
				bookmark,
				startMouseX: event.clientX,
				startMouseY: event.clientY,
			};
			setIsPendingDrag(true);
		},
		[],
	);

	return {
		dragState,
		handleBookmarkPointerDown,
		lastMouseXRef,
	};
}
