"use client";

import { useI18n } from "@/i18n/provider";
import type { PointerEventHandler } from "react";
import { useContainerSize } from "@/hooks/use-container-size";
import {
	getCenteredLineLeft,
	TIMELINE_INDICATOR_LINE_WIDTH_PX,
	timelineTimeToSnappedPixels,
} from "@/timeline";
import { useScrollPosition } from "@/timeline/hooks/use-scroll-position";
import {
	addMediaTime,
	maxMediaTime,
	mediaTime,
	subMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import { useEditor } from "@/editor/use-editor";
import { playheadAriaValue } from "@/timeline/controllers/playhead-controller";
import { TIMELINE_SCROLLBAR_SIZE_PX } from "./layout";
import { TIMELINE_LAYERS } from "./layers";
import { HugeiconsIcon } from "@hugeicons/react";
import { ScissorIcon } from "@hugeicons/core-free-icons";
import { invokeAction } from "@/actions";
import { splitsOnPlayhead } from "@/editor/editor-style";

interface TimelinePlayheadProps {
	zoomLevel: number;
	hasHorizontalScrollbar: boolean;
	tracksScrollRef: React.RefObject<HTMLDivElement | null>;
	timelineRef: React.RefObject<HTMLDivElement | null>;
	playheadRef: React.RefObject<HTMLDivElement | null>;
	onPointerDown: PointerEventHandler<HTMLButtonElement>;
	isSnappingToPlayhead?: boolean;
}

export function TimelinePlayhead({
	zoomLevel,
	hasHorizontalScrollbar,
	tracksScrollRef,
	timelineRef,
	playheadRef,
	onPointerDown,
	isSnappingToPlayhead = false,
}: TimelinePlayheadProps) {
	const { t, style } = useI18n();
	const editor = useEditor();
	const duration = editor.timeline.getTotalDuration();
	const { height: timelineHeight } = useContainerSize({ containerRef: timelineRef });
	const { height: tracksHeight } = useContainerSize({
		containerRef: tracksScrollRef,
	});
	const { scrollLeft } = useScrollPosition({ scrollRef: tracksScrollRef });

	const timelineContainerHeight =
		timelineHeight || tracksHeight || 400;
	const totalHeight = Math.max(
		0,
		timelineContainerHeight -
			(hasHorizontalScrollbar ? TIMELINE_SCROLLBAR_SIZE_PX - 5 : 0),
	);

	const currentTime = editor.playback.getCurrentTime();
	const centerPosition = timelineTimeToSnappedPixels({
		time: currentTime,
		zoomLevel,
	});
	const leftPosition =
		getCenteredLineLeft({ centerPixel: centerPosition }) - scrollLeft;

	const handlePlayheadKeyDown = (
		event: React.KeyboardEvent<HTMLDivElement>,
	) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

		event.preventDefault();
		const fps = editor.project.getActive().settings.fps;
		const ticksPerFrame = mediaTime({
			ticks: Math.round(
				(TICKS_PER_SECOND * fps.denominator) / fps.numerator,
			),
		});
		const direction = event.key === "ArrowRight" ? 1 : -1;
		const now = editor.playback.getCurrentTime();
		const nextTime =
			direction > 0
				? addMediaTime({ a: now, b: ticksPerFrame })
				: subMediaTime({ a: now, b: ticksPerFrame });

		editor.playback.seek({
			time: maxMediaTime({
				a: ZERO_MEDIA_TIME,
				b: duration < nextTime ? duration : nextTime,
			}),
		});
	};

	return (
		<div
			ref={playheadRef}
			role="slider"
			aria-label={t("timeline.playhead")}
			aria-valuemin={0}
			aria-valuemax={Number(playheadAriaValue(duration))}
			aria-valuenow={Number(playheadAriaValue(currentTime))}
			aria-valuetext={t("timeline.playheadAt", { seconds: playheadAriaValue(currentTime) })}
			tabIndex={0}
			// Its own layer: it moves on every frame of playback, and would have the timeline under it painted again.
			className="pointer-events-none absolute will-change-transform"
			style={{
				left: 0,
				transform: `translateX(${leftPosition}px)`,
				top: 0,
				height: `${totalHeight}px`,
				width: `${TIMELINE_INDICATOR_LINE_WIDTH_PX}px`,
				zIndex: TIMELINE_LAYERS.playhead,
			}}
			onKeyDown={handlePlayheadKeyDown}
		>
			<div data-playhead-line="" className="bg-primary pointer-events-none absolute left-0 h-full w-0.5" />

			{/* The slider above is the control; this is its grip. The 12 px dot takes touches 32 px wide. */}
			<span
				aria-hidden="true"
				data-playhead-grip=""
				title={t("timeline.dragPlayhead")}
				className={`pointer-events-auto absolute top-1 left-1/2 size-3 touch-none -translate-x-1/2 transform cursor-col-resize rounded-full border-2 shadow-xs before:absolute before:-inset-2.5 before:content-[''] ${isSnappingToPlayhead ? "bg-primary border-primary" : "bg-primary border-primary/50"}`}
				onPointerDown={onPointerDown}
			/>
			{splitsOnPlayhead(style) && (
				// For the mouse; the toolbar's Split is the one for the keyboard and screen readers.
				<span
					aria-hidden="true"
					data-playhead-split
					title={t("timeline.splitElement")}
					className="bg-primary text-primary-foreground pointer-events-auto absolute top-5 left-1/2 flex size-5 -translate-x-1/2 cursor-pointer items-center justify-center rounded-sm shadow-xs hover:brightness-110"
					onPointerDown={(event) => event.stopPropagation()}
					onMouseDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						event.stopPropagation();
						// As the toolbar's Split: the selected clips, else every clip under the playhead.
						invokeAction(editor.selection.getSelectedElements().length ? "split-selected" : "split", undefined, "mouseclick");
					}}
				>
					<HugeiconsIcon icon={ScissorIcon} className="size-3.5" />
				</span>
			)}
		</div>
	);
}
