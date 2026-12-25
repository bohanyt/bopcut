"use client";

import { useI18n } from "@/i18n/provider";
import { clipNameBar, clipsAsBars, clipShowsLength, type EditorStyle, trimsAnyClipEdge } from "@/editor/editor-style";
import { audioTrackOf } from "@/media/audio-track";
import {
	createContext,
	memo,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useEditor } from "@/editor/use-editor";
import { shownBeats } from "@/media/beats";
import { heardMediaId } from "@/timeline/clip-beats";
import { BeatMarks } from "./beat-marks";
import { useVisibleThumbnail } from "@/media/use-visible-thumbnail";
import { AudioWaveform, WAVEFORM_GAIN_SAMPLE_COUNT } from "./audio-waveform";
import { AudioVolumeLine } from "./audio-volume-line";
import {
	useKeyframeDrag,
	type KeyframeDragState,
} from "@/timeline/hooks/element/use-keyframe-drag";
import { getSelectedKeyframeId, useKeyframeSelection } from "@/timeline/hooks/element/use-keyframe-selection";
import { KeyframeMenuItems } from "./keyframe-menu";
import { useKeyframeBoxSelect } from "@/timeline/hooks/element/use-keyframe-box-select";
import { ownKeyframes } from "@/timeline/follow-toast";
import { SelectionBox } from "@/selection/selection-box";
import { getElementKeyframes } from "@/animation";
import { fitPresetSpans, readPresetSettings } from "@/animation/presets";
import {
	canElementBeHidden,
	hasElementEffects,
	hasMediaId,
	timelineTimeToPixels,
	timelineTimeToSnappedPixels,
} from "@/timeline";
import { drawnStyle, getTrackHeight } from "./track-layout";
import {
	getTimelineElementClassName,
	TIMELINE_COMPOUND_THEME,
	waveformColor,
} from "./theme";
import { isCompoundElement } from "@/timeline/compound";
import { rendererDevice } from "@/services/renderer/renderer-device";
import {
	COMPOUND_THUMBNAIL_COUNT,
	getCompoundThumbnailCache,
	getCompoundThumbnailKey,
	renderCompoundThumbnails,
} from "@/timeline/compound-thumbnails";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import type { SelectionBoxBounds } from "@/selection/types";
import type {
	TimelineElement as TimelineElementType,
	TimelineTrack,
	VideoElement,
	ImageElement,
	AudioElement,
	CompoundElement,
	TScene,
} from "@/timeline";
import { isDrawnFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import type { Stretch } from "@/media/filmstrip";
import { buildWaveformGainSamples, isElementSilent } from "@/timeline/audio-state";
import { getTimelinePixelsPerSecond } from "@/timeline";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { formatMediaTimecode, type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { shortcutOf } from "@/actions/shortcut-label";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { resolveStickerId } from "@/stickers";
import { buildGraphicPreviewUrl } from "@/graphics";
import Image from "next/image";
import {
	KeyframeIcon,
	MagicWand05Icon,
	Layers01Icon,
	SquareLock02Icon,
	GroupItemsIcon,
	Link04Icon,
	ThreeDViewIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo, type ReactNode } from "react";
import { type CutWarning, cutWarnings } from "@/timeline/word-cuts";
import type { SourceWord } from "@/media/words";
import { reviewHeldIds } from "@/timeline/bookmarks/review";
import { lostStretches } from "@/attach/point-path";
import { clipLabel, followedClip } from "@/attach/targets";
import { useShotSplitPreview, type ShotCutMark } from "./shot-split-dialog";
import { useTightenPausesPreview } from "@/editing/components/tighten-pauses-dialog";
import { angleOf } from "@/multicam/angles";
import { PieceMarks } from "@/multicam/components/piece-marks";
import { useMulticamScene } from "@/multicam/components/use-multicam-scene";
import { type TakeWordsStatus, useTakeWordsStatus } from "@/recording/take-words";
import { ClipMenu } from "./clip-menu";
import { useTimelineMediaAsset } from "./use-timeline-media-asset";
import { SCENE_CLIP_ICONS, useIs3dScene } from "./scene3d-tools";
import type { SelectedKeyframeRef, ElementKeyframe } from "@/animation/types";
import { cn } from "@/utils/ui";
import { isKeyForFocusedControl } from "@/utils/browser";
import { nudgeTrimEdge, releaseTrimNudge } from "@/timeline/trim-nudge";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { useTimelineStore } from "@/timeline/timeline-store";
import { selectClipOnMenuOpen } from "@/timeline/clip-menu-selection";
import { isTransitionPart, transitionPartType } from "@/timeline/transition-link";
import { CLIP_NAME_BAR_PX, KEYFRAME_LANE_HEIGHT_PX, VIDEO_WAVEFORM_STRIP_PX } from "./layout";
import { LaneCurve } from "./lane-curve";
import { showsVideoWaveform } from "./video-waveform";
import { ClipFilmstrip, TILE_ASPECT_RATIO, tileAspectRatio } from "./clip-filmstrip";
import {
	getElementExpandedRows,
	getExpandedRows,
	getExpansionHeight,
	type ExpandedRow,
	rowLabel,
} from "./expanded-layout";

const KEYFRAME_INDICATOR_MIN_WIDTH_PX = 40;
/**
 * Keyframe marks closer than this on screen overlap: they show as one mark that holds them all,
 * so a dense track (face follow keys 10 times a second) mounts about one mark per 8 px of clip
 * instead of one per key. Zooming in parts them again.
 */
export const KEYFRAME_MIN_GAP_PX = 8;
const ELEMENT_RING_WIDTH_PX = 1.5;
/** Diagonal stripes over a transition part (static: nothing moves on the timeline). */
const TRANSITION_PART_STRIPES = "repeating-linear-gradient(135deg, rgba(255,255,255,0.22) 0 4px, transparent 4px 9px)";
const TRANSITION_PART_LABELS = {
	flash: "transitionMenu.flash",
	dip: "transitionMenu.dip",
	crossfade: "transitionMenu.crossfade",
	blur: "transitionMenu.blur",
	"slide-left": "transitionMenu.slideLeft",
	"slide-right": "transitionMenu.slideRight",
	"slide-up": "transitionMenu.slideUp",
	"slide-down": "transitionMenu.slideDown",
	whip: "transitionMenu.whip",
	"zoom-in": "transitionMenu.zoomIn",
	"zoom-out": "transitionMenu.zoomOut",
	spin: "transitionMenu.spin",
	wipe: "transitionMenu.wipe",
	circle: "transitionMenu.circle",
	"cross-zoom": "transitionMenu.crossZoom",
	glitch: "transitionMenu.glitch",
	"film-burn": "transitionMenu.filmBurn",
	warp: "transitionMenu.warp",
	pixelize: "transitionMenu.pixelize",
	ripple: "transitionMenu.ripple",
	burn: "transitionMenu.burn",
	cube: "transitionMenu.cube",
} as const;

/** A transition part's name on the timeline: "Transition · Crossfade", or just "Transition" when its kind is unknown. */
export function transitionPartLabel({ element, t }: { element: TimelineElementType; t: ReturnType<typeof useI18n>["t"] }): string {
	const type = transitionPartType(element);
	return type ? t("timeline.transitionPart", { type: t(TRANSITION_PART_LABELS[type]) }) : t("timeline.transitionPartPlain");
}

const PixelsPerSecondContext = createContext<number | null>(null);
const ClipLeftContext = createContext(0);

type KeyframeContextMenuHandler = (params: { event: React.SyntheticEvent; keyframes: SelectedKeyframeRef[] }) => void;

/** Right-clicks and presses that began on a keyframe mark: the clip's menu shows that mark's menu for them. */
const keyframeMenuEvents = new WeakSet<Event>();

interface KeyframeIndicator {
	time: MediaTime;
	offsetPx: number;
	keyframes: SelectedKeyframeRef[];
}

/** Marks sorted by time, with each one closer than KEYFRAME_MIN_GAP_PX to the last shown merged into it. */
export function mergeOverlappingIndicators(indicators: readonly KeyframeIndicator[]): KeyframeIndicator[] {
	const merged: KeyframeIndicator[] = [];
	for (const indicator of indicators) {
		const last = merged.at(-1);
		if (last && indicator.offsetPx - last.offsetPx < KEYFRAME_MIN_GAP_PX) {
			last.keyframes.push(...indicator.keyframes);
			continue;
		}
		merged.push({ ...indicator, keyframes: [...indicator.keyframes] });
	}
	return merged;
}

export function buildKeyframeIndicator({
	keyframe,
	trackId,
	elementId,
	displayedStartTime,
	zoomLevel,
	elementLeft,
}: {
	keyframe: ElementKeyframe;
	trackId: string;
	elementId: string;
	displayedStartTime: MediaTime;
	zoomLevel: number;
	elementLeft: number;
}): {
	time: MediaTime;
	offsetPx: number;
	keyframeRef: SelectedKeyframeRef;
} {
	const keyframeRef = {
		trackId,
		elementId,
		propertyPath: keyframe.propertyPath,
		keyframeId: keyframe.id,
	};
	const keyframeLeft = timelineTimeToSnappedPixels({
		time: displayedStartTime + keyframe.time,
		zoomLevel,
	});
	return {
		time: keyframe.time,
		offsetPx: keyframeLeft - elementLeft,
		keyframeRef,
	};
}

export function getKeyframeIndicators({
	keyframes,
	trackId,
	elementId,
	displayedStartTime,
	zoomLevel,
	elementLeft,
	elementWidth,
}: {
	keyframes: ElementKeyframe[];
	trackId: string;
	elementId: string;
	displayedStartTime: MediaTime;
	zoomLevel: number;
	elementLeft: number;
	elementWidth: number;
}): KeyframeIndicator[] {
	if (elementWidth < KEYFRAME_INDICATOR_MIN_WIDTH_PX) {
		return [];
	}

	const keyframesByTime = new Map<MediaTime, KeyframeIndicator>();
	for (const keyframe of keyframes) {
		const indicator = buildKeyframeIndicator({
			keyframe,
			trackId,
			elementId,
			displayedStartTime,
			zoomLevel,
			elementLeft,
		});
		const existingIndicator = keyframesByTime.get(indicator.time);
		if (!existingIndicator) {
			keyframesByTime.set(indicator.time, {
				time: indicator.time,
				offsetPx: indicator.offsetPx,
				keyframes: [indicator.keyframeRef],
			});
			continue;
		}

		existingIndicator.keyframes.push(indicator.keyframeRef);
	}

	return mergeOverlappingIndicators([...keyframesByTime.values()].sort((a, b) => a.time - b.time));
}

type ClipTrack = Pick<TimelineTrack, "id" | "type" | "locked"> & { hidden?: boolean };

/**
 * A clip is drawn dimmed while the preview leaves it out (the clip or its whole track is hidden), and while
 * it is the target of a drop.
 */
export function isClipDimmed({ element, track, isDropTarget = false }: {
	element: TimelineElementType;
	track: ClipTrack;
	isDropTarget?: boolean;
}): boolean {
	return (canElementBeHidden(element) && !!element.hidden) || !!track.hidden || isDropTarget;
}

interface TimelineElementProps {
	element: TimelineElementType;
	displayElement: TimelineElementType;
	track: ClipTrack;
	zoomLevel: number;
	isSelected: boolean;
	isExpanded: boolean;
	onResizeStart: (params: {
		event: React.MouseEvent;
		element: TimelineElementType;
		side: "left" | "right";
	}) => void;
	onElementMouseDown: (params: {
		event: React.MouseEvent;
		element: TimelineElementType;
	}) => void;
	onElementClick: (params: {
		event: React.MouseEvent;
		element: TimelineElementType;
	}) => void;
	onFocusChange: (id: string | null) => void;
	onMenuChange: (id: string, open: boolean) => void;
	draggedStartTime?: MediaTime;
	dragOffsetY: number;
	isDropTarget?: boolean;
}

/** A clip narrower than this has no room for its keyframe-lanes button (the menu and U still work). */
const KEYFRAME_TOGGLE_MIN_WIDTH_PX = 28;

export const TimelineElement = memo(function TimelineElement({
	element,
	displayElement,
	track,
	zoomLevel,
	isSelected,
	isExpanded,
	onResizeStart,
	onElementMouseDown,
	onElementClick,
	onFocusChange,
	onMenuChange,
	draggedStartTime,
	dragOffsetY,
	isDropTarget = false,
}: TimelineElementProps) {
	const { t, style } = useI18n();
	const editor = useEditor();
	const toggleElementExpanded = useTimelineStore((s) => s.toggleElementExpanded);
	const offline = useMediaOffline(element);
	const held = useReviewHeld(element.id);
	// The note a check request opens, or the graph editor, keeps the focus when the menu closes.
	const keepFocusOnClose = useRef(false);
	// The keyframes a right-click on a keyframe mark opened the menu for; null for the clip's own menu.
	const [keyframeMenu, setKeyframeMenu] = useState<SelectedKeyframeRef[] | null>(null);
	// Whether the menu about to open is a keyframe mark's, read when it opens (the state above is not drawn yet then).
	// Set where a mark's menu starts: its contextmenu event, and on touch its press. Cleared by a contextmenu or a touch
	// press elsewhere on the clip, which come before the clip's menu opens.
	const keyframeMenuPressed = useRef(false);
	const openKeyframeMenu = useCallback<KeyframeContextMenuHandler>(({ event, keyframes }) => {
		keyframeMenuEvents.add(event.nativeEvent);
		keyframeMenuPressed.current = true;
		// The selection when the mark is part of it, as for clips; else the mark, which becomes the selection.
		const selected = editor.selection.getSelectedKeyframes();
		const selectedIds = new Set(selected.map((keyframe) => getSelectedKeyframeId({ keyframe })));
		if (keyframes.some((keyframe) => selectedIds.has(getSelectedKeyframeId({ keyframe })))) {
			setKeyframeMenu(selected);
			return;
		}
		const { own } = ownKeyframes(element, keyframes);
		editor.selection.setSelectedKeyframes({ keyframes: own, anchorKeyframe: own[0] ?? null });
		setKeyframeMenu(keyframes);
	}, [editor, element]);
	const displayedStartTime = draggedStartTime ?? displayElement.startTime;
	const elementWidth = timelineTimeToPixels({
		time: displayElement.duration,
		zoomLevel,
	});
	const timelinePixelsPerSecond = getTimelinePixelsPerSecond({ zoomLevel });
	const elementLeft = timelineTimeToSnappedPixels({
		time: displayedStartTime,
		zoomLevel,
	});
	const baseTrackHeight = getTrackHeight({ type: track.type });
	const elementKeyframes = useMemo(
		() => getElementKeyframes({ animations: displayElement.animations, duration: displayElement.duration }),
		[displayElement.animations, displayElement.duration],
	);
	const hasLanes = useMemo(() => getExpandedRows({ animations: displayElement.animations }).length > 0, [displayElement.animations]);

	// A grouped clip says how to ungroup it with the key set now (only grouped clips read the keys).
	const ungroupKey = useKeybindingsStore((state) =>
		element.groupId ? shortcutOf({ keybindings: state.keybindings, action: "ungroup-selected" }) : "");
	const groupedLabel = element.groupId
		? ungroupKey ? t("timeline.groupedWithKey", { key: ungroupKey }) : t("timeline.grouped")
		: undefined;
	const followed = useFollowedName(element);
	const attachedLabel = followed === null ? undefined : t("attach.toClip", { name: followed });
	const clipTitle = [offline ? t("timeline.mediaOfflineHint") : undefined, held ? t(held === "clip" ? "timeline.heldForReview" : "timeline.heldForReviewInside") : undefined, groupedLabel, attachedLabel].filter(Boolean).join("\n") || undefined;
	const renderContent = (
		expandedContent: ReactNode,
		expansionHeight: number,
		indicators?: ReactNode,
	) => (
		<div
			className="absolute top-0 select-none"
			data-timeline-element-id={element.id}
			title={clipTitle}
			style={{
				left: `${elementLeft}px`,
				width: `${elementWidth}px`,
				height:
					expansionHeight > 0
						? `${baseTrackHeight + expansionHeight}px`
						: "100%",
				transform:
					draggedStartTime !== undefined
						? `translate3d(0, ${dragOffsetY}px, 0)`
						: undefined,
			}}
			onFocus={() => onFocusChange(element.id)}
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget))
					onFocusChange(null);
			}}
			// A right-click or a finger's press outside the keyframe marks opens the clip's menu.
			onContextMenu={(event) => {
				if (keyframeMenuEvents.has(event.nativeEvent)) return;
				keyframeMenuPressed.current = false;
				setKeyframeMenu(null);
			}}
			onPointerDown={(event) => {
				if (event.pointerType === "mouse" || keyframeMenuEvents.has(event.nativeEvent)) return;
				keyframeMenuPressed.current = false;
				setKeyframeMenu(null);
			}}
		>
			{groupedLabel ? <GroupMark label={groupedLabel} locked={!!(element.locked || track.locked)} /> : null}
			{attachedLabel ? <AttachedMark label={attachedLabel} locked={!!(element.locked || track.locked)} grouped={!!element.groupId} /> : null}
			{hasLanes && elementWidth >= KEYFRAME_TOGGLE_MIN_WIDTH_PX ? (
				// The keyframe lanes for touch and keyboard too (the menu needs a right click, U a selection).
				<button
					type="button"
					data-keyframe-lanes={isExpanded ? "open" : "closed"}
					aria-expanded={isExpanded}
					aria-label={t(isExpanded ? "timeline.collapseKeyframes" : "timeline.expandKeyframes")}
					title={t(isExpanded ? "timeline.collapseKeyframes" : "timeline.expandKeyframes")}
					className={cn(
						"absolute top-0.5 z-20 flex size-4 items-center justify-center rounded-sm bg-black/40 text-white hover:bg-black/60",
						"focus-visible:ring-primary focus-visible:ring-1 focus-visible:outline-none pointer-coarse:size-8",
						isExpanded && "bg-primary/80 hover:bg-primary",
						cornerSlots({ locked: !!(element.locked || track.locked), grouped: !!element.groupId, attached: attachedLabel !== undefined }).keyframeToggle,
					)}
					// Pressing it never starts a clip drag or a box selection.
					onPointerDown={(event) => event.stopPropagation()}
					onMouseDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						event.stopPropagation();
						toggleElementExpanded(element.id);
					}}
				>
					<HugeiconsIcon icon={KeyframeIcon} className="size-2.5" />
				</button>
			) : null}
			{element.locked || track.locked ? (
				<span
					className="pointer-events-none absolute right-1 top-1 z-10 text-[10px] leading-none"
					data-locked
					title={t("timeline.locked")}
					aria-label={t("timeline.locked")}
					role="img"
				>
					<HugeiconsIcon icon={SquareLock02Icon} className="size-3 text-white drop-shadow" />
				</span>
			) : null}
			{isSelected && element.humanFields?.length ? (
				<span
					className="pointer-events-none absolute right-1 bottom-1 z-10 size-1.5 rounded-full bg-primary"
					title={t("timeline.humanFieldsProtected")}
					aria-label={t("timeline.humanFieldsProtected")}
					role="img"
				/>
			) : null}
			<ElementInner
				element={element}
				displayElement={displayElement}
				track={track}
				isSelected={isSelected}
				isExpanded={expansionHeight > 0}
				baseTrackHeight={baseTrackHeight}
				expandedContent={expandedContent}
				onElementClick={onElementClick}
				onElementMouseDown={onElementMouseDown}
				isDropTarget={isDropTarget}
			/>
			{offline ? <OfflineMark width={elementWidth} height={baseTrackHeight} dimmed={isClipDimmed({ element: displayElement, track, isDropTarget })} /> : null}
			{held ? <ReviewHeldMark height={baseTrackHeight} dimmed={isClipDimmed({ element: displayElement, track, isDropTarget })} /> : null}
			{indicators}
			{!isSelected && trimsAnyClipEdge(style) && !(element.locked || track.locked) && elementWidth >= EDGE_TRIM_MIN_WIDTH_PX && (
				// Premiere Pro, After Effects, DaVinci Resolve and Filmora trim any clip at its edge with a mouse, selected or not.
				// Inside the clip's own edges: at a cut, the selected neighbour's handle keeps its side of the seam.
				<div className="pointer-events-none absolute inset-x-0 top-0 bottom-0 pointer-coarse:hidden">
					<EdgeTrimZone side="left" element={element} height={baseTrackHeight} onResizeStart={onResizeStart} onElementClick={onElementClick} onElementMouseDown={onElementMouseDown} />
					<EdgeTrimZone side="right" element={element} height={baseTrackHeight} onResizeStart={onResizeStart} onElementClick={onElementClick} onElementMouseDown={onElementMouseDown} />
				</div>
			)}
			{isSelected && (
				// After the keyframe marks, so a key at the clip's start or end (a trim leaves one there) does not
				// take the drag meant for the edge; without a layer of its own, a neighbouring clip keeps its edge.
				<div
					className="pointer-events-none absolute top-0 bottom-0"
					style={{ left: `${ELEMENT_RING_WIDTH_PX}px`, right: `${ELEMENT_RING_WIDTH_PX}px` }}
				>
					<ResizeHandle side="left" element={element} height={baseTrackHeight} locked={!!(element.locked || track.locked)} onResizeStart={onResizeStart} />
					<ResizeHandle side="right" element={element} height={baseTrackHeight} locked={!!(element.locked || track.locked)} onResizeStart={onResizeStart} />
				</div>
			)}
		</div>
	);

	return (
		<PixelsPerSecondContext.Provider value={timelinePixelsPerSecond}>
			<ClipLeftContext.Provider value={elementLeft}>
				<ContextMenu
					onOpenChange={(open) => {
						// A finger's long press opens the menu without selecting the clip; its items act on the selection.
						selectClipOnMenuOpen({
							open,
							forKeyframes: keyframeMenuPressed.current,
							selection: editor.selection,
							ref: { trackId: track.id, elementId: element.id },
						});
						onMenuChange(element.id, open);
					}}
				>
					{hasLanes ? (
						<TimelineElementKeyframes
							element={element}
							displayElement={displayElement}
							elementKeyframes={elementKeyframes}
							trackId={track.id}
							zoomLevel={zoomLevel}
							displayedStartTime={displayedStartTime}
							elementLeft={elementLeft}
							elementWidth={elementWidth}
							baseTrackHeight={baseTrackHeight}
							isExpanded={isExpanded}
							isSelected={isSelected}
							renderContent={renderContent}
							onKeyframeContextMenu={openKeyframeMenu}
						/>
					) : (
						<ContextMenuTrigger asChild>
							{renderContent(null, 0)}
						</ContextMenuTrigger>
					)}
					<ContextMenuContent
						className="w-64"
						onCloseAutoFocus={(event) => {
							if (keepFocusOnClose.current) event.preventDefault();
							keepFocusOnClose.current = false;
						}}
					>
						{keyframeMenu ? (
							<KeyframeMenuItems
								keyframes={keyframeMenu}
								onFocusElsewhere={() => { keepFocusOnClose.current = true; }}
							/>
						) : (
							<ClipMenu
								element={element}
								track={track}
								hasLanes={hasLanes}
								isExpanded={isExpanded}
								offline={offline}
								onFocusElsewhere={() => { keepFocusOnClose.current = true; }}
							/>
						)}
					</ContextMenuContent>
				</ContextMenu>
			</ClipLeftContext.Provider>
		</PixelsPerSecondContext.Provider>
	);
});

function TimelineElementKeyframes({
	element,
	displayElement,
	elementKeyframes,
	trackId,
	zoomLevel,
	displayedStartTime,
	elementLeft,
	elementWidth,
	baseTrackHeight,
	isExpanded,
	isSelected,
	renderContent,
	onKeyframeContextMenu,
}: {
	element: TimelineElementType;
	/** The clip as shown now (a trim being dragged keeps the keys on the footage). */
	displayElement: TimelineElementType;
	onKeyframeContextMenu: KeyframeContextMenuHandler;
	elementKeyframes: ElementKeyframe[];
	trackId: string;
	zoomLevel: number;
	displayedStartTime: MediaTime;
	elementLeft: number;
	elementWidth: number;
	baseTrackHeight: number;
	isExpanded: boolean;
	isSelected: boolean;
	renderContent: (
		expandedContent: ReactNode,
		expansionHeight: number,
		indicators: ReactNode,
	) => React.ReactElement;
}) {
	const keyframeIndicators = isSelected
		? getKeyframeIndicators({
				keyframes: elementKeyframes,
				trackId: trackId,
				elementId: element.id,
				displayedStartTime,
				zoomLevel,
				elementLeft,
				elementWidth,
			})
		: [];

	const {
		keyframeDragState,
		handleKeyframeMouseDown,
		handleKeyframeClick,
		getVisualOffsetPx,
	} = useKeyframeDrag({ zoomLevel, element, displayedStartTime });

	const expandedRows = useMemo(
		() =>
			isExpanded ? getElementExpandedRows({ element }) : [],
		[isExpanded, element],
	);

	// Those that come from a clip this one follows are not selected here.
	const selectable = useMemo(() => ownKeyframes(element, elementKeyframes).own, [element, elementKeyframes]);

	const {
		containerRef: expandedLanesRef,
		selectionBox: keyframeSelectionBox,
		isBoxSelecting: isKeyframeBoxSelecting,
		handleExpandedAreaMouseDown,
		handleExpandedAreaClick,
	} = useKeyframeBoxSelect({
		trackId: trackId,
		elementId: element.id,
		rows: expandedRows,
		keyframes: selectable,
		displayedStartTime,
		zoomLevel,
		elementLeft,
	});

	const expandedContent =
		isExpanded && expandedRows.length > 0 ? (
			<ExpandedKeyframeLanes
				element={displayElement}
				width={elementWidth}
				rows={expandedRows}
				keyframes={elementKeyframes}
				trackId={trackId}
				displayedStartTime={displayedStartTime}
				zoomLevel={zoomLevel}
				elementLeft={elementLeft}
				keyframeDragState={keyframeDragState}
				onKeyframeMouseDown={handleKeyframeMouseDown}
				onKeyframeClick={handleKeyframeClick}
				onKeyframeContextMenu={onKeyframeContextMenu}
				getVisualOffsetPx={getVisualOffsetPx}
				containerRef={expandedLanesRef}
				onLaneMouseDown={handleExpandedAreaMouseDown}
				onLaneClick={handleExpandedAreaClick}
				selectionBox={keyframeSelectionBox}
				isBoxSelecting={isKeyframeBoxSelecting}
			/>
		) : null;

	const indicators = isSelected ? (
		<div
			className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden"
			style={{ height: `${baseTrackHeight}px` }}
		>
			<KeyframeIndicators
				indicators={keyframeIndicators}
				dragState={keyframeDragState}
				displayedStartTime={displayedStartTime}
				elementLeft={elementLeft}
				onKeyframeMouseDown={handleKeyframeMouseDown}
				onKeyframeClick={handleKeyframeClick}
				onKeyframeContextMenu={onKeyframeContextMenu}
				getVisualOffsetPx={getVisualOffsetPx}
			/>
		</div>
	) : null;

	return (
		<ContextMenuTrigger asChild>
			{renderContent(
				expandedContent,
				getExpansionHeight({ rows: expandedRows }),
				indicators,
			)}
		</ContextMenuTrigger>
	);
}

function ElementInner({
	element,
	displayElement,
	track,
	isSelected,
	isExpanded,
	baseTrackHeight,
	expandedContent,
	onElementClick,
	onElementMouseDown,
	isDropTarget = false,
}: {
	element: TimelineElementType;
	displayElement?: TimelineElementType;
	track: ClipTrack;
	isSelected: boolean;
	isExpanded: boolean;
	baseTrackHeight: number;
	expandedContent: React.ReactNode;
	onElementClick: (params: {
		event: React.MouseEvent;
		element: TimelineElementType;
	}) => void;
	onElementMouseDown: (params: {
		event: React.MouseEvent;
		element: TimelineElementType;
	}) => void;
	isDropTarget?: boolean;
}) {
	const editor = useEditor();
	const visibleElement = displayElement ?? element;
	const { inTicks, outTicks } = fitPresetSpans(
		readPresetSettings(visibleElement.params),
		visibleElement.duration,
	);
	const isReducedOpacity = isClipDimmed({ element: visibleElement, track, isDropTarget });
	return (
		<div
			className="absolute top-0 bottom-0"
			style={{
				left: `${ELEMENT_RING_WIDTH_PX}px`,
				right: `${ELEMENT_RING_WIDTH_PX}px`,
			}}
		>
			<div
				className="absolute inset-0 rounded-sm"
				style={
					isSelected
						? {
								boxShadow: `0 0 0 ${ELEMENT_RING_WIDTH_PX}px var(--clip-ring, var(--primary))`,
							}
						: undefined
				}
			>
				<div
					className={cn(
						"absolute inset-0 overflow-hidden rounded-sm",
						isExpanded && "bg-background",
					)}
				>
					<button
						type="button"
						tabIndex={-1}
						// A selected clip follows a finger instead of panning the timeline.
						className={cn("absolute inset-0 size-full flex flex-col", isSelected && "touch-none")}
						onClick={(event) => onElementClick({ event, element })}
						onPointerDown={(event) => onElementMouseDown({ event, element })}
						onMouseDown={(event) => onElementMouseDown({ event, element })}
						onDoubleClick={
							isCompoundElement(element)
								? (event) => {
										event.stopPropagation();
										void editor.scenes.enterCompound({
											trackId: track.id,
											elementId: element.id,
										});
									}
								: undefined
						}
					>
						<div
							className={cn(
								"relative flex shrink-0 items-center overflow-hidden",
								isCompoundElement(element)
									? TIMELINE_COMPOUND_THEME.elementClassName
									: getTimelineElementClassName({
											type: track.type,
										}),
								isReducedOpacity && "opacity-50",
							)}
							style={{ height: `${baseTrackHeight}px` }}
						>
							<div className="flex flex-1 min-h-0 h-full items-center overflow-hidden">
								<ElementContent element={visibleElement} track={track} />
							</div>
							{isTransitionPart(element) && element.type !== "video" && element.type !== "image" && (
								// Striped, so a transition part does not read as a clip of its own (video and image parts: in TiledMediaContent, under their name).
								<span aria-hidden="true" data-transition-part="" className="pointer-events-none absolute inset-0" style={{ backgroundImage: TRANSITION_PART_STRIPES }} />
							)}
							{inTicks > 0 && (
								<span
									aria-hidden="true"
									data-animation-span="in"
									className="pointer-events-none absolute inset-y-0 left-0 border-r border-white/20 bg-black/25"
									style={{
										width: `${(100 * inTicks) / visibleElement.duration}%`,
									}}
								/>
							)}
							{outTicks > 0 && (
								<span
									aria-hidden="true"
									data-animation-span="out"
									className="pointer-events-none absolute inset-y-0 right-0 border-l border-white/20 bg-black/25"
									style={{
										width: `${(100 * outTicks) / visibleElement.duration}%`,
									}}
								/>
							)}
							{lostStretches(visibleElement).map(({ from, to }) => (
								// Where the point it follows was lost: it waits there.
								<span
									key={from}
									aria-hidden="true"
									data-point-lost-span=""
									className="bg-caution pointer-events-none absolute bottom-0 h-1.5"
									style={{ left: `${(100 * from) / visibleElement.duration}%`, width: `${(100 * (to - from)) / visibleElement.duration}%` }}
								/>
							))}
						</div>
						{expandedContent}
					</button>
				</div>
				{isSelected && (
					// A white line inside the blue ring, so the selection shows on dark and colourful thumbnails too; along the
					// clip's row only, not over its expanded keyframe lanes.
					<span aria-hidden="true" data-selection-line="" className="pointer-events-none absolute inset-x-0 top-0 rounded-sm shadow-[inset_0_0_0_2px_#fff]" style={{ height: `${baseTrackHeight}px` }} />
				)}
			</div>
		</div>
	);
}

/**
 * The trim edge of the clip's own row: the keyframe lanes below it stay free for their diamonds. On the row
 * it comes after the keyframe marks, so it is above a keyframe at the clip's start or end.
 */
export function ResizeHandle({
	side,
	element,
	height,
	locked = false,
	onResizeStart,
}: {
	side: "left" | "right";
	element: TimelineElementType;
	height: number;
	/** A locked clip refuses a trim: it shows no grip, though the edge still says why when dragged. */
	locked?: boolean;
	onResizeStart: (params: {
		event: React.MouseEvent;
		element: TimelineElementType;
		side: "left" | "right";
	}) => void;
}) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const isLeft = side === "left";
	const edge = isLeft ? element.startTime : element.startTime + element.duration;
	return (
		// Reached with Tab, the arrows move this edge a frame at a time (a slider's keys); after a click
		// they stay the editor's frame steps. Home and End stay the editor's (to the start or the end).
		<button
			type="button"
			role="slider"
			data-control-keys="arrows"
			aria-orientation="horizontal"
			aria-disabled={locked || undefined}
			aria-valuemin={0}
			aria-valuemax={Math.max(editor.timeline.getTotalDuration(), edge) / TICKS_PER_SECOND}
			aria-valuenow={edge / TICKS_PER_SECOND}
			aria-valuetext={t("timeline.trimEdgeAt", { seconds: keyframeSeconds(edge, locale) })}
			className={cn(
				// Wider for a finger, and it trims instead of panning the timeline.
				"pointer-events-auto absolute top-0 w-2 touch-none pointer-coarse:w-5",
				// With Roll, Slip or Slide on, a press anywhere on the clip is the tool's.
				"group-data-[fine-trim-tool]/tracks:hidden",
				isLeft ? "-left-1 cursor-w-resize pointer-coarse:-left-2.5" : "-right-1 cursor-e-resize pointer-coarse:-right-2.5",
			)}
			style={{ height: `${height}px` }}
			onPointerDown={(event) => { if (event.pointerType !== "mouse") onResizeStart({ event, element, side }); }}
			onMouseDown={(event) => onResizeStart({ event, element, side })}
			onClick={(event) => event.stopPropagation()}
			onKeyDown={(event) => {
				const key = TRIM_NUDGE_KEYS[event.key];
				if (key === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
				if (!isKeyForFocusedControl({ element: event.currentTarget, key: key.name })) return;
				// As the editor's keys: none while a dialog is open, a shortcut is being recorded or a project loads.
				const { overlayDepth, isRecording, isLoadingProject } = useKeybindingsStore.getState();
				if (overlayDepth > 0 || isRecording || isLoadingProject) return;
				event.preventDefault();
				event.stopPropagation();
				nudgeTrimEdge({ editor, elementId: element.id, side, frames: key.frames, repeat: event.repeat });
			}}
			// A hold ends when its key is let go or focus leaves: the next press is a step of its own.
			onKeyUp={releaseTrimNudge}
			onBlur={releaseTrimNudge}
			aria-label={t(
				isLeft ? "timeline.leftResizeHandle" : "timeline.rightResizeHandle",
			)}
		>
			{!locked && <span aria-hidden="true" data-trim-grip="" className="pointer-events-none absolute top-1/2 left-1/2 h-1/2 max-h-7 min-h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" />}
		</button>
	);
}

/** An unselected clip narrower than this has no edge zones: they would cover it, so it could not be moved. */
const EDGE_TRIM_MIN_WIDTH_PX = 24;

/** A press that moved less than this along the timeline is a click, not a trim. */
const EDGE_CLICK_SLOP_PX = 3;

/** The zone's press as one on the whole clip (the zones' layer spans it, from the clip's start), for the clip's own mouse down. */
function asClipPress(event: React.MouseEvent<HTMLDivElement>): React.MouseEvent<HTMLElement> {
	const clip = event.currentTarget.parentElement ?? event.currentTarget;
	return Object.create(event, { currentTarget: { value: clip } }) as React.MouseEvent<HTMLElement>;
}

/**
 * An unselected clip's edge in the styles that trim any clip (trimsAnyClipEdge): a press there trims the
 * clip instead of moving it, and a click without a drag selects it, as anywhere else on the clip. With
 * Ctrl, Cmd or Shift held at the press (left button) the press is the clip's own (it adds the clip to the
 * selection, or drags the selection), as on its body; Shift pressed during a trim still turns snapping off.
 * No keyboard stop: the selected clip's handle is the slider.
 */
export function EdgeTrimZone({ side, element, height, onResizeStart, onElementClick, onElementMouseDown }: {
	side: "left" | "right";
	element: TimelineElementType;
	height: number;
	onResizeStart: TimelineElementProps["onResizeStart"];
	onElementClick: TimelineElementProps["onElementClick"];
	onElementMouseDown: TimelineElementProps["onElementMouseDown"];
}) {
	const isLeft = side === "left";
	const pressX = useRef<number | null>(null);
	return (
		<div
			aria-hidden="true"
			data-edge-trim={side}
			// A pen or finger trims too, as on the selected clip's handle, instead of panning the timeline.
			className={cn("pointer-events-auto absolute top-0 w-2 touch-none group-data-[fine-trim-tool]/tracks:hidden", isLeft ? "left-0 cursor-w-resize" : "right-0 cursor-e-resize")}
			style={{ height: `${height}px` }}
			onPointerDown={(event) => { if (event.pointerType !== "mouse") onResizeStart({ event, element, side }); }}
			onMouseDown={(event) => {
				if (event.button === 0 && (event.metaKey || event.ctrlKey || event.shiftKey)) {
					// Stopped here too: the clip's handler stops only its copy of the press.
					event.stopPropagation();
					pressX.current = null;
					onElementMouseDown({ event: asClipPress(event), element });
					return;
				}
				pressX.current = event.clientX;
				onResizeStart({ event, element, side });
			}}
			onClick={(event) => {
				event.stopPropagation();
				// After a press with Ctrl, Cmd or Shift (pressX empty) the press has done the selecting.
				const from = pressX.current;
				pressX.current = null;
				if (from !== null && Math.abs(event.clientX - from) < EDGE_CLICK_SLOP_PX) onElementClick({ event, element });
			}}
		/>
	);
}

/** The keys that move a focused trim edge, by the frames they move it (as a slider's: right and up go later). */
const TRIM_NUDGE_KEYS: Readonly<Record<string, { name: string; frames: number }>> = {
	ArrowRight: { name: "right", frames: 1 },
	ArrowUp: { name: "up", frames: 1 },
	ArrowLeft: { name: "left", frames: -1 },
	ArrowDown: { name: "down", frames: -1 },
};

/** A keyframe's time for its accessible name: seconds on the timeline, as the ruler counts them. */
function keyframeSeconds(time: number, locale: string): string {
	return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(time / TICKS_PER_SECOND);
}

/** The diamond is 14 px: the hit area around it is larger, more so on touch screens. */
// Larger for a finger, and a finger's drag moves the keyframe instead of panning the timeline.
const KEYFRAME_HIT_AREA = "touch-none before:absolute before:-inset-1 before:content-[''] pointer-coarse:before:-inset-2.5";

/**
 * Where the marks in a clip's top-right corner sit, right to left: the lock mark, the group mark, the mark
 * of an attached clip, then the keyframe toggle, each in the first place the ones before it leave free.
 */
export function cornerSlots({ locked, grouped, attached = false }: { locked: boolean; grouped: boolean; attached?: boolean }) {
	const slots = ["right-1", "right-5", "right-9", "right-13"] as const;
	const group = locked ? 1 : 0, link = group + (grouped ? 1 : 0);
	return { group: slots[group], attached: slots[link], keyframeToggle: slots[link + (attached ? 1 : 0)] };
}

/**
 * Whether the clip's media file could not be read (see MediaManager.getMissingMedia). A compound clip is
 * when a clip inside it is, at any depth.
 */
export function isMediaOffline({ element, missing, scenes = [] }: {
	element: TimelineElementType;
	missing: readonly { id: string }[];
	/** Every scene, for a compound clip's content. */
	scenes?: readonly TScene[];
}): boolean {
	if (missing.length === 0) return false;
	const missingIds = new Set(missing.map(({ id }) => id));
	if (hasMediaId(element)) return missingIds.has(element.mediaId);
	if (element.type !== "compound") return false;
	const seen = new Set<string>();
	const sceneIsOffline = (sceneId: string): boolean => {
		if (seen.has(sceneId)) return false;
		seen.add(sceneId);
		const scene = scenes.find(({ id }) => id === sceneId);
		if (!scene) return false;
		return [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio].some((track) =>
			track.elements.some((inner) => hasMediaId(inner) ? missingIds.has(inner.mediaId) : inner.type === "compound" && sceneIsOffline(inner.sceneId)));
	};
	return sceneIsOffline(element.sceneId);
}

/**
 * isMediaOffline, read again only when the media change (and the scenes, for a compound clip): with
 * thousands of clips, a timeline or selection change does not ask every clip.
 */
function useMediaOffline(element: TimelineElementType): boolean {
	const { media, scenes } = useEditor();
	const compound = element.type === "compound";
	const subscribe = useCallback((listener: () => void) => {
		const stopMedia = media.subscribe(listener);
		const stopScenes = compound ? scenes.subscribe(listener) : undefined;
		return () => {
			stopMedia();
			stopScenes?.();
		};
	}, [media, scenes, compound]);
	const getSnapshot = useCallback(
		() => isMediaOffline({ element, missing: media.getMissingMedia(), scenes: compound ? scenes.getScenes() : undefined }),
		[element, media, scenes, compound],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Whether an open review (an agent's edit waiting for Keep or Reject) holds this clip ("clip") or a clip
 * inside this compound clip ("inside"): read again only when the scenes change, from sets shared by
 * every clip (reviewHeldIds).
 */
function useReviewHeld(elementId: string): "clip" | "inside" | null {
	const { scenes } = useEditor();
	const subscribe = useCallback((listener: () => void) => scenes.subscribe(listener), [scenes]);
	const getSnapshot = useCallback(() => {
		const { clips, compounds } = reviewHeldIds(scenes.getScenes());
		return clips.has(elementId) ? "clip" : compounds.has(elementId) ? "inside" : null;
	}, [scenes, elementId]);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * A dashed outline over a clip an open review holds: the agent may not change it until the person
 * answers. Drawn on the clip's body (inside the selection ring), with dark lines on both sides so it
 * shows on every clip colour.
 */
export function ReviewHeldMark({ height, dimmed = false }: {
	height: number;
	/** Dimmed with its clip (hidden, on a hidden track, or a drop target). */
	dimmed?: boolean;
}) {
	return (
		<div
			aria-hidden="true"
			data-review-held=""
			className={cn(
				"pointer-events-none absolute top-0 rounded-sm border-2 border-dashed border-amber-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6),inset_0_0_0_1px_rgba(0,0,0,0.6)]",
				dimmed && "opacity-50",
			)}
			style={{ height, left: ELEMENT_RING_WIDTH_PX, right: ELEMENT_RING_WIDTH_PX }}
		/>
	);
}

/** A clip narrower than this shows the offline stripes without their label. */
const OFFLINE_LABEL_MIN_WIDTH_PX = 56;
const OFFLINE_STRIPES = "repeating-linear-gradient(135deg, rgb(220 38 38 / 0.5) 0 6px, rgb(220 38 38 / 0.22) 6px 12px)";

/**
 * A clip whose media file could not be read: red stripes over its row, and "Media offline" where it fits.
 * Drawn over the clip's pictures and under its keyframe marks; it takes no pointer, so the clip still drags.
 */
export function OfflineMark({ width, height, dimmed = false }: {
	width: number;
	height: number;
	/** Dimmed with its clip (hidden, on a hidden track, or a drop target). */
	dimmed?: boolean;
}) {
	const { t } = useI18n();
	return (
		<div
			data-media-offline=""
			role="img"
			aria-label={t("timeline.mediaOffline")}
			className={cn("pointer-events-none absolute inset-x-0 top-0 overflow-hidden rounded-sm", dimmed && "opacity-50")}
			style={{ height, backgroundImage: OFFLINE_STRIPES }}
		>
			{width >= OFFLINE_LABEL_MIN_WIDTH_PX ? (
				<span className="absolute bottom-0.5 left-1 max-w-[calc(100%-0.5rem)] truncate rounded-sm bg-red-700/90 px-1 text-[10px] leading-tight font-medium text-white">
					{t("timeline.mediaOffline")}
				</span>
			) : null}
		</div>
	);
}

/** The mark on a grouped clip: an icon, left of the lock mark when both show. */
export function GroupMark({ label, locked }: { label: string; locked: boolean }) {
	return (
		<span
			className={cn("pointer-events-none absolute top-1 z-10 leading-none", cornerSlots({ locked, grouped: true }).group)}
			data-grouped
			aria-label={label}
			role="img"
		>
			<HugeiconsIcon icon={GroupItemsIcon} className="size-3 text-white drop-shadow" />
		</span>
	);
}

/** The name of the clip this one is attached to; null for one that is not. Read again only when the scenes change, and only for an attached clip. */
function useFollowedName(element: TimelineElementType): string | null {
	const { scenes } = useEditor();
	const isAttached = !!element.attachedTo;
	const subscribe = useCallback((listener: () => void) => (isAttached ? scenes.subscribe(listener) : () => undefined), [scenes, isAttached]);
	const getSnapshot = useCallback(() => {
		const tracks = isAttached ? scenes.getActiveSceneOrNull()?.tracks : undefined;
		const clip = tracks && followedClip(element, tracks, element.startTime);
		return clip ? clipLabel(clip) : null;
	}, [scenes, element, isAttached]);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The mark on an attached clip: a link, left of the lock and group marks. The clip it goes with has none. */
export function AttachedMark({ label, locked, grouped }: { label: string; locked: boolean; grouped: boolean }) {
	return (
		<span
			className={cn("pointer-events-none absolute top-1 z-10 leading-none", cornerSlots({ locked, grouped, attached: true }).attached)}
			data-attached
			aria-label={label}
			role="img"
		>
			<HugeiconsIcon icon={Link04Icon} className="size-3 text-white drop-shadow" />
		</span>
	);
}

export function KeyframeIndicators({
	indicators,
	dragState,
	displayedStartTime,
	elementLeft,
	onKeyframeMouseDown,
	onKeyframeClick,
	onKeyframeContextMenu,
	getVisualOffsetPx,
}: {
	indicators: KeyframeIndicator[];
	dragState: KeyframeDragState;
	/** A right-click (or a finger's press) on a mark: the menu shows its keyframes' menu. */
	onKeyframeContextMenu?: KeyframeContextMenuHandler;
	displayedStartTime: MediaTime;
	elementLeft: number;
	onKeyframeMouseDown: (params: {
		event: React.MouseEvent;
		keyframes: SelectedKeyframeRef[];
	}) => void;
	onKeyframeClick: (params: {
		event: React.MouseEvent;
		keyframes: SelectedKeyframeRef[];
		orderedKeyframes: SelectedKeyframeRef[];
		indicatorTime: MediaTime;
	}) => void;
	getVisualOffsetPx: (params: {
		indicatorTime: MediaTime;
		indicatorOffsetPx: number;
		isBeingDragged: boolean;
		displayedStartTime: MediaTime;
		elementLeft: number;
	}) => number;
}) {
	const { t, locale } = useI18n();
	const { isKeyframeSelected } = useKeyframeSelection();
	const orderedKeyframes = indicators.flatMap(
		(indicator) => indicator.keyframes,
	);

	return indicators.map((indicator) => {
		const isIndicatorSelected = indicator.keyframes.some((keyframe) =>
			isKeyframeSelected({ keyframe }),
		);
		const isBeingDragged = indicator.keyframes.some((keyframe) =>
			dragState.draggingKeyframeIds.has(keyframe.keyframeId),
		);
		const visualOffsetPx = getVisualOffsetPx({
			indicatorTime: indicator.time,
			indicatorOffsetPx: indicator.offsetPx,
			isBeingDragged,
			displayedStartTime,
			elementLeft,
		});

		return (
			<button
				key={indicator.time}
				type="button"
				className={cn("pointer-events-auto absolute top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-grab mr-0.5", KEYFRAME_HIT_AREA)}
				style={{ left: visualOffsetPx }}
				onPointerDown={(event) => {
					if (event.pointerType === "mouse") return;
					onKeyframeContextMenu?.({ event, keyframes: indicator.keyframes });
					onKeyframeMouseDown({ event, keyframes: indicator.keyframes });
				}}
				onMouseDown={(event) =>
					onKeyframeMouseDown({ event, keyframes: indicator.keyframes })
				}
				onContextMenu={(event) => onKeyframeContextMenu?.({ event, keyframes: indicator.keyframes })}
				onClick={(event) =>
					onKeyframeClick({
						event,
						keyframes: indicator.keyframes,
						orderedKeyframes,
						indicatorTime: indicator.time,
					})
				}
				aria-label={t("timeline.keyframesAt", {
					count: indicator.keyframes.length,
					time: keyframeSeconds(displayedStartTime + indicator.time, locale),
				})}
				aria-pressed={isIndicatorSelected}
			>
				<HugeiconsIcon
					icon={KeyframeIcon}
					className={cn(
						"size-3.5 text-black",
						isIndicatorSelected ? "fill-primary" : "fill-white",
					)}
					strokeWidth={1.5}
				/>
			</button>
		);
	});
}

function ExpandedKeyframeLanes({
	element,
	width,
	rows,
	keyframes,
	trackId,
	displayedStartTime,
	zoomLevel,
	elementLeft,
	keyframeDragState,
	onKeyframeMouseDown,
	onKeyframeClick,
	onKeyframeContextMenu,
	getVisualOffsetPx,
	containerRef,
	onLaneMouseDown,
	onLaneClick,
	selectionBox,
	isBoxSelecting,
}: {
	element: TimelineElementType;
	width: number;
	rows: ExpandedRow[];
	keyframes: ElementKeyframe[];
	trackId: string;
	displayedStartTime: MediaTime;
	zoomLevel: number;
	elementLeft: number;
	keyframeDragState: KeyframeDragState;
	onKeyframeMouseDown: (params: {
		event: React.MouseEvent;
		keyframes: SelectedKeyframeRef[];
	}) => void;
	containerRef: React.RefObject<HTMLDivElement | null>;
	onLaneMouseDown: (event: React.MouseEvent) => void;
	onLaneClick: (event: React.MouseEvent) => void;
	selectionBox: {
		bounds: SelectionBoxBounds;
	} | null;
	isBoxSelecting: boolean;
	onKeyframeClick: (params: {
		event: React.MouseEvent;
		keyframes: SelectedKeyframeRef[];
		orderedKeyframes: SelectedKeyframeRef[];
		indicatorTime: MediaTime;
	}) => void;
	onKeyframeContextMenu: KeyframeContextMenuHandler;
	getVisualOffsetPx: (params: {
		indicatorTime: MediaTime;
		indicatorOffsetPx: number;
		isBeingDragged: boolean;
		displayedStartTime: MediaTime;
		elementLeft: number;
	}) => number;
}) {
	const { t, locale } = useI18n();
	const { isKeyframeSelected } = useKeyframeSelection();
	const elementId = element.id;

	const orderedKeyframes = useMemo(
		() =>
			[...keyframes]
				.sort(
					(a, b) =>
						a.time - b.time || a.propertyPath.localeCompare(b.propertyPath),
				)
				.map((kf) => ({
					trackId,
					elementId,
					propertyPath: kf.propertyPath,
					keyframeId: kf.id,
				})),
		[keyframes, trackId, elementId],
	);

	return (
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- spatial gesture surface (keyframe lanes); keyboard control over keyframes is via global timeline shortcuts, not per-element focus.
		<div
			ref={containerRef}
			className="relative flex flex-col"
			onMouseDown={onLaneMouseDown}
			onClick={onLaneClick}
		>
			{rows.map((row) => {
				const marks = mergeOverlappingIndicators(
					keyframes
						.filter((kf) => kf.propertyPath === row.propertyPath)
						.sort((a, b) => a.time - b.time)
						.map((kf) => ({
							time: kf.time,
							offsetPx: timelineTimeToSnappedPixels({ time: displayedStartTime + kf.time, zoomLevel }) - elementLeft,
							keyframes: [{ trackId, elementId, propertyPath: row.propertyPath, keyframeId: kf.id }],
						})),
				);
				return (
					<div
						key={row.propertyPath}
						className={cn("relative flex items-center bg-muted/50")}
						style={{ height: `${KEYFRAME_LANE_HEIGHT_PX}px` }}
					>
						<LaneCurve element={element} path={row.propertyPath} width={width} dragged={keyframeDragState.draggingKeyframeIds} by={keyframeDragState.deltaTicks} />
						{marks.map((mark) => {
							const isBeingDragged = mark.keyframes.some((keyframe) =>
								keyframeDragState.draggingKeyframeIds.has(keyframe.keyframeId),
							);
							const visualOffset = getVisualOffsetPx({
								indicatorTime: mark.time,
								indicatorOffsetPx: mark.offsetPx,
								isBeingDragged,
								displayedStartTime,
								elementLeft,
							});
							const isSelected = mark.keyframes.some((keyframe) => isKeyframeSelected({ keyframe }));
							const time = keyframeSeconds(displayedStartTime + mark.time, locale);

							return (
								<button
									key={mark.keyframes[0].keyframeId}
									type="button"
									className={cn(
										"pointer-events-auto absolute top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-grab",
										KEYFRAME_HIT_AREA,
										isBoxSelecting && "pointer-events-none",
									)}
									style={{ left: visualOffset }}
									onPointerDown={(event) => {
										if (event.pointerType === "mouse") return;
										event.stopPropagation();
										onKeyframeContextMenu({ event, keyframes: mark.keyframes });
										onKeyframeMouseDown({ event, keyframes: mark.keyframes });
									}}
									onContextMenu={(event) => onKeyframeContextMenu({ event, keyframes: mark.keyframes })}
									onMouseDown={(event) => {
										event.stopPropagation();
										onKeyframeMouseDown({
											event,
											keyframes: mark.keyframes,
										});
									}}
									onClick={(event) => {
										event.stopPropagation();
										onKeyframeClick({
											event,
											keyframes: mark.keyframes,
											orderedKeyframes,
											indicatorTime: mark.time,
										});
									}}
									aria-label={mark.keyframes.length > 1
										? t("timeline.keyframesAt", { count: mark.keyframes.length, time })
										: t("timeline.keyframeAt", {
											property: rowLabel(row, t),
											time,
										})}
									aria-pressed={isSelected}
								>
									<HugeiconsIcon
										icon={KeyframeIcon}
										className={cn(
											"size-3.5 text-black mr-1",
											isSelected ? "fill-primary" : "fill-white",
										)}
										strokeWidth={1.5}
									/>
								</button>
							);
						})}
					</div>
				);
			})}
			{selectionBox && <SelectionBox bounds={selectionBox.bounds} />}
		</div>
	);
}

interface ElementContentProps {
	element: TimelineElementType;
	track: ClipTrack;
}

function TextElementContent({
	element,
}: {
	element: Extract<TimelineElementType, { type: "text" }>;
}) {
	return (
		<div className="flex size-full items-center justify-start pl-2">
			<span className="truncate text-xs text-white">
				{typeof element.params.content === "string" ? element.params.content : ""}
			</span>
		</div>
	);
}

function EffectElementContent({
	element,
}: {
	element: Extract<TimelineElementType, { type: "effect" }>;
}) {
	return (
		<div className="flex size-full items-center justify-start gap-1 pl-2">
			<HugeiconsIcon
				icon={MagicWand05Icon}
				className="size-4 shrink-0 text-white"
			/>
			<span className="truncate text-xs text-white">{element.name}</span>
		</div>
	);
}

function StickerElementContent({
	element,
}: {
	element: Extract<TimelineElementType, { type: "sticker" }>;
}) {
	return (
		<div className="flex size-full items-center gap-2 pl-2">
			<Image
				src={resolveStickerId({
					stickerId: element.stickerId,
					options: { width: 20, height: 20 },
				})}
				alt={element.name}
				className="size-4 shrink-0"
				width={20}
				height={20}
				unoptimized
			/>
			<span className="truncate text-xs text-white">{element.name}</span>
		</div>
	);
}

function GraphicElementContent({
	element,
}: {
	element: Extract<TimelineElementType, { type: "graphic" }>;
}) {
	const { t } = useI18n();
	// The colour of a flash or dip: named as its transition is, not with the name it is saved under.
	const transition = element.transitionOf !== undefined ? transitionPartType(element) : undefined;
	const name = transition ? t(TRANSITION_PART_LABELS[transition]) : element.name;
	// A 3D scene's camera, light or ground, or a controller, has no picture of its own.
	const sceneIcon = SCENE_CLIP_ICONS[element.definitionId];
	if (sceneIcon) {
		return (
			<div className="flex size-full items-center gap-1 pl-2">
				<HugeiconsIcon icon={sceneIcon} className="size-4 shrink-0 text-white" />
				<span className="truncate text-xs text-white">{element.name}</span>
			</div>
		);
	}
	return (
		<div className="flex size-full items-center gap-2 pl-2">
			<Image
				src={buildGraphicPreviewUrl({
					definitionId: element.definitionId,
					params: element.params,
					size: 20,
				})}
				alt={name}
				className="size-4 shrink-0"
				width={20}
				height={20}
				unoptimized
			/>
			<span className="truncate text-xs text-white">{name}</span>
		</div>
	);
}

/** The style a clip is drawn in, drawn again when the person picks another. */
function useDrawnStyle(): EditorStyle {
	useI18n();
	return drawnStyle();
}

function AudioElementContent({
	element,
	trackId,
}: {
	element: AudioElement;
	trackId: string;
}) {
	const style = useDrawnStyle();
	const pixelsPerSecond = useContext(PixelsPerSecondContext);
	const timelineLeft = useContext(ClipLeftContext);
	if (pixelsPerSecond === null) {
		throw new Error(
			"AudioElementContent must be rendered inside PixelsPerSecondContext.Provider",
		);
	}
	const mediaAsset = useTimelineMediaAsset(
		element.sourceType === "upload" ? element.mediaId : null,
	);

	const audioBuffer =
		element.sourceType === "library" ? element.buffer : undefined;
	const audioUrl =
		element.sourceType === "library" ? element.sourceUrl : mediaAsset?.url;
	const sourceFile =
		element.sourceType === "upload" ? mediaAsset?.file : undefined;
	const audioTrack = element.sourceType === "upload" ? audioTrackOf(mediaAsset) : 0;
	const sourceKey =
		element.sourceType === "upload"
			? buildWaveformSourceKey({ kind: "media", id: element.mediaId, track: audioTrack })
			: buildWaveformSourceKey({ kind: "library", id: element.sourceUrl });
	const mediaLabel = mediaAsset?.name ?? element.name;
	const gainSamples = useMemo(
		() =>
			buildWaveformGainSamples({
				element,
				count: WAVEFORM_GAIN_SAMPLE_COUNT,
			}),
		[element],
	);
	const previewCuts = useTightenPausesPreview((state) => state.cuts);
	const cuts = useMemo(() => previewCuts.filter((cut) => cut.elementId === element.id), [previewCuts, element.id]);
	const wordsStatus = useTakeWordsStatus((state) => (element.sourceType === "upload" ? state[element.mediaId] : undefined));
	const words = mediaAsset?.words;
	const beats = shownBeats(mediaAsset);
	const warnings = useCutWarnings(element, words);
	if (audioBuffer || audioUrl || sourceFile) {
		return (
			<div className="group/audio relative size-full">
				<MediaElementHeader
					name={mediaLabel}
					hasFade={false}
					leading={
						<span className="flex items-start gap-1">
							<WordsMark hasWords={!!words?.length} status={wordsStatus} />
							<CutWarningMark warnings={warnings} />
						</span>
					}
				/>
				<CutWarningEdges warnings={warnings} />
				<div className="absolute inset-x-0 top-5 bottom-0 overflow-hidden">
					<AudioWaveform
						sourceKey={sourceKey}
						sourceFile={sourceFile}
						audioTrack={audioTrack}
						audioBuffer={audioBuffer}
						audioUrl={audioUrl}
						gainSamples={gainSamples}
						pixelsPerSecond={pixelsPerSecond}
						timelineLeft={timelineLeft}
						clipDurationSec={element.duration / TICKS_PER_SECOND}
						retime={element.retime}
						sourceStartSec={element.trimStart / TICKS_PER_SECOND}
						color={waveformColor(style)}
						words={words}
					/>
					{beats && <BeatMarks element={element} beats={beats} pixelsPerSecond={pixelsPerSecond} />}
					<AudioVolumeLine element={element} trackId={trackId} />
				</div>
				{/* What the open Tighten pauses dialog would cut from this take. */}
				{cuts.map((cut) => (
					<div
						key={`${cut.start}-${cut.end}`}
						data-pause-cut
						aria-hidden="true"
						className="pointer-events-none absolute inset-y-0 border-x border-red-400/90 bg-red-500/40"
						style={{
							left: ((cut.start - element.startTime) / TICKS_PER_SECOND) * pixelsPerSecond,
							width: ((cut.end - cut.start) / TICKS_PER_SECOND) * pixelsPerSecond,
						}}
					/>
				))}
			</div>
		);
	}

	return (
		<div className="group/audio relative size-full">
			<div className="flex size-full items-center pl-2">
				<span className="text-foreground/80 truncate text-xs">
					{element.name}
				</span>
			</div>
			<AudioVolumeLine element={element} trackId={trackId} />
		</div>
	);
}

function EffectsButton({
	element,
	track,
}: {
	element: VideoElement | ImageElement;
	track: ClipTrack;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const openTab = usePropertiesStore((s) => s.openTab);

	const handleClick = (event: React.MouseEvent) => {
		event.stopPropagation();
		editor.selection.setSelectedElements({
			elements: [{ trackId: track.id, elementId: element.id }],
		});
		openTab({ elementType: element.type, tabId: "effects" });
	};

	return (
		<button
			type="button"
			data-timeline-effects
			aria-label={t("properties.openEffects")}
			className="flex shrink-0 justify-center text-white cursor-pointer"
			onMouseDown={(event) => event.stopPropagation()}
			onClick={handleClick}
		>
			<HugeiconsIcon icon={MagicWand05Icon} size={12} />
		</button>
	);
}

export function getClipThumbnailUrl(
	element: VideoElement | ImageElement,
	mediaAsset: MediaAsset | undefined,
) {
	// A 3D model or a Lottie is no picture itself.
	return element.type === "video" || (mediaAsset?.file && isDrawnFile(mediaAsset.file))
		? mediaAsset?.thumbnailUrl
		: (mediaAsset?.thumbnailUrl ?? mediaAsset?.url);
}

function TiledMediaContent({
	element,
	track,
}: {
	element: VideoElement | ImageElement;
	track: ClipTrack;
}) {
	const { t } = useI18n();
	const style = useDrawnStyle();
	const editor = useEditor();
	const mediaAsset = useTimelineMediaAsset(element.mediaId);
	const requestFilmstrip = useCallback((stretches: Stretch[]) => mediaAsset ? editor.media.requestFilmstrip(mediaAsset, stretches) : () => {}, [editor, mediaAsset]);
	const { ref, thumbnailUrl } = useVisibleThumbnail(mediaAsset);
	const imageUrl = thumbnailUrl ?? getClipThumbnailUrl(element, mediaAsset);
	const warnings = useCutWarnings(element.type === "video" ? element : null, mediaAsset?.words);
	const pixelsPerSecond = useContext(PixelsPerSecondContext);
	const beats = heardMediaId(element) !== null ? shownBeats(mediaAsset) : null;
	const part = isTransitionPart(element);
	// A part shows the clip before the cut going on: its name says the transition, then that clip.
	const name = part ? [transitionPartLabel({ element, t }), mediaAsset?.name].filter(Boolean).join(" · ") : mediaAsset?.name;

	if (!imageUrl) {
		return (
			// Until its picture is there (a 3D model is drawn first) the clip is still seen, with its length.
			<div ref={ref} className="bg-muted flex size-full min-w-0 items-center px-1.5">
				<span className="text-foreground/80 truncate text-xs">{part ? name : element.name}</span>
				<ShotCutMarks element={element} />
			</div>
		);
	}

	// After Effects' layers are bars in the layer's colour: no pictures, no waveform.
	const asBar = clipsAsBars(style);
	const nameSide = clipNameBar(style);
	const nameBar = nameSide ? CLIP_NAME_BAR_PX : 0;
	const below = nameSide === "bottom" ? nameBar : 0;
	const showWaveform = !asBar && showsVideoWaveform({ element, media: mediaAsset });
	const thumbnailHeight = getTrackHeight({ type: track.type }) - nameBar - (showWaveform ? VIDEO_WAVEFORM_STRIP_PX : 0);
	const tileWidth = thumbnailHeight * tileAspectRatio(mediaAsset ?? {});

	return (
		<div ref={ref} className="absolute inset-0">
			{!asBar && <div
				className="absolute inset-x-0"
				style={{
					top: nameBar - below,
					bottom: below + (showWaveform ? VIDEO_WAVEFORM_STRIP_PX : 0),
					backgroundColor: "var(--muted)",
					backgroundImage: `url(${imageUrl})`,
					backgroundRepeat: "repeat-x",
					backgroundSize: `${tileWidth}px ${thumbnailHeight}px`,
					backgroundPosition: "left center",
					pointerEvents: "none",
				}}
			>
				{element.type === "video" && mediaAsset?.type === "video" && pixelsPerSecond !== null && !editor.renderOnly && (
					<ClipFilmstrip
						element={element}
						file={mediaAsset.file}
						strips={editor.media.filmstrips}
						request={requestFilmstrip}
						tileWidth={tileWidth}
						height={thumbnailHeight}
						pixelsPerSecond={pixelsPerSecond}
					/>
				)}
			</div>}
			{showWaveform && element.type === "video" && mediaAsset && <VideoWaveformStrip element={element} mediaAsset={mediaAsset} bottom={below} />}
			{part && <span aria-hidden="true" data-transition-part="" className="pointer-events-none absolute inset-0" style={{ backgroundImage: TRANSITION_PART_STRIPES }} />}
			<MediaElementHeader
				name={name}
				leading={
					hasElementEffects({ element }) || warnings.length ? (
						<span className="flex items-start gap-1">
							{hasElementEffects({ element }) && <EffectsButton element={element} track={track} />}
							<CutWarningMark warnings={warnings} />
						</span>
					) : null
				}
				hasFade={true}
				length={clipShowsLength(style) ? element.duration : undefined}
			/>
			<CutWarningEdges warnings={warnings} />
			{beats && pixelsPerSecond !== null && <BeatMarks element={element} beats={beats} pixelsPerSecond={pixelsPerSecond} />}
			<ShotCutMarks element={element} />
		</div>
	);
}

const NO_SHOT_CUTS: ShotCutMark[] = [];

/** Where the open Split into shots dialog would cut this clip: a line per cut, faint where it is unticked. */
export function ShotCutMarks({ element }: { element: VideoElement | ImageElement }) {
	const cuts = useShotSplitPreview((state) => (state.elementId === element.id ? state.cuts : NO_SHOT_CUTS));
	if (!cuts.length || element.duration <= 0) return null;
	return cuts.map(({ at, skipped }) => (
		<span
			key={at}
			data-shot-cut={skipped ? "skipped" : "split"}
			aria-hidden="true"
			className={cn(
				"pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2",
				skipped ? "bg-white/35" : "bg-cyan-300 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]",
			)}
			style={{ left: `${((at - element.startTime) / element.duration) * 100}%` }}
		/>
	));
}

/** The sound of a video clip, as in the audio rows: dimmed while the clip is muted. */
function VideoWaveformStrip({ element, mediaAsset, bottom }: { element: VideoElement; mediaAsset: MediaAsset; bottom: number }) {
	const style = useDrawnStyle();
	const pixelsPerSecond = useContext(PixelsPerSecondContext);
	const timelineLeft = useContext(ClipLeftContext);
	const gainSamples = useMemo(
		() => buildWaveformGainSamples({ element, count: WAVEFORM_GAIN_SAMPLE_COUNT }),
		[element],
	);
	if (pixelsPerSecond === null) return null;
	return (
		<div
			className={cn("pointer-events-none absolute inset-x-0 overflow-hidden bg-black/35", isElementSilent({ element }) && "opacity-40")}
			style={{ height: VIDEO_WAVEFORM_STRIP_PX, bottom }}
		>
			<AudioWaveform
				sourceKey={buildWaveformSourceKey({ kind: "media", id: element.mediaId, track: audioTrackOf(mediaAsset) })}
				sourceFile={mediaAsset.file}
				audioUrl={mediaAsset.url}
				audioTrack={audioTrackOf(mediaAsset)}
				gainSamples={gainSamples}
				pixelsPerSecond={pixelsPerSecond}
				timelineLeft={timelineLeft}
				clipDurationSec={element.duration / TICKS_PER_SECOND}
				retime={element.retime}
				sourceStartSec={element.trimStart / TICKS_PER_SECOND}
				color={waveformColor(style)}
			/>
		</div>
	);
}

/**
 * Whether a take's words are known: ready (resizing snaps to them, the waveform marks them when
 * zoomed in), still being fetched, or failed. Nothing for audio that never asked for words.
 */
export function WordsMark({ hasWords, status }: { hasWords: boolean; status?: TakeWordsStatus }) {
	const { t } = useI18n();
	const shown = hasWords ? "ready" : status;
	if (!shown) return null;
	const label = t(shown === "ready" ? "timeline.wordsReady" : shown === "transcribing" ? "timeline.wordsTranscribing" : "timeline.wordsFailed");
	return (
		<span
			role="img"
			aria-label={label}
			title={label}
			data-words={shown}
			className={cn(
				"mt-0.5 block size-1.5 rounded-full",
				shown === "ready" && "bg-emerald-400",
				shown === "transcribing" && "animate-pulse bg-white/80",
				shown === "failed" && "bg-amber-400",
			)}
		/>
	);
}

/** Where the clip's start or end falls inside a spoken word of its media (none without words). */
function useCutWarnings(element: Parameters<typeof cutWarnings>[0] | null, words: SourceWord[] | undefined): CutWarning[] {
	return useMemo(() => (element && words?.length ? cutWarnings(element, words) : []), [element, words]);
}

/**
 * A cut that chops a spoken word, named in the clip's header, so it is seen while editing and not
 * found later (the edge itself gets a red line, see CutWarningEdges).
 */
export function CutWarningMark({ warnings }: { warnings: CutWarning[] }) {
	const { t } = useI18n();
	if (!warnings.length) return null;
	const label = warnings.map((warning) => t(warning.edge === "start" ? "timeline.cutInsideWordStart" : "timeline.cutInsideWordEnd", { word: warning.word.text })).join(" ");
	return (
		<span role="img" aria-label={label} title={label} data-cut-warning className="mt-0.5 block size-1.5 rounded-full bg-red-500" />
	);
}

/** A red line on each edge of the clip that cuts into a word. */
export function CutWarningEdges({ warnings }: { warnings: CutWarning[] }) {
	return warnings.map((warning) => (
		<span
			key={warning.edge}
			aria-hidden="true"
			data-cut-warning-edge={warning.edge}
			className={cn("pointer-events-none absolute inset-y-0 w-0.5 bg-red-500", warning.edge === "start" ? "left-0" : "right-0")}
		/>
	));
}

function MediaElementHeader({
	name,
	leading,
	hasFade,
	length,
}: {
	name?: string | null;
	leading?: ReactNode;
	hasFade?: boolean;
	/** The clip's length, written after the name. */
	length?: MediaTime;
}) {
	if (!name && !leading) {
		return null;
	}

	return (
		<div
			data-clip-name=""
			className={cn(
				"absolute top-0 left-0 flex h-5 w-full bg-linear-to-b pt-1",
				hasFade && "from-black/30 to-transparent",
			)}
		>
			{leading && <div className="pl-1">{leading}</div>}
			{name && (
				// On a dark chip, readable over any thumbnail or clip colour.
				<span className="mx-1 min-w-0 truncate rounded-sm bg-black/55 px-1 text-[0.625rem] leading-3.5 text-white">
					{name}
				</span>
			)}
			{length !== undefined && <ClipLength length={length} />}
		</div>
	);
}

function ClipLength({ length }: { length: MediaTime }) {
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	if (!fps) return null;
	return (
		<span data-clip-length="" className="min-w-0 shrink-[99] overflow-hidden whitespace-nowrap text-[0.625rem] leading-3.5 text-white/75 tabular-nums">
			{formatMediaTimecode({ time: length, format: "HH:MM:SS:FF", fps })}
		</span>
	);
}

const ElementContent = memo(function ElementContent({
	element,
	track,
}: ElementContentProps) {
	switch (element.type) {
		case "text":
			return <TextElementContent element={element} />;
		case "effect":
			return <EffectElementContent element={element} />;
		case "sticker":
			return <StickerElementContent element={element} />;
		case "graphic":
			return <GraphicElementContent element={element} />;
		case "audio":
			return <AudioElementContent element={element} trackId={track.id} />;
		case "video":
		case "image":
			return <TiledMediaContent element={element} track={track} />;
		case "compound":
			return <CompoundElementContent element={element} track={track} />;
	}
});

function CompoundElementContent({
	element,
	track,
}: {
	element: CompoundElement;
	track: ClipTrack;
}) {
	const space3d = useIs3dScene(element.sceneId);
	const multicam = useMulticamScene(element.sceneId);
	const ref = useRef<HTMLDivElement>(null);
	const [isVisible, setIsVisible] = useState(false);
	useEffect(() => {
		const node = ref.current;
		if (!node) return;
		// Account for clipping by both axes of the tracks scroller.
		const observer = new IntersectionObserver(
			([entry]) => setIsVisible(entry.isIntersecting && entry.intersectionRatio > 0),
			{ threshold: [0, Number.EPSILON] },
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);

	if (multicam) {
		return (
			<div ref={ref} className="relative size-full">
				{isVisible && <PieceThumbnails scene={multicam} element={element} trackType={track.type} />}
				<PieceMarks scene={multicam} piece={element} />
			</div>
		);
	}
	return (
		<div ref={ref} className="relative size-full">
			{isVisible &&
				(track.type === "audio" ? (
					<CompoundAudioLanes element={element} />
				) : (
					<CompoundThumbnailStrip element={element} />
				))}
			<div
				className="pointer-events-none absolute inset-x-0 top-0 h-0.5"
				style={{ backgroundColor: TIMELINE_COMPOUND_THEME.accentColor }}
			/>
			<div
				className="pointer-events-none absolute top-1 left-1 flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-sm px-1 py-px text-black"
				style={{ backgroundColor: TIMELINE_COMPOUND_THEME.accentColor }}
			>
				<HugeiconsIcon icon={space3d ? ThreeDViewIcon : Layers01Icon} size={10} className="shrink-0" data-space={space3d ? "3d" : undefined} />
				<span className="truncate text-[0.6rem] leading-tight font-medium">
					{element.name}
				</span>
			</div>
		</div>
	);
}

/** A piece of a multicam clip shows the picture of the recording it shows, as that clip would on its own. */
function PieceThumbnails({ scene, element, trackType }: { scene: TScene; element: CompoundElement; trackType: ClipTrack["type"] }) {
	const end = element.trimStart + element.duration;
	const clip = angleOf(scene, element)?.track.elements.find((inner) => inner.startTime < end && inner.startTime + inner.duration > element.trimStart);
	const mediaAsset = useTimelineMediaAsset(clip && hasMediaId(clip) ? clip.mediaId : null);
	const imageUrl = clip && clip.type !== "compound" ? getClipThumbnailUrl(clip, mediaAsset) : undefined;
	if (!imageUrl) return null;
	const height = getTrackHeight({ type: trackType });
	return (
		<div
			className="pointer-events-none absolute inset-0"
			style={{ backgroundImage: `url(${imageUrl})`, backgroundRepeat: "repeat-x", backgroundSize: `${height * TILE_ASPECT_RATIO}px ${height}px`, backgroundPosition: "left center" }}
		/>
	);
}

/** Audio-only compound: its nested clips as bars, one row per nested track. */
function CompoundAudioLanes({ element }: { element: CompoundElement }) {
	const nested = useEditor((e) =>
		e.scenes.getScenes().find((scene) => scene.id === element.sceneId),
	);
	if (!nested || element.duration <= 0) return null;
	const rows = [
		...nested.tracks.overlay,
		nested.tracks.main,
		...nested.tracks.audio,
	].filter((nestedTrack) => nestedTrack.elements.length > 0);
	const windowEnd = element.trimStart + element.duration;
	const toPercent = (time: number) => `${(time / element.duration) * 100}%`;
	return (
		<div className="pointer-events-none absolute inset-x-0 top-5 bottom-1 flex flex-col justify-center gap-0.5">
			{rows.map((row) => (
				<div key={row.id} className="relative max-h-2 min-h-0 flex-1">
					{row.elements.map((nestedElement) => {
						const start = Math.max(nestedElement.startTime, element.trimStart);
						const end = Math.min(
							nestedElement.startTime + nestedElement.duration,
							windowEnd,
						);
						if (end <= start) return null;
						return (
							<div
								key={nestedElement.id}
								className="absolute inset-y-0 rounded-[1px] bg-white/55"
								style={{
									left: toPercent(start - element.trimStart),
									width: toPercent(end - start),
								}}
							/>
						);
					})}
				</div>
			))}
		</div>
	);
}

/** Cached low-res frames of the nested content, rendered off the playback path. */
function CompoundThumbnailStrip({ element }: { element: CompoundElement }) {
	const editor = useEditor();
	const scenes = useEditor((e) => e.scenes.getScenes());
	const mediaAssets = useEditor((e) => e.media.getAssets());
	const canvasSize = useEditor((e) => e.project.getCanvasSize());
	const background = useEditor((e) => e.project.getActive().settings.background);
	const cache = getCompoundThumbnailCache({ editor });
	const key = useMemo(
		() =>
			getCompoundThumbnailKey({
				scenes,
				element,
				canvasSize,
				background,
				mediaAssets,
			}),
		[scenes, element, canvasSize, background, mediaAssets],
	);
	const frames = useSyncExternalStore(
		(listener) => cache.subscribe(listener),
		() => cache.get(key),
		() => undefined,
	);
	const graphics = useSyncExternalStore(rendererDevice.subscribe, rendererDevice.getSnapshot, rendererDevice.getSnapshot);

	useEffect(() => {
		if (graphics.state !== "ready" || cache.get(key)) return;
		cache.request(key, ({ shouldStop }) =>
			renderCompoundThumbnails({ editor, element, shouldStop }),
		);
		return () => cache.cancel(key);
	}, [cache, key, editor, element, graphics.state]);

	const slots = Array.from({ length: COMPOUND_THUMBNAIL_COUNT }, (_, slot) => ({
		slot,
		frame: frames?.[slot],
	}));
	return (
		<div className="pointer-events-none absolute inset-0 flex">
			{slots.map(({ slot, frame }) => (
				<div
					key={slot}
					className="h-full min-w-0 flex-1 bg-cover bg-center"
					style={frame ? { backgroundImage: `url(${frame})` } : undefined}
				/>
			))}
		</div>
	);
}
