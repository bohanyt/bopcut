"use client";

// The transitions into the clips of a track, drawn over the cut on the clip's row: a flash or dip
// centred on it, a crossfade or slide from it into the clip, with its kind's icon and name when it is
// wide enough. The strip along its top opens its picker (the rest leaves the clips under it to select,
// drag and trim); its edges drag to change the length, up to what fits there, applied with the
// transition op when the drag ends (one Undo step).
import { memo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Exchange01Icon } from "@hugeicons/core-free-icons";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";
import { getTimelinePixelsPerSecond } from "@/timeline";
import { clipTransitionOf, MAX_TRANSITION_SECONDS, transitionRoom, type TransitionSpan } from "@/timeline/transition-link";
import { TICKS_PER_SECOND } from "@/wasm";
import { TIMELINE_LAYERS } from "./layers";
import { applyClipTransition, TRANSITION_MENU_GROUPS } from "./transition-menu";
import { TransitionPickerPopover } from "./transition-picker";

/** Narrower than this (px), a span has no handles: they would cover the clips' trim handles at the cut. */
const MIN_HANDLE_SPAN_PX = 14;
/** From this wide (px), a span shows its kind's icon; from the second, its name too. */
const LABEL_ICON_PX = 28;
const LABEL_NAME_PX = 56;

type Side = "left" | "right";

const centred = (span: TransitionSpan) => span.type === "flash" || span.type === "dip";

/** The span a transition of `seconds` covers around its cut, in seconds. */
function spanOf(span: TransitionSpan, seconds: number): { start: number; end: number } {
	const cut = span.cut / TICKS_PER_SECOND;
	return centred(span) ? { start: Math.max(0, cut - seconds / 2), end: cut + seconds / 2 } : { start: cut, end: cut + seconds };
}

export const TransitionSpans = memo(function TransitionSpans({
	spans,
	zoomLevel,
	editable,
	pickable,
}: {
	spans: TransitionSpan[];
	zoomLevel: number;
	/** False on a locked track: the spans show, without handles. */
	editable: boolean;
	/** The clips whose transition can be changed (not locked, on a shown track): their spans open a picker. */
	pickable: ReadonlySet<string>;
}) {
	const editor = useEditor();
	const { t } = useI18n();
	const [dragging, setDragging] = useState<{ clipId: string; seconds: number } | null>(null);
	const [hovered, setHovered] = useState<string | null>(null);
	const pixelsPerSecond = getTimelinePixelsPerSecond({ zoomLevel });
	const frameSeconds = () => {
		const fps = editor.project.getActiveOrNull()?.settings.fps;
		return fps ? fps.denominator / fps.numerator : 1 / 30;
	};
	/** The longest the transition can be here (seconds): the clip's length, and for a continuation the footage left. */
	const longest = (span: TransitionSpan) => {
		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		const fps = editor.project.getActiveOrNull()?.settings.fps;
		const room = tracks && fps ? transitionRoom({ tracks, scenes: editor.scenes.getScenes(), elementId: span.clipId, fps }) : null;
		const limit = room && (centred(span) ? room.any : room.continuation);
		return limit || MAX_TRANSITION_SECONDS;
	};
	// A length in seconds on whole frames, at least two and at most `max` (the op's longest).
	const snapped = (seconds: number, max = MAX_TRANSITION_SECONDS) => {
		const frame = frameSeconds();
		return Math.min(Math.floor(max / frame + 1e-9) * frame, Math.max(2 * frame, Math.round(seconds / frame) * frame));
	};
	// A new length keeps the transition's other settings (a wipe's direction, a dip's colour).
	const apply = (span: TransitionSpan, seconds: number) => {
		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		const own = tracks ? clipTransitionOf({ tracks, elementId: span.clipId }) : null;
		void applyClipTransition({
			editor, t, elementId: span.clipId, trackId: span.trackId, type: span.type, duration: seconds, easing: span.easing,
			...(own?.type === span.type && own.params && { params: own.params }),
			...(own?.type === span.type && own.color && { color: own.color }),
		});
	};

	const startDrag = (event: React.PointerEvent<HTMLDivElement>, span: TransitionSpan, side: Side) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const handle = event.currentTarget;
		handle.setPointerCapture(event.pointerId);
		const startX = event.clientX;
		const from = span.duration / TICKS_PER_SECOND;
		const max = longest(span);
		let seconds = from;
		const move = (moveEvent: PointerEvent) => {
			const dx = (moveEvent.clientX - startX) / pixelsPerSecond;
			// A centred transition grows on both sides: an edge moved by dx changes it by twice that.
			const change = centred(span) ? (side === "right" ? 2 * dx : -2 * dx) : dx;
			seconds = snapped(from + change, Math.max(from, max));
			setDragging({ clipId: span.clipId, seconds });
		};
		const end = (endEvent: PointerEvent) => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", end);
			handle.removeEventListener("pointercancel", end);
			setDragging(null);
			if (endEvent.type === "pointerup" && Math.abs(seconds - from) > frameSeconds() / 2) apply(span, seconds);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", end);
		handle.addEventListener("pointercancel", end);
	};

	// Like any slider, on either edge: ArrowRight makes the transition longer, ArrowLeft shorter.
	const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, span: TransitionSpan) => {
		const grow = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
		if (!grow) return;
		event.preventDefault();
		event.stopPropagation();
		const from = span.duration / TICKS_PER_SECOND;
		const seconds = snapped(from + grow * frameSeconds() * (centred(span) ? 2 : 1), Math.max(from, longest(span)));
		if (Math.abs(seconds - from) > frameSeconds() / 2) apply(span, seconds);
	};

	const kindLabel = (span: TransitionSpan) => {
		const kind = TRANSITION_MENU_GROUPS.flat().find(({ type }) => type === span.type);
		return kind ? t(kind.labelKey) : span.type;
	};

	return (
		<>
			{spans.map((span) => {
				const seconds = dragging?.clipId === span.clipId ? dragging.seconds : span.duration / TICKS_PER_SECOND;
				const shown = dragging?.clipId === span.clipId ? spanOf(span, seconds) : { start: span.start / TICKS_PER_SECOND, end: span.end / TICKS_PER_SECOND };
				const left = shown.start * pixelsPerSecond;
				const width = Math.max(2, (shown.end - shown.start) * pixelsPerSecond);
				const sides: Side[] = !editable || width < MIN_HANDLE_SPAN_PX ? [] : centred(span) ? ["left", "right"] : ["right"];
				const active = dragging?.clipId === span.clipId || hovered === span.clipId;
				return (
					<div
						key={span.clipId}
						data-transition-span={span.clipId}
						data-transition-type={span.type}
						// While a cut is rolled or a clip slid, the transitions show again where they end up.
						className="pointer-events-none absolute inset-y-0 rounded-sm border border-white/75 bg-white/25 group-data-[fine-trim-drag]/tracks:invisible"
						style={{ left, width, zIndex: TIMELINE_LAYERS.trackContent + 1 }}
					>
						{editable && pickable.has(span.clipId) && (
							<TransitionPickerPopover
								clipId={span.clipId}
								trackId={span.trackId}
								trigger={
									<button
										type="button"
										data-transition-open={span.clipId}
										aria-label={t("transitionMenu.change", { kind: kindLabel(span) })}
										title={t("transitionMenu.change", { kind: kindLabel(span) })}
										className="pointer-events-auto absolute inset-x-0 top-0 h-3.5 cursor-pointer rounded-t-sm bg-white/45 outline-none hover:bg-white/80 focus-visible:ring-1 focus-visible:ring-white data-[state=open]:bg-white/80 pointer-coarse:h-6"
									/>
								}
							/>
						)}
						{width >= LABEL_ICON_PX && (
							<span
								aria-hidden
								data-transition-label={width >= LABEL_NAME_PX ? "name" : "icon"}
								className="pointer-events-none absolute inset-x-1 top-3.5 bottom-0 flex items-center justify-center gap-0.5 overflow-hidden text-[10px] leading-3 text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.8)] pointer-coarse:top-6"
							>
								<HugeiconsIcon icon={Exchange01Icon} className="size-3 shrink-0 drop-shadow" />
								{width >= LABEL_NAME_PX && <span className="truncate">{kindLabel(span)}</span>}
							</span>
						)}
						{active && (
							<span className="bg-background/90 text-foreground absolute -top-0.5 left-1/2 -translate-x-1/2 rounded px-1 text-[10px] leading-4 whitespace-nowrap shadow">
								{t("transitionMenu.seconds", { seconds: Math.round(seconds * 100) / 100 })}
							</span>
						)}
						{sides.map((side) => (
							<div
								key={side}
								role="slider"
								tabIndex={0}
								data-transition-handle={side}
								aria-label={t("transitionMenu.lengthHandle")}
								aria-orientation="horizontal"
								aria-valuemin={0}
								aria-valuemax={MAX_TRANSITION_SECONDS}
								aria-valuenow={Math.round(seconds * 100) / 100}
								aria-valuetext={t("transitionMenu.seconds", { seconds: Math.round(seconds * 100) / 100 })}
								className={cn(
									"pointer-events-auto absolute inset-y-0 w-1.5 cursor-ew-resize touch-none bg-white/85 outline-none focus-visible:bg-primary pointer-coarse:w-3",
									side === "left" ? "left-0 rounded-l-sm" : "right-0 rounded-r-sm",
								)}
								onPointerDown={(event) => startDrag(event, span, side)}
								onMouseDown={(event) => event.stopPropagation()}
								onClick={(event) => event.stopPropagation()}
								onPointerEnter={() => setHovered(span.clipId)}
								onPointerLeave={() => setHovered((current) => (current === span.clipId ? null : current))}
								onFocus={() => setHovered(span.clipId)}
								onBlur={() => setHovered((current) => (current === span.clipId ? null : current))}
								onKeyDown={(event) => onKeyDown(event, span)}
							/>
						))}
					</div>
				);
			})}
		</>
	);
});
