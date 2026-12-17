"use client";

import { useI18n } from "@/i18n/provider";
import { noteOutdatedReasons, type NoteOutdatedReason } from "@/timeline/bookmarks/outdated";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { rejectEdit } from "@/agent/reject-review";
import type { BookmarkDragState } from "../hooks/use-bookmark-drag";
import { areaTarget, startBookmarkArea, useBookmarkArea } from "../area-state";
import { useRequestedNote } from "../agent-check";
import { awaitingAnswer, awaitingReview, awaitingUndo, resolvedToggle } from "../review";
import { auditionNote, KeepAfterAll, ReviewAnswer, reviewLabel } from "./review-answer";
import { DEFAULT_TIMELINE_BOOKMARK_COLOR } from "@/timeline/components/theme";
import { TIMELINE_BOOKMARK_ROW_HEIGHT_PX } from "@/timeline/components/layout";
import { DEFAULT_FPS } from "@/fps/defaults";
import {
	ArrowTurnBackwardIcon,
	Delete02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { generateUUID } from "@/utils/id";
import type { Bookmark } from "@/timeline";
import {
	Popover,
	PopoverAnchor,
	PopoverContent,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { ColorPicker } from "@/components/ui/color-picker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { uppercase } from "@/utils/string";
import { clamp, formatNumberForDisplay } from "@/utils/math";
import { timelineTimeToPixels, timelineTimeToSnappedPixels } from "@/timeline";
import {
	type MediaTime,
	mediaTimeFromSeconds,
	mediaTimeToSeconds,
	snapSeekMediaTime,
	subMediaTime,
	ZERO_MEDIA_TIME,
} from "@/wasm";

const MIN_BOOKMARK_WIDTH_PX = 2;
const BOOKMARK_MARKER_WIDTH_PX = 12;
const BOOKMARK_MARKER_HEIGHT_PX = 15;
const BOOKMARK_HALF_WIDTH_PX = BOOKMARK_MARKER_WIDTH_PX / 2;
const BOOKMARK_MARKER_CLIP_PATH =
	"polygon(50% 100%, 12% 72%, 12% 10%, 88% 10%, 88% 72%)";

const OUTDATED_TEXT = {
	elementsGone: "bookmark.outdatedElementsGone",
	newerMedia: "bookmark.outdatedNewerMedia",
	emptySpan: "bookmark.outdatedEmptySpan",
} as const satisfies Record<NoteOutdatedReason, string>;

function seekToBookmarkTime({
	editor,
	time,
}: {
	editor: EditorCore;
	time: MediaTime;
}) {
	const activeProject = editor.project.getActive();
	const duration = editor.timeline.getTotalDuration();
	const rate = activeProject?.settings.fps ?? DEFAULT_FPS;
	const snappedTime = snapSeekMediaTime({ time, duration, fps: rate });
	editor.playback.seek({ time: snappedTime });
}

interface TimelineBookmarksRowProps {
	zoomLevel: number;
	dynamicTimelineWidth: number;
	dragState: BookmarkDragState;
	onBookmarkPointerDown: (params: {
		event: React.PointerEvent;
		bookmark: Bookmark;
	}) => void;
	handleWheel: (event: React.WheelEvent) => void;
	handleTimelineContentClick: (event: React.MouseEvent) => void;
	handleRulerTrackingPointerDown: (event: React.PointerEvent) => void;
	handleRulerPointerDown: (event: React.PointerEvent) => void;
}

export function TimelineBookmarksRow({
	zoomLevel,
	dynamicTimelineWidth,
	dragState,
	onBookmarkPointerDown,
	handleWheel,
	handleTimelineContentClick,
	handleRulerTrackingPointerDown,
	handleRulerPointerDown,
}: TimelineBookmarksRowProps) {
	const { t } = useI18n();
	const scene = useEditor((e) => e.scenes.getActiveScene());
	const promotedKeys = useRef(new Map<string, string>());
	const assignedKeys = new Set(scene.bookmarks.flatMap(({ id }) =>
		id ? [promotedKeys.current.get(id) ?? id] : [],
	));

	return (
		<div
			className="relative flex-1 overflow-hidden"
			style={{ height: TIMELINE_BOOKMARK_ROW_HEIGHT_PX }}
		>
			{/* Not a button: it holds the bookmark buttons, and buttons cannot be nested. */}
			<div
				role="presentation"
				className="relative w-full cursor-default touch-none select-none"
				style={{
					height: TIMELINE_BOOKMARK_ROW_HEIGHT_PX,
					width: `${dynamicTimelineWidth}px`,
				}}
				onWheel={handleWheel}
				onClick={(event) => {
					if (!event.currentTarget.contains(event.target as Node)) return;
					handleTimelineContentClick(event);
				}}
				onPointerDown={(event) => {
					if (!event.currentTarget.contains(event.target as Node)) return;
					handleRulerPointerDown(event);
					handleRulerTrackingPointerDown(event);
				}}
			>
				{scene.bookmarks.map((bookmark, index) => {
					let key = bookmark.id
						? promotedKeys.current.get(bookmark.id) ?? bookmark.id
						: `bookmark-${bookmark.time}-${index}`;
					// A promoted bookmark may have moved away from this legacy slot.
					if (!bookmark.id) {
						while (assignedKeys.has(key)) key += ":legacy";
					}
					return (
						<TimelineBookmark
							key={`${scene.id}:${key}`}
							bookmark={bookmark}
							zoomLevel={zoomLevel}
							dragState={dragState}
							onBookmarkPointerDown={onBookmarkPointerDown}
							onAssignId={(id) => promotedKeys.current.set(id, key)}
						/>
					);
				})}
			</div>
		</div>
	);
}

function TimelineBookmark({
	bookmark,
	zoomLevel,
	dragState,
	onBookmarkPointerDown,
	onAssignId,
}: {
	bookmark: Bookmark;
	zoomLevel: number;
	dragState: BookmarkDragState;
	onAssignId: (id: string) => void;
	onBookmarkPointerDown: (params: {
		event: React.PointerEvent;
		bookmark: Bookmark;
	}) => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const duration = editor.timeline.getTotalDuration();
	const [isPopoverOpen, setIsPopoverOpen] = useState(false);
	const [hovered, setHovered] = useState(false);
	// A note just asked for opens with its text selected, so typing replaces it.
	const requested = useRequestedNote((state) => state.id);
	const [selectNote, setSelectNote] = useState(false);
	const noteRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (!bookmark.id || requested !== bookmark.id) return;
		useRequestedNote.setState({ id: null });
		setSelectNote(true);
		setIsPopoverOpen(true);
	}, [requested, bookmark.id]);
	useEffect(() => {
		if ((!hovered && !isPopoverOpen) || !bookmark.box) return;
		const shown = { ...areaTarget(editor, bookmark.time), bookmark };
		const field = isPopoverOpen ? "shown" : "hovered";
		useBookmarkArea.setState({ [field]: shown });
		return () => {
			if (useBookmarkArea.getState()[field] === shown) useBookmarkArea.setState({ [field]: null });
		};
	}, [editor, hovered, isPopoverOpen, bookmark]);

	// A note written about clips that changed since: shown faded, and the popover says why.
	const outdated = useEditor((e) => {
		const scene = e.scenes.getActiveSceneOrNull();
		if (!scene) return "";
		const assets = e.media.getAssets();
		return noteOutdatedReasons({ bookmark, tracks: scene.tracks, mediaTime: (id) => assets.find((asset) => asset.id === id)?.file?.lastModified }).join(",");
	});

	const isDragging = dragState.isDragging && dragState.bookmark === bookmark;

	const displayTime = isDragging ? dragState.currentTime : bookmark.time;
	const time = bookmark.time;
	const bookmarkDuration = bookmark.duration ?? ZERO_MEDIA_TIME;
	const durationWidth =
		bookmarkDuration > 0
			? timelineTimeToPixels({ time: bookmarkDuration, zoomLevel })
			: 0;
	const hasDurationRange = durationWidth > MIN_BOOKMARK_WIDTH_PX;
	const bookmarkWidth = BOOKMARK_MARKER_WIDTH_PX + Math.max(durationWidth, 0);
	const left = timelineTimeToSnappedPixels({ time: displayTime, zoomLevel });
	const bookmarkLeft = left - BOOKMARK_HALF_WIDTH_PX;
	const rightHalfLeft = BOOKMARK_HALF_WIDTH_PX + Math.max(durationWidth, 0);
	const iconColor = bookmark.resolved ? "#888888" : bookmark.color ?? (bookmark.author === "agent" ? "#e88b35" : DEFAULT_TIMELINE_BOOKMARK_COLOR);

	const handleSeek = () => seekToBookmarkTime({ editor, time });

	const handleClick = (event: React.MouseEvent) => {
		event.preventDefault();
		event.stopPropagation();
		if (event.detail === 2) {
			setIsPopoverOpen(true);
		} else {
			handleSeek();
		}
	};

	// Keyboard users cannot double-click: Enter seeks and opens the editor, Space only seeks.
	const handleKeyDown = (event: React.KeyboardEvent) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		handleSeek();
		if (event.key === "Enter") setIsPopoverOpen(true);
	};

	// The mouse, a finger or a pen: the bookmark drags with any of them.
	const handlePointerDown = (event: React.PointerEvent) => {
		event.stopPropagation();
		if (event.button !== 0) return;
		onBookmarkPointerDown({ event, bookmark });
		event.preventDefault();
	};

	return (
		<Popover
			open={isPopoverOpen}
			onOpenChange={(open) => {
				setIsPopoverOpen(open);
				if (!open) setSelectNote(false);
			}}
		>
			<PopoverAnchor asChild>
				<button
					aria-haspopup="dialog"
					className="absolute top-0 h-full min-w-0.5 border-0 bg-transparent p-0 before:absolute before:inset-y-0 before:-inset-x-2.5 before:content-['']"
					aria-label={`${t(bookmark.author === "agent" ? "bookmark.agentNote" : "bookmark.bookmarkAt", {
						time: formatNumberForDisplay({ value: mediaTimeToSeconds({ time }), fractionDigits: 1 }),
					})}${awaitingReview(bookmark) ? `, ${t("review.needs")}` : ""}${outdated ? `, ${t("bookmark.outdatedLabel")}` : ""}`}
					data-outdated={outdated || undefined}
					data-needs-answer={awaitingReview(bookmark) || undefined}
					style={{
						left: `${bookmarkLeft}px`,
						width: `${bookmarkWidth}px`,
						...(outdated ? { opacity: 0.55 } : {}),
					}}
					type="button"
					onPointerEnter={() => setHovered(true)}
					onPointerLeave={() => setHovered(false)}
					onFocus={() => setHovered(true)}
					onBlur={() => setHovered(false)}
					onPointerDown={handlePointerDown}
					onClick={handleClick}
					onKeyDown={handleKeyDown}
				>
					{hasDurationRange ? (
						<div
							className="absolute opacity-30"
							style={{
								top: 1.5,
								height: BOOKMARK_MARKER_HEIGHT_PX - 2.5,
								left: BOOKMARK_HALF_WIDTH_PX,
								width: durationWidth,
								backgroundColor: iconColor,
							}}
						/>
					) : null}
					<div
						className="absolute top-0 overflow-hidden"
						style={{
							left: 0,
							width: BOOKMARK_HALF_WIDTH_PX,
							height: BOOKMARK_MARKER_HEIGHT_PX,
						}}
					>
						<div
							className="absolute inset-0"
							style={{
								width: BOOKMARK_MARKER_WIDTH_PX,
								height: BOOKMARK_MARKER_HEIGHT_PX,
								clipPath: BOOKMARK_MARKER_CLIP_PATH,
								backgroundColor: "hsl(var(--background))",
							}}
						/>
						<div
							className="absolute"
							style={{
								top: 1,
								left: 1,
								width: BOOKMARK_MARKER_WIDTH_PX - 2,
								height: BOOKMARK_MARKER_HEIGHT_PX - 2,
								clipPath: BOOKMARK_MARKER_CLIP_PATH,
								backgroundColor: iconColor,
							}}
						/>
					</div>
					<div
						className="absolute top-0 overflow-hidden"
						style={{
							left: rightHalfLeft,
							width: BOOKMARK_HALF_WIDTH_PX,
							height: BOOKMARK_MARKER_HEIGHT_PX,
						}}
					>
						<div
							className="absolute top-0"
							style={{
								left: -BOOKMARK_HALF_WIDTH_PX,
								width: BOOKMARK_MARKER_WIDTH_PX,
								height: BOOKMARK_MARKER_HEIGHT_PX,
								clipPath: BOOKMARK_MARKER_CLIP_PATH,
								backgroundColor: "hsl(var(--background))",
							}}
						/>
						<div
							className="absolute"
							style={{
								top: 1,
								left: 1 - BOOKMARK_HALF_WIDTH_PX,
								width: BOOKMARK_MARKER_WIDTH_PX - 2,
								height: BOOKMARK_MARKER_HEIGHT_PX - 2,
								clipPath: BOOKMARK_MARKER_CLIP_PATH,
								backgroundColor: iconColor,
							}}
						/>
					</div>
					{/* Waiting for the person's Keep or Reject: a dot no other note has, inside the ruler row, with a dark edge against the pin. */}
					{awaitingReview(bookmark) ? (
						<span
							aria-hidden="true"
							data-review-dot=""
							className="absolute top-0 size-1.5 rounded-full bg-amber-400 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]"
							style={{ left: BOOKMARK_HALF_WIDTH_PX - 3 }}
						/>
					) : null}
				</button>
			</PopoverAnchor>
			<PopoverContent
				className="w-64 flex flex-col gap-3 p-3"
				align="start"
				side="bottom"
				sideOffset={8}
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					if (selectNote) {
						noteRef.current?.focus({ preventScroll: true });
						noteRef.current?.select();
					}
					if (bookmark.box) {
						editor.playback.pause();
						handleSeek();
					}
				}}
			>
				<BookmarkPopoverContent
					bookmark={bookmark}
					time={time}
					timelineDuration={duration}
					onPopoverClose={() => setIsPopoverOpen(false)}
					onAssignId={onAssignId}
					noteRef={noteRef}
					outdated={outdated}
				/>
			</PopoverContent>
		</Popover>
	);
}

function BookmarkPopoverContent({
	bookmark,
	time,
	timelineDuration,
	onPopoverClose,
	onAssignId,
	noteRef,
	outdated,
}: {
	bookmark: Bookmark;
	time: MediaTime;
	timelineDuration: MediaTime;
	onPopoverClose: () => void;
	onAssignId: (id: string) => void;
	noteRef: React.RefObject<HTMLInputElement | null>;
	/** Why the note may be outdated, comma-separated; empty when it is not. */
	outdated: string;
}) {
	const { t } = useI18n();
	const fieldId = useId();
	const editor = useEditor();
	useSyncExternalStore(editor.voiceOver.subscribe, editor.voiceOver.getSnapshot, editor.voiceOver.getServerSnapshot);
	const committedColor = (bookmark.color ?? DEFAULT_TIMELINE_BOOKMARK_COLOR)
		.replace("#", "")
		.toUpperCase();
	const [draftColorHex, setDraftColorHex] = useState(
		committedColor,
	);

	useEffect(() => {
		setDraftColorHex(committedColor);
	}, [committedColor]);

	const handleRemove = () => {
		editor.scenes.removeBookmark({ time, bookmark });
		onPopoverClose();
	};

	const handleUpdate = ({
		note,
		color,
		duration,
	}: Partial<Omit<Bookmark, "time">>) => {
		const updates: Partial<Omit<Bookmark, "time">> = {};
		if (note !== undefined && note !== bookmark.note) {
			updates.note = note;
			if (!bookmark.id) {
				updates.id = generateUUID();
				onAssignId(updates.id);
				updates.author = "user";
				updates.createdAt = new Date().toISOString();
				updates.resolved = false;
			}
		}
		if (
			color !== undefined &&
			color.toUpperCase() !== (bookmark.color ?? "").toUpperCase()
		) {
			updates.color = color;
		}
		if (duration !== undefined && duration !== bookmark.duration) {
			updates.duration = duration;
		}
		if (Object.keys(updates).length === 0) return;
		editor.scenes.updateBookmark({ time, bookmark, updates });
	};
	const maxDuration = mediaTimeToSeconds({
		time:
			timelineDuration > time
				? subMediaTime({ a: timelineDuration, b: time })
				: ZERO_MEDIA_TIME,
	});
	const durationSeconds = mediaTimeToSeconds({
		time: bookmark.duration ?? ZERO_MEDIA_TIME,
	});

	return (
		<>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${fieldId}-note`} className="text-xs">{t("bookmark.note")}</Label>
				<Input
					ref={noteRef}
					id={`${fieldId}-note`}
					placeholder={t("bookmark.addNote")}
					value={bookmark.note ?? ""}
					onChange={(event) => handleUpdate({ note: event.currentTarget.value })}
					// Each keystroke is saved as an Undo step: Ctrl+Z takes back the last one, not the whole note.
					data-editor-undo=""
					className="h-8 text-sm"
				/>
			</div>
			<div className="flex flex-col gap-2">
				<Label className="text-xs">{t("common.color")}</Label>
				<div className="relative">
					<ColorPicker
						label={t("common.color")}
						beginDragGesture={editor.timeline.beginPreviewGesture}
						onDragCancel={(color) => setDraftColorHex(uppercase({ string: color }))}
						value={uppercase({ string: draftColorHex })}
						onChange={(color) => setDraftColorHex(uppercase({ string: color }))}
						onChangeEnd={(color) =>
							handleUpdate({ color: `#${uppercase({ string: color })}` })
						}
						className="bg-background border"
					/>
					{bookmark.color &&
						bookmark.color.replace(/^#/, "").toUpperCase() !==
							DEFAULT_TIMELINE_BOOKMARK_COLOR.replace(
								/^#/,
								"",
							).toUpperCase() && (
							<Button
								type="button"
								variant="text"
								size="text"
								aria-label={t("bookmark.resetColor")}
								className="absolute pointer-coarse:absolute top-1/2 right-1 -translate-y-1/2 mr-1"
								onClick={() =>
									editor.scenes.updateBookmark({
										time,
										bookmark,
										updates: { color: undefined },
									})
								}
							>
								<HugeiconsIcon
									icon={ArrowTurnBackwardIcon}
									className="!size-3.5"
								/>
							</Button>
						)}
				</div>
			</div>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${fieldId}-duration`} className="text-xs">{t("common.duration")}</Label>
				<div className="flex items-center gap-1.5">
					<Input
						id={`${fieldId}-duration`}
						type="number"
						min={0}
						step={0.1}
						value={durationSeconds}
						onChange={(event) => {
							const parsed = parseFloat(event.target.value);
							const value = Number.isNaN(parsed)
								? 0
								: clamp({
										value: parsed,
										min: 0,
										max: maxDuration,
									});
							handleUpdate({
								duration: mediaTimeFromSeconds({ seconds: value }),
							});
						}}
						className="h-8 text-sm"
						containerClassName="w-full"
					/>
				</div>
			</div>
			{outdated && (
				<p role="note" className="text-muted-foreground text-xs" data-outdated-reasons={outdated}>
					{t("bookmark.outdated")}{" "}
					{outdated.split(",").map((reason) => t(OUTDATED_TEXT[reason as NoteOutdatedReason])).join(" ")}
				</p>
			)}
			{bookmark.replies?.map((reply) => <div key={reply.id} className="text-xs"><strong>{t("bookmark.author", { author: t(reply.author === "agent" ? "bookmark.agent" : "bookmark.user") })}</strong> {reply.text}</div>)}
			{reviewLabel(bookmark) && <p className="text-xs font-medium" data-review={bookmark.review}>{t(reviewLabel(bookmark)!)}</p>}
			{awaitingReview(bookmark)
				? <ReviewAnswer bookmark={bookmark} onAnswer={(updates) => editor.scenes.updateBookmark({ time, bookmark, updates })} onReject={() => void rejectEdit(editor, bookmark)} onPlay={() => auditionNote(editor, bookmark)} />
				: awaitingUndo(bookmark)
				? <KeepAfterAll bookmark={bookmark} onAnswer={(updates) => editor.scenes.updateBookmark({ time, bookmark, updates })} />
				: bookmark.note && <Button type="button" variant="outline" size="sm" onClick={() => editor.scenes.updateBookmark({ time, bookmark, updates: resolvedToggle(bookmark) })}>{bookmark.resolved ? t("bookmark.reopen") : t("bookmark.resolve")}</Button>}
			{bookmark.author === "agent" && <span className="text-xs">{t("bookmark.agent")}</span>}
			<Button type="button" variant="outline" size="sm" disabled={editor.voiceOver.isCapturing()} onClick={() => {
				onPopoverClose();
				startBookmarkArea(editor, time, bookmark);
			}}>{t("bookmark.pointArea")}</Button>
			{/* A note waiting for an answer or an undo is not deleted unseen: answer it first. */}
			{!awaitingAnswer(bookmark) && <Button
				type="button"
				variant="outline"
				size="sm"
				className="text-destructive hover:bg-destructive/10"
				onClick={handleRemove}
				onKeyDown={(event) => {
					if (event.key === "Enter" || event.key === " ") {
						handleRemove();
					}
				}}
				aria-label={t("bookmark.delete")}
			>
				<HugeiconsIcon icon={Delete02Icon} className="!size-3.5" />
				{t("common.delete")}
			</Button>}
		</>
	);
}
