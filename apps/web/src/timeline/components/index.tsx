"use client";

import { useI18n } from "@/i18n/provider";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
	AiSearchIcon,
	ArrowShrinkIcon,
	Delete02Icon,
	MagicWand05Icon,
	MusicNote03Icon,
	SquareLock02Icon,
	SquareUnlock02Icon,
	TaskAdd02Icon,
	TextIcon,
	ViewIcon,
	ViewOffSlashIcon,
	SlidersVerticalIcon,
	VolumeHighIcon,
	VolumeOffIcon,
	MagnetIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { openTrackSound, trackEffectNames } from "@/components/editor/panels/properties/components/track-sound-panel";
import { trackHasEffects } from "@/media/track-sound";
import { OcShapesIcon, OcVideoIcon } from "@/components/icons";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
} from "@/components/ui/context-menu";
import { useTimelineZoom } from "@/timeline/hooks/use-timeline-zoom";
import { useActionHandler } from "@/actions/use-action-handler";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";
import { useContainerSize } from "@/hooks/use-container-size";
import { type MediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import type { EditorCore } from "@/core";
import { requestAgentCheck, timeAtClientX } from "@/timeline/bookmarks/agent-check";
import type { DropTarget } from "@/timeline";
import { TimelineTrackContent } from "./timeline-track";
import { TrackRowMenuTrigger } from "./track-row-menu";
import { TimelinePlayhead } from "./timeline-playhead";
import { SelectionBox } from "@/selection/selection-box";
import { useBoxSelect } from "@/selection/hooks/use-box-select";
import { SnapIndicator } from "./snap-indicator";
import { sameSnapPoint, type SnapPoint } from "@/timeline/snapping";
import { lockedClipCount } from "@/timeline/lock";
import { closeAllGaps, closeGapAt } from "@/timeline/close-gaps";
import { trackGaps } from "@/timeline/track-gaps";
import type { TimelineTrack } from "@/timeline";
import { OffscreenJumps } from "./offscreen-jumps";
import {
	TIMELINE_SCROLLBAR_SIZE_PX,
	TIMELINE_CONTENT_TOP_PADDING_PX,
	TIMELINE_TRACK_GAP_PX,
	trackLabelsColumnWidth,
	KEYFRAME_LANE_HEIGHT_PX,
} from "./layout";
import { useElementDragView, useElementInteraction } from "@/timeline/hooks/element/use-element-interaction";
import type { ElementInteractionController } from "@/timeline/controllers/element-interaction-controller";
import { listenForPinchZoom } from "@/timeline/controllers/pinch-zoom";
import {
	canTrackHaveAudio,
	hasOnlyPictures,
	canTrackBeHidden,
	getTimelineZoomMin,
	steppedTimelineZoom,
	getTimelinePaddingPx,
} from "@/timeline";
import { getTimelinePixelsPerSecond, timelineTimeToPixels } from "@/timeline/pixel-utils";
import {
	getTrackHeight,
	getCumulativeHeightBefore,
	getTotalTracksHeight,
} from "./track-layout";
import { SELECTED_TRACK_ROW_CLASS } from "./theme";
import {
	computeTrackExpansionHeight,
	getTrackExpandedRows,
	type ExpandedRow,
	rowLabel,
} from "./expanded-layout";
import { getWheelScroll } from "./interaction";
import { useExpandedIdsByTrack } from "@/timeline/hooks/use-expanded-ids";
import { TimelineToolbar } from "./timeline-toolbar";
import { AppliedDraftCard } from "@/agent/components/applied-draft-card";
import { NewVoiceCard } from "@/revoice/components/new-voice-card";
import { CompoundBreadcrumb } from "./compound-breadcrumb";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { useTimelineSeek } from "@/timeline/hooks/use-timeline-seek";
import { useTimelineDragDrop } from "@/timeline/hooks/use-timeline-drag-drop";
import { TimelineRuler } from "./timeline-ruler";
import {
	TimelineBookmarksRow,
	useBookmarkDrag,
} from "@/timeline/bookmarks/index";
import { useEdgeAutoScroll } from "@/timeline/hooks/use-edge-auto-scroll";
import { useEdgeScrollDrag } from "@/timeline/edge-scroll-drag";
import { useInitialTrackScroll } from "@/timeline/hooks/use-initial-track-scroll";
import { useTimelineResize } from "@/timeline/hooks/use-timeline-resize";
import { useTimelineStore } from "@/timeline/timeline-store";
import { hasTimedWords } from "@/timeline/word-snap-points";
import { useEditor } from "@/editor/use-editor";
import { useClipWindow } from "./use-clip-window";
import { createTrackClipIndexCache, type TrackClipIndexes } from "./track-clip-index";
import { useTimelineKeyboard } from "./timeline-keyboard";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import type { ElementRef } from "@/timeline";
import { useTimelinePlayhead } from "@/timeline/hooks/use-timeline-playhead";
import { TIMELINE_LAYERS } from "./layers";
import { DragLine } from "./drag-line";
import { invokeAction } from "@/actions";
import { useIsMobile } from "@/hooks/use-mobile";
import { CurrentTimecode } from "@/components/current-timecode";
import { PanelTitle } from "@/components/editor/panel-title";
import { coverOnMain, tabsOnTop, timeBesideRuler, trackNumber } from "@/editor/editor-style";
import { useActionShortcut } from "@/actions/shortcut-label";
import { resolveTimelineElementIntersections } from "./selection-hit-testing";
import { cn } from "@/utils/ui";
import { shownTrackName } from "@/timeline/placement/main-track";
import { isCompoundScene } from "@/timeline/compound";
import { transitionSpansByTrack } from "@/timeline/transition-link";
import { TransitionSpans } from "./transition-spans";
import { CutTransitionButtons, RequestedTransitionPicker } from "./transition-picker";
import { CutZones, FineTrimMarks } from "./cut-zones";
import { FineTrimPanel } from "./fine-trim-panel";
import { FineTrimToolMark } from "./fine-trim-tools";
import { useFineTrim } from "@/timeline/hooks/use-fine-trim";
import { useFineTrimStore } from "@/timeline/fine-trim-store";
import { canHaveTransition } from "./transition-menu";

const EMPTY_IDS: ReadonlySet<string> = new Set();

function groupElementIds(refs: readonly ElementRef[]) {
	const idsByTrack = new Map<string, Set<string>>();
	for (const { trackId, elementId } of refs) {
		let ids = idsByTrack.get(trackId);
		if (!ids) {
			ids = new Set();
			idsByTrack.set(trackId, ids);
		}
		ids.add(elementId);
	}
	return idsByTrack;
}

const TRACKS_CONTAINER_MAX_HEIGHT = 800;
const FINE_TRIM_EDGE_SCROLL_PX = 24;
const noPointerX = () => null;
/** Below this the track names' column has no room for the icon of the tool that is on. */
const NARROW_LABELS_PX = 120;
/** The cursor over clips with a tool on; their own trim handles and volume line give way to it. */
const TOOL_CURSORS = cn(
	"[&[data-fine-trim-tool=roll]_[data-timeline-element-id]_*]:cursor-col-resize!",
	"[&[data-fine-trim-tool=slip]_[data-timeline-element-id]_*]:cursor-ew-resize!",
	"[&[data-fine-trim-tool=slide]_[data-timeline-element-id]_*]:cursor-grab!",
);
const FALLBACK_CONTAINER_WIDTH = 1000;
const TRACKS_CONTAINER_HEIGHT = { min: 0, max: TRACKS_CONTAINER_MAX_HEIGHT };
const TRACK_ICONS: Record<TimelineTrack["type"], ReactNode> = {
	video: <OcVideoIcon className="text-muted-foreground size-4 shrink-0" />,
	text: (
		<HugeiconsIcon
			icon={TextIcon}
			className="text-muted-foreground size-4 shrink-0"
		/>
	),
	audio: (
		<HugeiconsIcon
			icon={MusicNote03Icon}
			className="text-muted-foreground size-4 shrink-0"
		/>
	),
	graphic: <OcShapesIcon className="text-muted-foreground size-4 shrink-0" />,
	effect: (
		<HugeiconsIcon
			icon={MagicWand05Icon}
			className="text-muted-foreground size-4 shrink-0"
		/>
	),
};

export function Timeline() {
	const { t } = useI18n();
	const snappingEnabled = useTimelineStore((s) => s.snappingEnabled);
	const {
		selectedElements,
		clearElementSelection,
		setElementSelection,
		mergeElementsIntoSelection,
	} = useElementSelection();
	const editor = useEditor();
	const timeline = editor.timeline;
	const scene = useEditor((currentEditor) =>
		currentEditor.scenes.getActiveSceneOrNull(),
	);
	const tracks = useMemo<TimelineTrack[]>(
		() =>
			scene
				? [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio]
				: [],
		[scene],
	);
	const [trackIndexCache] = useState(createTrackClipIndexCache);
	const trackIndexes = useMemo(
		() => trackIndexCache.getTracks(tracks),
		[tracks, trackIndexCache],
	);
	const mainTrackId = scene?.tracks.main.id ?? null;
	const seek = (time: MediaTime) => editor.playback.seek({ time });

	const timelineRef = useRef<HTMLDivElement>(null);
	const timelineHeaderRef = useRef<HTMLDivElement>(null);
	const rulerRef = useRef<HTMLDivElement>(null);
	const rulerScrollRef = useRef<HTMLDivElement>(null);
	const tracksContainerRef = useRef<HTMLDivElement>(null);
	const tracksScrollRef = useRef<HTMLDivElement>(null);
	const trackLabelsRef = useRef<HTMLDivElement>(null);
	const playheadRef = useRef<HTMLDivElement>(null);
	const trackLabelsScrollRef = useRef<HTMLDivElement>(null);

	const [currentSnapPoint, setCurrentSnapPoint] = useState<SnapPoint | null>(
		null,
	);
	const { width: tracksContainerWidth } = useContainerSize({
		containerRef: tracksContainerRef,
	});
	const { height: timelineHeaderHeightValue } = useContainerSize({
		containerRef: timelineHeaderRef,
	});

	// Gestures report a fresh object on every move: only a different point re-renders the timeline.
	const handleSnapPointChange = useCallback((snapPoint: SnapPoint | null) => {
		setCurrentSnapPoint((current) => sameSnapPoint({ a: current, b: snapPoint }) ? current : snapPoint);
	}, []);

	const timelineDuration = timeline.getTotalDuration() || 0;
	const containerWidth = tracksContainerWidth || FALLBACK_CONTAINER_WIDTH;
	const minZoomLevel = getTimelineZoomMin({
		duration: timelineDuration,
		containerWidth,
	});

	const savedViewState = editor.project.getTimelineViewState();

	const { zoomLevel, setZoomLevel, fitZoom, handleWheel, saveScrollPosition } =
		useTimelineZoom({
			containerRef: timelineRef,
			minZoom: minZoomLevel,
			isEmpty: timelineDuration === 0,
			initialZoom: savedViewState?.zoomLevel,
			initialScrollLeft: savedViewState?.scrollLeft,
			tracksScrollRef,
			rulerScrollRef,
		});
	const { isResizing, resizePins, handleResizeStart, getResizePointerX } = useTimelineResize({
		zoomLevel,
		onSnapPointChange: handleSnapPointChange,
		tracksScrollRef,
	});

	// A trim lengthening the last clip widens the timeline ahead of its edge, so edge scrolling can follow
	// it past the end. In steps of half a view: the timeline re-renders now and then, not on every move.
	const trimWidthStep = Math.max(1, Math.round((containerWidth / 2 / getTimelinePixelsPerSecond({ zoomLevel })) * TICKS_PER_SECOND));
	const trimmedDuration = useEditor(useCallback((current: EditorCore) => isResizing
		? Math.ceil(current.timeline.getPreviewTotalDuration() / trimWidthStep) * trimWidthStep
		: 0, [isResizing, trimWidthStep]));

	const { viewportWidth: tracksViewportWidth, windowStart, windowEnd } = useClipWindow({
		scrollRef: tracksScrollRef,
		zoomLevel,
		fallbackWidth: containerWidth,
	});

	const expandedElementIds = useTimelineStore((s) => s.expandedElementIds);

	const getTrackExpansionHeight = useCallback(
		(trackIndex: number) => {
			const track = tracks[trackIndex];
			if (!track) return 0;
			return computeTrackExpansionHeight({ track, expandedElementIds });
		},
		[tracks, expandedElementIds],
	);

	// Stable refs so the wheel listener never goes stale
	const setZoomLevelRef = useRef(setZoomLevel);
	useEffect(() => {
		setZoomLevelRef.current = setZoomLevel;
	}, [setZoomLevel]);

	const saveScrollPositionRef = useRef(saveScrollPosition);
	useEffect(() => {
		saveScrollPositionRef.current = saveScrollPosition;
	}, [saveScrollPosition]);

	const minZoomLevelRef = useRef(minZoomLevel);
	useEffect(() => {
		minZoomLevelRef.current = minZoomLevel;
	}, [minZoomLevel]);

	// The zoom buttons, = and -, and Shift+Z for the whole timeline.
	const zoomStep = (step: "in" | "out") =>
		setZoomLevel((zoom) => steppedTimelineZoom({ zoomLevel: zoom, minZoom: minZoomLevelRef.current, step }));
	useActionHandler("timeline-zoom-in", () => zoomStep("in"), undefined);
	useActionHandler("timeline-zoom-out", () => zoomStep("out"), undefined);
	useActionHandler("timeline-zoom-fit", fitZoom, undefined);

	// Pushes tracks scroll position to the two overflow:hidden followers
	// (ruler and track labels). Called from the wheel handler (before paint,
	// zero lag) and from onScroll on the tracks area (covers scrollbar drag).
	const syncFollowers = useCallback(() => {
		const tracks = tracksScrollRef.current;
		if (!tracks) return;
		if (rulerScrollRef.current) {
			rulerScrollRef.current.scrollLeft = tracks.scrollLeft;
		}
		if (trackLabelsScrollRef.current) {
			trackLabelsScrollRef.current.scrollTop = tracks.scrollTop;
		}
	}, []);

	// Single non-passive capture listener owns all wheel input. Prevents any
	// native scroll or browser zoom from firing inside the timeline.
	useEffect(() => {
		const container = timelineRef.current;
		if (!container) return;

		let pendingZoomDelta = 0;
		let zoomRafId: ReturnType<typeof requestAnimationFrame> | null = null;
		let scrolledWithAlt = false;

		const onWheel = (e: WheelEvent) => {
			const isZoom = e.ctrlKey || e.metaKey;

			if (isZoom) {
				e.preventDefault();
				const normalizedDelta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
				pendingZoomDelta += normalizedDelta;

				if (zoomRafId === null) {
					zoomRafId = requestAnimationFrame(() => {
						const frameRawDelta = pendingZoomDelta;
						const cappedDelta =
							Math.sign(frameRawDelta) * Math.min(Math.abs(frameRawDelta), 30);
						const zoomFactor = Math.exp(-cappedDelta / 300);
						setZoomLevelRef.current((prev) => prev * zoomFactor);
						pendingZoomDelta = 0;
						zoomRafId = null;
					});
				}
				return;
			}

			const tracks = tracksScrollRef.current;
			if (!tracks) return;

			if (e.altKey) scrolledWithAlt = true;

			e.preventDefault();

			const scroll = getWheelScroll(e);
			if (scroll.axis === "x") {
				tracks.scrollLeft = Math.max(0, tracks.scrollLeft + scroll.delta);
			} else {
				tracks.scrollTop = Math.max(0, tracks.scrollTop + scroll.delta);
			}

			syncFollowers();
			saveScrollPositionRef.current();
		};

		// Releasing Alt would otherwise move the focus to the browser's menu.
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.key !== "Alt" || !scrolledWithAlt) return;
			scrolledWithAlt = false;
			e.preventDefault();
		};

		container.addEventListener("wheel", onWheel, {
			passive: false,
			capture: true,
		});
		window.addEventListener("keyup", onKeyUp);
		const stopPinch = listenForPinchZoom({
			container,
			zoomBy: (factor) => setZoomLevelRef.current((prev) => prev * factor),
		});
		return () => {
			stopPinch();
			container.removeEventListener("wheel", onWheel, { capture: true });
			window.removeEventListener("keyup", onKeyUp);
			if (zoomRafId !== null) cancelAnimationFrame(zoomRafId);
		};
	}, [syncFollowers]);

	useInitialTrackScroll({
		tracksScrollRef,
		isReady: tracks.length > 0,
		getMain: () => {
			const index = tracks.findIndex(({ id }) => id === mainTrackId);
			return {
				top: TIMELINE_CONTENT_TOP_PADDING_PX + getCumulativeHeightBefore({ tracks, trackIndex: index, getExtraHeight: getTrackExpansionHeight }),
				height: getTrackHeight({ type: "video" }),
			};
		},
	});

	const { controller: elementDrag, isElementDragging, handleElementMouseDown, handleElementClick } =
		useElementInteraction({
		zoomLevel,
		tracksContainerRef,
		tracksScrollRef,
		snappingEnabled,
		onSnapPointChange: handleSnapPointChange,
		getTrackExpansionHeight,
	});
	const getDragPointerX = useCallback(() => elementDrag.getPointerX(), [elementDrag]);
	const { isFineTrimming, scrollsAtEdges, getFineTrimPointerX, onCutPress, onClipPress } = useFineTrim({
		zoomLevel,
		tracksScrollRef,
		onSnapPointChange: handleSnapPointChange,
		onElementMouseDown: handleElementMouseDown,
	});

	const {
		dragState: bookmarkDragState,
		handleBookmarkPointerDown,
		lastMouseXRef: bookmarkLastMouseXRef,
	} = useBookmarkDrag({
		zoomLevel,
		scrollRef: tracksScrollRef,
		snappingEnabled,
		onSnapPointChange: handleSnapPointChange,
	});

	const { handleRulerPointerDown: handlePlayheadRulerPointerDown, handlePlayheadPointerDown } =
		useTimelinePlayhead({
			zoomLevel,
			rulerRef,
			rulerScrollRef,
			tracksScrollRef,
			playheadRef,
		});

	const { isDragOver, isDropping, dropTarget, dragProps } = useTimelineDragDrop({
		containerRef: tracksContainerRef,
		tracksScrollRef,
		zoomLevel,
		getTrackExpansionHeight,
	});

	const {
		selectionBox,
		handleMouseDown: handleSelectionMouseDown,
		isSelecting,
		shouldIgnoreClick,
	} = useBoxSelect({
		containerRef: tracksContainerRef,
		selectedIds: selectedElements,
		anchorId: null,
		getIsAdditiveSelection: (event) =>
			event.shiftKey || event.ctrlKey || event.metaKey,
		resolveIntersections: ({ startPos, currentPos }) => {
			if (!tracksContainerRef.current) {
				return [];
			}

			return resolveTimelineElementIntersections({
				container: tracksContainerRef.current,
				scrollContainer: tracksScrollRef.current,
				tracks,
				indexes: trackIndexes,
				zoomLevel,
				startPos,
				currentPos,
				getTrackExpansionHeight,
			});
		},
		onSelectionChange: ({ intersectedIds, isAdditive }) => {
			if (isAdditive) {
				mergeElementsIntoSelection({ elements: intersectedIds });
			} else {
				setElementSelection({ elements: intersectedIds });
			}
		},
	});

	const contentWidth = timelineTimeToPixels({
		time: Math.max(timelineDuration, trimmedDuration),
		zoomLevel,
	});
	const paddingPx = getTimelinePaddingPx({
		containerWidth,
		zoomLevel,
		minZoom: minZoomLevel,
	});
	const dynamicTimelineWidth = Math.max(
		contentWidth + paddingPx,
		containerWidth,
	);
	const hasHorizontalScrollbar =
		dynamicTimelineWidth > (tracksViewportWidth || containerWidth);

	useEdgeAutoScroll({
		isActive: bookmarkDragState.isDragging,
		getMouseClientX: () => bookmarkLastMouseXRef.current,
		rulerScrollRef,
		tracksScrollRef,
		contentWidth: dynamicTimelineWidth,
	});

	useEdgeAutoScroll({
		isActive: isElementDragging,
		getMouseClientX: getDragPointerX,
		rulerScrollRef,
		tracksScrollRef,
		contentWidth: dynamicTimelineWidth,
	});

	// A trim scrolls the timeline at its edges too, so a clip can be lengthened past what is in view.
	useEdgeAutoScroll({
		isActive: isResizing,
		getMouseClientX: getResizePointerX,
		rulerScrollRef,
		tracksScrollRef,
		contentWidth: dynamicTimelineWidth,
	});

	// A roll and a slide too, only at the very edge: they are for small moves, often made close to it.
	useEdgeAutoScroll({
		isActive: scrollsAtEdges,
		getMouseClientX: getFineTrimPointerX,
		rulerScrollRef,
		tracksScrollRef,
		contentWidth: dynamicTimelineWidth,
		edgeThreshold: FINE_TRIM_EDGE_SCROLL_PX,
	});

	// So does a keyframe dragged inside a clip wider than the view.
	const clipDragPointerX = useEdgeScrollDrag();
	useEdgeAutoScroll({
		isActive: clipDragPointerX !== null,
		getMouseClientX: clipDragPointerX ?? noPointerX,
		rulerScrollRef,
		tracksScrollRef,
		contentWidth: dynamicTimelineWidth,
	});

	const showSnapIndicator =
		snappingEnabled &&
		currentSnapPoint !== null &&
		(isElementDragging || bookmarkDragState.isDragging || isResizing || isFineTrimming);

	const {
		handleTracksMouseDown,
		handleTracksClick,
		handleRulerMouseDown,
		handleRulerClick,
	} = useTimelineSeek({
		playheadRef,
		trackLabelsRef,
		rulerScrollRef,
		tracksScrollRef,
		zoomLevel,
		duration: timeline.getTotalDuration(),
		isSelecting,
		clearSelectedElements: clearElementSelection,
		seek,
	});

	const trackEvents = useCommittedRef({ handleSelectionMouseDown, handleTracksMouseDown, shouldIgnoreClick });
	const onTrackMouseDown = useCallback((event: React.MouseEvent) => {
		trackEvents.current.handleSelectionMouseDown(event);
		trackEvents.current.handleTracksMouseDown(event);
	}, [trackEvents]);
	const ignoreTrackClick = useCallback(() => trackEvents.current.shouldIgnoreClick(), [trackEvents]);

	const timelineHeaderHeight =
		timelineHeaderHeightValue + TIMELINE_CONTENT_TOP_PADDING_PX;
	// The names are beside their rows again once their own view is as tall as it stays: in a taller one (the header
	// not measured yet, no scroll bar below) they cannot scroll as far as the rows did.
	useLayoutEffect(syncFollowers, [syncFollowers, timelineHeaderHeight, hasHorizontalScrollbar]);

	return (
		<section
			className={
				"panel bg-background relative flex h-full flex-col overflow-hidden rounded-sm border"
			}
			{...dragProps}
			aria-label={t("shortcuts.category.timeline")}
		>
			<PanelTitle panel="timeline" />
			<TimelineToolbar
				zoomLevel={zoomLevel}
				minZoom={minZoomLevel}
				setZoomLevel={({ zoom }) => setZoomLevel(zoom)}
			/>
			{/* The last agent draft applied, until it is dismissed (#1724). */}
			<AppliedDraftCard />
			<NewVoiceCard />
			<CompoundBreadcrumb />

			{/* One finger scrolls; two fingers zoom the timeline (see listenForPinchZoom), not the page. */}
			<div className="relative flex flex-1 touch-pan-x touch-pan-y overflow-hidden" ref={timelineRef}>
				<TrackLabelsPanel
					trackLabelsRef={trackLabelsRef}
					trackLabelsScrollRef={trackLabelsScrollRef}
					timelineHeaderHeight={timelineHeaderHeight}
					hasHorizontalScrollbar={hasHorizontalScrollbar}
					getTrackExpansionHeight={getTrackExpansionHeight}
				/>

				<div
					className="relative isolate flex flex-1 flex-col overflow-hidden"
					ref={tracksContainerRef}
				>
					<SelectionBox
						bounds={selectionBox?.bounds ?? null}
					/>
					<DragLine
						dropTarget={dropTarget}
						tracks={tracks}
						isVisible={isDragOver && !dropTarget?.targetElement}
						headerHeight={timelineHeaderHeight}
						getTrackExtraHeight={getTrackExpansionHeight}
					/>
					<ElementDropLine
						elementDrag={elementDrag}
						tracks={tracks}
						headerHeight={timelineHeaderHeight}
						getTrackExtraHeight={getTrackExpansionHeight}
					/>
					<EmptyTimelineHint tracks={tracks} hidden={isDragOver || isDropping} top={timelineHeaderHeight + 24} />

					<div ref={rulerScrollRef} className="shrink-0 overflow-hidden">
						<div
							ref={timelineHeaderRef}
							className="flex flex-col"
							style={{ width: `${dynamicTimelineWidth}px` }}
						>
							<TimelineRuler
								zoomLevel={zoomLevel}
								dynamicTimelineWidth={dynamicTimelineWidth}
								rulerRef={rulerRef}
								tracksScrollRef={rulerScrollRef}
								handleWheel={handleWheel}
								handleTimelineContentClick={handleRulerClick}
								handleRulerTrackingPointerDown={handleRulerMouseDown}
								handleRulerPointerDown={handlePlayheadRulerPointerDown}
							/>
							<TimelineBookmarksRow
								zoomLevel={zoomLevel}
								dynamicTimelineWidth={dynamicTimelineWidth}
								dragState={bookmarkDragState}
								onBookmarkPointerDown={handleBookmarkPointerDown}
								handleWheel={handleWheel}
								handleTimelineContentClick={handleRulerClick}
								handleRulerTrackingPointerDown={handleRulerMouseDown}
								handleRulerPointerDown={handlePlayheadRulerPointerDown}
							/>
						</div>
					</div>

					<ScrollArea
						className="flex-1"
						ref={tracksScrollRef}
						data-timeline-tracks=""
						onScroll={() => {
							syncFollowers();
							saveScrollPosition();
						}}
					>
						<div
							className="flex min-h-full flex-col"
							style={{ width: `${dynamicTimelineWidth}px` }}
						>
							{/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- spatial gesture surface (tracks container background); direct-target clicks here originate box-select or clear selection. Keyboard control is global timeline shortcuts. */}
							<div
								className="relative shrink-0"
								style={{
									height: `${
										Math.max(
											TRACKS_CONTAINER_HEIGHT.min,
											Math.min(
												TRACKS_CONTAINER_HEIGHT.max,
												getTotalTracksHeight({
													tracks,
													getExtraHeight: getTrackExpansionHeight,
												}),
											),
										) + TIMELINE_CONTENT_TOP_PADDING_PX
									}px`,
								}}
								onMouseDown={(event) => {
									const isDirectTarget = event.target === event.currentTarget;
									if (!isDirectTarget) return;
									event.stopPropagation();
									handleTracksMouseDown(event);
									handleSelectionMouseDown(event);
								}}
								onClick={(event) => {
									const isDirectTarget = event.target === event.currentTarget;
									if (!isDirectTarget) return;
									event.stopPropagation();
									handleTracksClick(event);
								}}
							>
								{tracks.length > 0 && (
									<TimelineTrackRows
										indexes={trackIndexes}
										tracks={tracks}
										mainTrackId={mainTrackId}
										windowStart={windowStart}
										windowEnd={windowEnd}
										selectedElements={selectedElements}
										resizePins={resizePins}
										expandedElementIds={expandedElementIds}
										getTrackExpansionHeight={getTrackExpansionHeight}
										zoomLevel={zoomLevel}
										elementDrag={elementDrag}
										onResizeStart={handleResizeStart}
										onElementMouseDown={onClipPress}
										onCutPress={onCutPress}
										isFineTrimming={isFineTrimming}
										onElementClick={handleElementClick}
										onTrackMouseDown={onTrackMouseDown}
										onTrackMouseUp={handleTracksClick}
										shouldIgnoreClick={ignoreTrackClick}
										isDragOver={isDragOver}
										dropTarget={dropTarget}
									/>
								)}
							</div>
							<TimelineGutter
								onMouseDown={(event) => {
									handleTracksMouseDown(event);
									handleSelectionMouseDown(event);
								}}
								onClick={handleTracksClick}
							/>
						</div>
					</ScrollArea>

					<OffscreenJumps
						tracksScrollRef={tracksScrollRef}
						zoomLevel={zoomLevel}
						tracks={tracks}
						getTrackExpansionHeight={getTrackExpansionHeight}
						selectedElements={selectedElements}
					/>

					<TimelinePlayhead
						zoomLevel={zoomLevel}
						hasHorizontalScrollbar={hasHorizontalScrollbar}
						tracksScrollRef={tracksScrollRef}
						timelineRef={timelineRef}
						playheadRef={playheadRef}
						onPointerDown={handlePlayheadPointerDown}
						isSnappingToPlayhead={
							showSnapIndicator && currentSnapPoint?.type === "playhead"
						}
					/>
				</div>
				<FineTrimPanel />
				<SnapIndicator
					snapPoint={currentSnapPoint}
					zoomLevel={zoomLevel}
					timelineRef={timelineRef}
					tracksScrollRef={tracksScrollRef}
					isVisible={showSnapIndicator}
				/>
			</div>
		</section>
	);
}

function TrackLabelsPanel({
	trackLabelsRef,
	trackLabelsScrollRef,
	timelineHeaderHeight,
	hasHorizontalScrollbar,
	getTrackExpansionHeight,
}: {
	trackLabelsRef: React.RefObject<HTMLDivElement | null>;
	trackLabelsScrollRef: React.RefObject<HTMLDivElement | null>;
	timelineHeaderHeight: number;
	hasHorizontalScrollbar: boolean;
	getTrackExpansionHeight: (trackIndex: number) => number;
}) {
	const { t, style } = useI18n();
	// The other apps always show what a track can be switched to; bopcut on hover.
	const quiet = !tabsOnTop(style);
	// Some apps have the time here, beside the ruler; a tool that is on takes its place.
	const isPhone = useIsMobile();
	const showsTime = useFineTrimStore((state) => state.tool === null) && timeBesideRuler(style) && !isPhone;
	const editor = useEditor();
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const tracks = useMemo<TimelineTrack[]>(
		() =>
			scene
				? [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio]
				: [],
		[scene],
	);
	const { selectedElements } = useElementSelection();
	const tracksWithSelection = useMemo(
		() => new Set(selectedElements.map((el) => el.trackId)),
		[selectedElements],
	);

	const expandedElementIds = useTimelineStore((s) => s.expandedElementIds);
	const trackExpandedRowsMap = useMemo(
		() =>
			tracks.map((track) =>
				getTrackExpandedRows({ track, expandedElementIds }),
			),
		[tracks, expandedElementIds],
	);

	return (
		<div
			className="flex shrink-0 flex-col border-r"
			style={{ width: `${trackLabelsColumnWidth()}px` }}
		>
			<div
				className="shrink-0"
				style={{ height: timelineHeaderHeight || 48 }}
			>
				{showsTime ? (
					<div data-timeline-time="" className="flex size-full items-center px-2"><CurrentTimecode frames={style === "after-effects"} /></div>
				) : (
					<FineTrimToolMark narrow={trackLabelsColumnWidth() < NARROW_LABELS_PX} />
				)}
			</div>
			<div ref={trackLabelsRef} className="flex-1 overflow-hidden">
				<div ref={trackLabelsScrollRef} className="size-full overflow-hidden">
					{tracks.length > 0 && (
						<div
							className="flex flex-col"
							style={{ gap: `${TIMELINE_TRACK_GAP_PX}px` }}
						>
							{tracks.map((track, index) => {
								const expandedRows = trackExpandedRowsMap[index];
								const baseHeight = getTrackHeight({ type: track.type });
								// CapCut's Main has the cover's button where other tracks have a name.
								const number = isPhone ? null : trackNumber(style, { index, main: scene?.tracks.overlay.length ?? 0 });
								const hasCover = coverOnMain(style) && !!scene?.isMain && track.id === scene.tracks.main.id;

								return (
									<div
										key={track.id}
										data-track-head={track.type}
										data-chosen={tracksWithSelection.has(track.id) || undefined}
										className={cn(
											"group flex flex-col",
											tracksWithSelection.has(track.id) &&
												SELECTED_TRACK_ROW_CLASS,
										)}
										style={{
											height: `${baseHeight + getTrackExpansionHeight(index)}px`,
										}}
									>
										<div
											className="flex shrink-0 items-center gap-1.5 px-2"
											style={{ height: `${baseHeight}px` }}
										>
											{number && <span aria-hidden="true" data-track-number="" className="shrink-0 text-center text-[0.625rem] leading-none tabular-nums">{number}</span>}
											{hasCover ? (
												<button
													type="button"
													data-main-cover
													title={t("shortcuts.action.make-cover")}
													className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring mr-auto h-6 min-w-0 truncate rounded-sm border px-1.5 text-xs outline-none focus-visible:ring-1"
													onClick={() => invokeAction("make-cover", undefined, "mouseclick")}
												>
													{t("cover.sceneName")}
												</button>
											) : (
												<TrackName
													name={track.name}
													onRename={(name) => editor.timeline.renameTrack({ trackId: track.id, name })}
												/>
											)}
											{trackHasEffects(track) && (
												// In a span: the looks place the buttons of a head by their order.
												<span data-track-effects="" className="flex shrink-0">
													<button
														type="button"
														aria-label={t("trackSound.menu")}
														title={`${t("trackSound.menu")}: ${trackEffectNames(track, t)}`}
														className="text-primary hover:bg-accent focus-visible:ring-ring relative rounded-sm px-1 text-[0.625rem] leading-4 font-semibold outline-none before:absolute before:-inset-1 before:content-[''] focus-visible:ring-2"
														onClick={() => openTrackSound(editor, track.id)}
													>
														fx
													</button>
												</span>
											)}
											{canTrackHaveAudio(track) && !hasOnlyPictures(track) && (
												<TrackToggleIcon
													quietWhenOn={quiet}
													isOff={track.muted}
													label={t("timeline.muteTrack")}
													title={t(track.muted ? "timeline.unmuteTrack" : "timeline.muteTrack")}
													icons={{
														on: VolumeHighIcon,
														off: VolumeOffIcon,
													}}
													onClick={() =>
														editor.timeline.toggleTrackMute({
															trackId: track.id,
														})
													}
												/>
											)}
											{canTrackBeHidden(track) && (
												<TrackToggleIcon
													quietWhenOn={quiet}
													isOff={track.hidden}
													label={t("timeline.hideTrack")}
													title={t(track.hidden ? "timeline.showTrack" : "timeline.hideTrack")}
													icons={{
														on: ViewIcon,
														off: ViewOffSlashIcon,
													}}
													onClick={() =>
														editor.timeline.toggleTrackVisibility({
															trackId: track.id,
														})
													}
												/>
											)}
											<TrackToggleIcon
												quietWhenOn={quiet}
												isOff={!!track.locked}
												label={t("timeline.lockTrack")}
												title={t(track.locked ? "timeline.unlockTrack" : "timeline.lockTrack")}
												icons={{ on: SquareUnlock02Icon, off: SquareLock02Icon }}
												onClick={() => editor.timeline.toggleTrackLock({ trackId: track.id })}
											/>
											{!number && <TrackIcon track={track} />}
										</div>
										{expandedRows.length > 0 && (
											<PropertyTree rows={expandedRows} />
										)}
									</div>
								);
							})}
						</div>
					)}
				</div>
			</div>
			<div
				className="bg-background shrink-0"
				style={{
					height: hasHorizontalScrollbar ? TIMELINE_SCROLLBAR_SIZE_PX : 0,
				}}
			/>
		</div>
	);
}

function TimelineTrackRows({
	tracks,
	indexes,
	mainTrackId,
	windowStart,
	windowEnd,
	selectedElements,
	resizePins,
	expandedElementIds,
	getTrackExpansionHeight,
	zoomLevel,
	elementDrag,
	onResizeStart,
	onElementMouseDown,
	onElementClick,
	onCutPress,
	isFineTrimming,
	onTrackMouseDown,
	onTrackMouseUp,
	shouldIgnoreClick,
	isDragOver,
	dropTarget,
}: {
	tracks: TimelineTrack[];
	indexes: TrackClipIndexes;
	mainTrackId: string | null;
	windowStart: number;
	windowEnd: number;
	selectedElements: readonly ElementRef[];
	resizePins: readonly ElementRef[];
	expandedElementIds: ReadonlySet<string>;
	getTrackExpansionHeight: (trackIndex: number) => number;
	zoomLevel: number;
	elementDrag: ElementInteractionController;
	onResizeStart: React.ComponentProps<
		typeof TimelineTrackContent
	>["onResizeStart"];
	onElementMouseDown: React.ComponentProps<
		typeof TimelineTrackContent
	>["onElementMouseDown"];
	onElementClick: React.ComponentProps<
		typeof TimelineTrackContent
	>["onElementClick"];
	onCutPress: React.ComponentProps<typeof CutZones>["onPress"];
	isFineTrimming: boolean;
	onTrackMouseDown: (event: React.MouseEvent) => void;
	onTrackMouseUp: (event: React.MouseEvent) => void;
	shouldIgnoreClick: () => boolean;
	isDragOver: boolean;
	dropTarget: DropTarget | null;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const { timeline, media } = editor;
	const keyboard = useTimelineKeyboard(tracks, () => media.getAssets());
	// Where the menu was opened, and whether its check request opened a note that keeps the focus.
	const menuTime = useRef<MediaTime>(ZERO_MEDIA_TIME);
	const askedAgent = useRef(false);
	const pasteKey = useActionShortcut("paste-copied");
	// The transitions into clips, drawn on their clips' rows (not inside a compound clip, where there are none to set).
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const transitionSpans = useMemo(
		() => (scene && !isCompoundScene(scene) ? transitionSpansByTrack(scene.tracks) : null),
		[scene],
	);
	// Clips with a transition into them: their cuts show the transition, not a ⇄ to add one.
	const withTransition = useMemo(
		() => new Set([...(transitionSpans?.values() ?? [])].flat().map(({ clipId }) => clipId)),
		[transitionSpans],
	);
	// Of those, the ones whose transition can be changed: their block opens a picker.
	const pickable = useMemo(() => {
		const ids = new Set<string>();
		if (!scene || !transitionSpans) return ids;
		for (const track of [...scene.tracks.overlay, scene.tracks.main]) {
			for (const span of transitionSpans.get(track.id) ?? []) {
				const clip = track.elements.find(({ id }) => id === span.clipId);
				if (clip && canHaveTransition({ element: clip, track, sceneIsCompound: false })) ids.add(span.clipId);
			}
		}
		return ids;
	}, [scene, transitionSpans]);
	const selectedByTrack = useMemo(
		() => groupElementIds(selectedElements),
		[selectedElements],
	);
	const resizeByTrack = useMemo(
		() => groupElementIds(resizePins),
		[resizePins],
	);
	const expandedByTrack = useExpandedIdsByTrack({ tracks, expandedElementIds });
	const dragView = useElementDragView(elementDrag);
	const dragged = dragView.kind === "dragging" ? dragView : undefined;
	const fineTrimTool = useFineTrimStore((state) => state.tool);

	return (
		<div
			{...keyboard.bindings}
			className={cn("group/tracks", TOOL_CURSORS)}
			data-fine-trim-tool={fineTrimTool ?? undefined}
			data-fine-trim-drag={isFineTrimming || undefined}
		>
			{tracks.map((track, index) => (
				<ContextMenu key={track.id}>
					<TrackRowMenuTrigger>
						<div
							data-timeline-track-id={track.id}
							onContextMenu={(event) => {
								menuTime.current = timeAtClientX({ clientX: event.clientX, element: event.currentTarget, zoomLevel });
							}}
							// A long press opens the menu without a contextmenu event on some phones.
							onPointerDown={(event) => {
								if (event.pointerType !== "mouse") menuTime.current = timeAtClientX({ clientX: event.clientX, element: event.currentTarget, zoomLevel });
							}}
							className={cn(
								"group/row absolute right-0 left-0 transition-colors",
								selectedByTrack.has(track.id) && SELECTED_TRACK_ROW_CLASS,
							)}
							style={{
								zIndex: dragged?.sourceTrackIds.has(track.id)
									? TIMELINE_LAYERS.trackContent + 1
									: undefined,
								top: `${TIMELINE_CONTENT_TOP_PADDING_PX + getCumulativeHeightBefore({ tracks, trackIndex: index, getExtraHeight: getTrackExpansionHeight })}px`,
								height: `${getTrackHeight({ type: track.type }) + getTrackExpansionHeight(index)}px`,
							}}
						>
							<TimelineTrackContent
								track={track}
								index={indexes.get(track.id)!}
								focusRequest={
									keyboard.pending?.trackId === track.id
										? keyboard.pending.elementId
										: undefined
								}
								zoomLevel={zoomLevel}
								dragView={
									dragged?.sourceTrackIds.has(track.id) ? dragged : undefined
								}
								windowStart={windowStart}
								windowEnd={windowEnd}
								selectedIds={selectedByTrack.get(track.id)}
								resizeIds={resizeByTrack.get(track.id)}
								expandedIds={expandedByTrack.get(track.id) ?? EMPTY_IDS}
								onResizeStart={onResizeStart}
								onElementMouseDown={onElementMouseDown}
								onElementClick={onElementClick}
								onTrackMouseDown={onTrackMouseDown}
								onTrackMouseUp={onTrackMouseUp}
								shouldIgnoreClick={shouldIgnoreClick}
								targetElementId={
									isDragOver && !dropTarget?.atCut && dropTarget?.targetElement?.trackId === track.id
										? dropTarget.targetElement.elementId
										: null
								}
							/>
							<CutZones
								track={track}
								zoomLevel={zoomLevel}
								selectedIds={selectedByTrack.get(track.id)}
								windowStart={windowStart}
								windowEnd={windowEnd}
								onPress={onCutPress}
								onClipPress={onElementMouseDown}
							/>
							{dragged?.dropTarget?.atCut && dragged.dropTarget.trackIndex === index && (
								// The cut a clip moved within Main goes in at.
								<span
									aria-hidden="true"
									data-main-insert
									className="bg-primary pointer-events-none absolute top-0 w-1 -translate-x-1/2 rounded-full"
									style={{
										left: `${timelineTimeToPixels({ time: dragged.dropTarget.xPosition, zoomLevel })}px`,
										height: `${getTrackHeight({ type: track.type })}px`,
										zIndex: TIMELINE_LAYERS.dragLine,
									}}
								/>
							)}
							{isDragOver && dropTarget?.atCut && dropTarget.targetElement?.trackId === track.id && (
								// The cut a dragged transition lands on.
								<span
									aria-hidden="true"
									data-cut-drop
									className="border-primary bg-primary/40 pointer-events-none absolute top-0 w-6 -translate-x-1/2 rounded-sm border-x-2"
									style={{
										left: `${timelineTimeToPixels({ time: dropTarget.xPosition, zoomLevel })}px`,
										height: `${getTrackHeight({ type: track.type })}px`,
										zIndex: TIMELINE_LAYERS.dragLine,
									}}
								/>
							)}
							<FineTrimMarks trackId={track.id} zoomLevel={zoomLevel} height={getTrackHeight({ type: track.type })} />
							{transitionSpans?.get(track.id) && (
								<TransitionSpans spans={transitionSpans.get(track.id)!} zoomLevel={zoomLevel} editable={!track.locked} pickable={pickable} />
							)}
							{transitionSpans && (
								<CutTransitionButtons
									track={track}
									withTransition={withTransition}
									zoomLevel={zoomLevel}
									selectedIds={selectedByTrack.get(track.id)}
									windowStart={windowStart}
									windowEnd={windowEnd}
								/>
							)}
							{transitionSpans && <RequestedTransitionPicker track={track} zoomLevel={zoomLevel} />}
						</div>
					</TrackRowMenuTrigger>
					<ContextMenuContent
						className="w-48"
						onCloseAutoFocus={(event) => {
							if (askedAgent.current) event.preventDefault();
							askedAgent.current = false;
						}}
					>
						<ContextMenuItem
							icon={<HugeiconsIcon icon={TaskAdd02Icon} />}
							onClick={(event: React.MouseEvent) => {
								event.stopPropagation();
								invokeAction("paste-copied");
							}}
							textRight={pasteKey}
						>
							{t("timeline.pasteElements")}
						</ContextMenuItem>
						<GapMenuItems track={track} menuTime={menuTime} />
						<ContextMenuItem
							icon={<HugeiconsIcon icon={AiSearchIcon} />}
							onClick={(event: React.MouseEvent) => {
								event.stopPropagation();
								askedAgent.current = true;
								requestAgentCheck({ editor, time: menuTime.current, note: t("bookmark.agentCheckNote") });
							}}
						>
							{t("timeline.askAgentCheck")}
						</ContextMenuItem>
						{canTrackHaveAudio(track) && (
							<ContextMenuItem
								icon={<HugeiconsIcon icon={VolumeHighIcon} />}
								onClick={(event: React.MouseEvent) => {
									event.stopPropagation();
									timeline.toggleTrackMute({ trackId: track.id });
								}}
							>
								{track.muted ? t("timeline.unmuteTrack") : t("timeline.muteTrack")}
							</ContextMenuItem>
						)}
						{canTrackHaveAudio(track) && !hasOnlyPictures(track) && (
							<ContextMenuItem
								data-track-sound-menu
								icon={<HugeiconsIcon icon={SlidersVerticalIcon} />}
								onClick={(event: React.MouseEvent) => {
									event.stopPropagation();
									openTrackSound(editor, track.id);
								}}
							>
								{t("trackSound.menu")}
							</ContextMenuItem>
						)}
						{hasTimedWords(track) && <WordSnappingItem />}
						{canTrackBeHidden(track) && (
							<ContextMenuItem
								icon={<HugeiconsIcon icon={ViewIcon} />}
								onClick={(event: React.MouseEvent) => {
									event.stopPropagation();
									timeline.toggleTrackVisibility({ trackId: track.id });
								}}
							>
								{track.hidden ? t("timeline.showTrack") : t("timeline.hideTrack")}
							</ContextMenuItem>
						)}
						{/* The row's lock toggle is hover-only while the track is unlocked (hidden on touch), so a touch screen locks a track here. */}
						<ContextMenuItem
							data-track-lock
							icon={<HugeiconsIcon icon={track.locked ? SquareUnlock02Icon : SquareLock02Icon} />}
							onClick={(event: React.MouseEvent) => {
								event.stopPropagation();
								timeline.toggleTrackLock({ trackId: track.id });
							}}
						>
							{track.locked ? t("timeline.unlockTrack") : t("timeline.lockTrack")}
						</ContextMenuItem>
						{track.id !== mainTrackId && (
							<ContextMenuItem
								// Its locked clips would go with it: unlock them first.
								disabled={lockedClipCount(track) > 0}
								icon={<HugeiconsIcon icon={Delete02Icon} />}
								onClick={(event: React.MouseEvent) => {
									event.stopPropagation();
									timeline.removeTrack({ trackId: track.id });
								}}
								variant="destructive"
							>
								{t("timeline.deleteTrack")}
							</ContextMenuItem>
						)}
					</ContextMenuContent>
				</ContextMenu>
			))}
		</div>
	);
}

/**
 * Nothing on the timeline yet: what to do next (#1737). Hidden while something is dragged over it or a
 * dropped file is still importing, and drops and clicks go through to the tracks below.
 */
export function EmptyTimelineHint({ tracks, hidden, top }: { tracks: TimelineTrack[]; hidden: boolean; top: number }) {
	const { t } = useI18n();
	if (hidden || tracks.some((track) => track.elements.length > 0)) return null;
	return (
		<p
			data-timeline-empty
			className="text-muted-foreground pointer-events-none absolute inset-x-0 z-10 px-4 text-center text-sm text-balance"
			style={{ top }}
		>
			{t("timeline.emptyHint")}
		</p>
	);
}

/**
 * Close gap, for the gap where the row's menu was opened, and Close all gaps on the row (#1722). Mounted as
 * the menu opens, so it reads where that was.
 */
export function GapMenuItems({ track, menuTime }: { track: TimelineTrack; menuTime: { readonly current: MediaTime } }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [time] = useState(() => menuTime.current);
	const gaps = useMemo(() => trackGaps(track), [track]);
	if (gaps.length === 0) return null;
	const here = gaps.find((gap) => gap.from <= time && time < gap.to);
	return (
		<>
			{here && (
				<ContextMenuItem
					data-close-gap
					disabled={track.locked}
					icon={<HugeiconsIcon icon={ArrowShrinkIcon} />}
					onClick={(event: React.MouseEvent) => {
						event.stopPropagation();
						// Read again as it is clicked: the track may have changed since the menu opened.
						closeGapAt(editor, { trackId: track.id, time });
					}}
				>
					{t("timeline.closeGap")}
				</ContextMenuItem>
			)}
			<ContextMenuItem
				data-close-all-gaps
				disabled={track.locked}
				icon={<HugeiconsIcon icon={ArrowShrinkIcon} />}
				onClick={(event: React.MouseEvent) => {
					event.stopPropagation();
					closeAllGaps(editor, { trackId: track.id });
				}}
			>
				{t("timeline.closeAllGaps")}
			</ContextMenuItem>
		</>
	);
}

/** The switch for snapping to the words of captions, in the menu of a row that has them. */
function WordSnappingItem() {
	const { t } = useI18n();
	const on = useTimelineStore((state) => state.wordSnappingEnabled);
	return (
		<ContextMenuItem
			data-word-snapping
			icon={<HugeiconsIcon icon={MagnetIcon} />}
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				useTimelineStore.getState().toggleWordSnapping();
			}}
		>
			{t(on ? "timeline.wordSnappingOff" : "timeline.wordSnappingOn")}
		</ContextMenuItem>
	);
}

/** Where a dragged clip would land: it follows the drag without re-rendering the timeline. */
function ElementDropLine({
	elementDrag,
	...props
}: { elementDrag: ElementInteractionController } & Omit<React.ComponentProps<typeof DragLine>, "dropTarget" | "isVisible">) {
	const view = useElementDragView(elementDrag);
	const dragging = view.kind === "dragging";
	// A clip moved within Main goes in at a cut: its row shows that cut instead (main-insert.ts).
	return <DragLine {...props} dropTarget={dragging ? view.dropTarget : null} isVisible={dragging && !view.dropTarget?.atCut} />;
}

function TimelineGutter({
	onMouseDown,
	onClick,
}: {
	onMouseDown: (event: React.MouseEvent) => void;
	onClick: (event: React.MouseEvent) => void;
}) {
	return (
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- spatial gesture surface (empty space below tracks); clicks here clear selection. Keyboard control is global timeline shortcuts.
		<div className="flex-1" onMouseDown={onMouseDown} onClick={onClick} />
	);
}

function TrackIcon({ track }: { track: TimelineTrack }) {
	return <>{TRACK_ICONS[track.type]}</>;
}

/**
 * A track's name in the track header: double-click (or Enter) to rename it, as one Undo step.
 * Escape keeps the old name; an empty name is not taken.
 */
export function TrackName({ name: stored, onRename }: { name: string; onRename: (name: string) => void }) {
	const { t } = useI18n();
	const name = shownTrackName(stored, t);
	const [editing, setEditing] = useState<string | null>(null);
	if (editing !== null) {
		const finish = (keep: boolean) => {
			// The shown name kept as it is leaves the saved one alone (the main track's default stays "Main Track").
			if (keep && editing.trim() && editing.trim() !== name) onRename(editing);
			setEditing(null);
		};
		return (
			<input
				autoFocus
				aria-label={t("timeline.trackName")}
				className="bg-background border-input min-w-0 flex-1 rounded-sm border px-1 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
				value={editing}
				maxLength={60}
				onChange={(event) => setEditing(event.target.value)}
				onKeyDown={(event) => {
					event.stopPropagation();
					if (event.key === "Enter") finish(true);
					else if (event.key === "Escape") finish(false);
				}}
				onBlur={() => finish(true)}
			/>
		);
	}
	return (
		<button
			type="button"
			title={`${name} · ${t("timeline.renameTrackHint")}`}
			aria-label={t("timeline.renameTrack", { name })}
			className="text-muted-foreground hover:text-foreground min-w-0 flex-1 truncate rounded-sm text-left text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
			onDoubleClick={() => setEditing(name)}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === "F2") {
					event.preventDefault();
					setEditing(name);
				}
			}}
		>
			{name}
		</button>
	);
}

export function TrackToggleIcon({
	isOff,
	icons,
	label,
	title,
	onClick,
	quietWhenOn = false,
}: {
	/** Shown only on hover or keyboard focus of the track row while on; always shown while off (muted, hidden, locked). */
	quietWhenOn?: boolean;
	isOff: boolean;
	icons: {
		on: IconSvgElement;
		off: IconSvgElement;
	};
	/** What the toggle does when pressed (Mute track); the name stays the same in both states. */
	label: string;
	/** The tooltip: what a click does now (Unmute track). */
	title: string;
	onClick: () => void;
}) {
	// A real button: named for screen readers, reachable by keyboard, and a hit area larger than the icon.
	return (
		<button
			type="button"
			aria-label={label}
			aria-pressed={isOff}
			title={title}
			className={cn(
				"relative flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-none before:absolute before:-inset-1 before:content-[''] focus-visible:ring-2 focus-visible:ring-ring",
				// No hover on a touch screen: a quiet toggle leaves its room to the name (the track's menu has it).
				quietWhenOn && !isOff && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden",
			)}
			onClick={onClick}
		>
			<HugeiconsIcon
				icon={isOff ? icons.off : icons.on}
				className={isOff ? "text-destructive size-4" : "text-muted-foreground size-4"}
			/>
		</button>
	);
}

function PropertyTree({ rows }: { rows: ExpandedRow[] }) {
	const { t } = useI18n();
	return (
		<div className="flex flex-col overflow-hidden">
			{rows.map((row) => (
				<div
					key={row.propertyPath}
					className={cn("flex shrink-0 items-center px-3 bg-muted/50")}
					style={{ height: `${KEYFRAME_LANE_HEIGHT_PX}px` }}
				>
					<span className="text-muted-foreground truncate text-xs leading-none">
						{rowLabel(row, t)}
					</span>
				</div>
			))}
		</div>
	);
}
