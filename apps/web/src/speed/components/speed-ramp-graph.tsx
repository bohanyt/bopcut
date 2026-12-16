"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { MAX_RETIME_RATE, MIN_RETIME_RATE } from "@/retime/rate";
import { changeSpeedPoint, type RampClip } from "@/retime/ramp";
import type { RetimeConfig, SpeedPoint } from "@/timeline/types";
import { finishFocusedField } from "@/utils/browser";
import { formatNumberForDisplay } from "@/utils/math";
import { cn } from "@/utils/ui";
import { speedLabel } from "./speed-input";
import { dragPoint, nudgePoint, playheadSource, RAMP_GRID, RAMP_WIDTH, rampPath, rateToY, secondsIntoClip, timeToX, xToTime, type PlacedPoint, type RampView } from "./speed-ramp-view";

export type TimedRampClip = RampClip & { startTime: number };

const HEIGHT = 400;
/** A press that moved less than this is a click: it picks the point. */
const CLICK_SLOP_PX = 3;

/**
 * The speed of a clip over the part of its media it plays, with its points to drag. `clip` is drawn;
 * `saved` gives the clip without what a drag or a typed value previews, which each change starts from.
 */
export function SpeedRampGraph({ clip, saved, view, shown, selected, onSelect, onDrag, onDrop, onCancel, onChange, onAdd, onRemove }: {
	clip: TimedRampClip;
	saved: () => TimedRampClip;
	view: RampView;
	/** The points to draw. */
	shown: readonly PlacedPoint[];
	selected: number | null;
	onSelect: (index: number) => void;
	onDrag: (retime: RetimeConfig) => void;
	onDrop: (retime: RetimeConfig) => void;
	onCancel: () => void;
	onChange: (retime: RetimeConfig) => void;
	onAdd: (time: number) => void;
	onRemove: (index: number) => void;
}) {
	const { t } = useI18n();
	const { timeline, playback } = useEditor();
	const plotRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{
		index: number; pointerId: number; x: number; y: number; from: SpeedPoint; last: SpeedPoint; fine: boolean;
		retime: RetimeConfig; next: RetimeConfig | null; playhead: number | null; gesture: PreviewGesture;
	} | null>(null);
	const [dragging, setDragging] = useState(false);
	const path = useMemo(() => rampPath({ clip, view, height: HEIGHT }), [clip, view]);
	const normal = rateToY(1) * HEIGHT;

	// The panel can go away under a drag (the clip is deleted from elsewhere): its preview goes too.
	useEffect(() => () => drag.current?.gesture.cancel(), []);

	const onPointerDown = (index: number) => (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || drag.current) return;
		event.preventDefault();
		// A speed being typed is saved first, and the drag starts from it.
		finishFocusedField(event.currentTarget);
		event.currentTarget.focus({ preventScroll: true });
		event.currentTarget.setPointerCapture(event.pointerId);
		onSelect(index);
		const start = saved();
		const point = start.retime?.points?.[index];
		if (!start.retime || !point) return;
		const gesture = timeline.beginPreviewGesture(() => {
			drag.current = null;
			setDragging(false);
			onCancel();
		});
		drag.current = {
			index, pointerId: event.pointerId, x: event.clientX, y: event.clientY, from: point, last: point, fine: event.shiftKey,
			retime: start.retime, next: null, playhead: playheadSource(start, playback.getCurrentTime()), gesture,
		};
	};
	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		const rect = plotRef.current?.getBoundingClientRect();
		if (!current || current.pointerId !== event.pointerId || !rect) return;
		// Shift pressed or let go mid-drag: carry on from here at the new speed, without a jump.
		if (event.shiftKey !== current.fine) Object.assign(current, { from: current.last, x: event.clientX, y: event.clientY, fine: event.shiftKey });
		const dx = event.clientX - current.x;
		const dy = event.clientY - current.y;
		if (!current.next && Math.hypot(dx, dy) < CLICK_SLOP_PX) return;
		const change = dragPoint({ start: current.from, dx, dy, width: rect.width, height: rect.height, view, playhead: current.playhead, fine: current.fine });
		current.last = { ...current.last, ...change };
		current.next = changeSpeedPoint({ retime: current.retime, index: current.index, change });
		setDragging(true);
		onDrag(current.next);
	};
	const endDrag = (event: PointerEvent<HTMLDivElement>, keep: boolean) => {
		const current = drag.current;
		if (!current || current.pointerId !== event.pointerId) return;
		if (!keep) {
			current.gesture.cancel();
			return;
		}
		drag.current = null;
		setDragging(false);
		current.gesture.finish();
		if (current.next) onDrop(current.next);
	};
	const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLDivElement>) => {
		// After a click the arrows stay the editor's frame steps, which took the key already.
		if (event.defaultPrevented || drag.current || event.ctrlKey || event.metaKey || event.altKey) return;
		if ((event.key === "Delete" || event.key === "Backspace") && !event.shiftKey) {
			event.preventDefault();
			// Held, it would take every point in turn.
			if (!event.repeat) onRemove(index);
			return;
		}
		const { retime } = saved();
		const point = retime?.points?.[index];
		const change = point && nudgePoint({ point, key: event.key, shift: event.shiftKey, view });
		if (!retime || !change) return;
		event.preventDefault();
		onSelect(index);
		onChange(changeSpeedPoint({ retime, index, change }));
	};
	const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
		if ((event.target as Element).closest("[data-ramp-point]")) return;
		const rect = event.currentTarget.getBoundingClientRect();
		onAdd(xToTime(view, (event.clientX - rect.left) / Math.max(1, rect.width)));
	};

	const seconds = (time: number) => formatNumberForDisplay({ value: secondsIntoClip(clip, time), maxFractionDigits: 2 });
	const held = dragging ? shown.find(({ index }) => index === selected) : undefined;

	return (
		<div
			role="group"
			aria-label={t("properties.rampGraph")}
			title={t("properties.rampGraphHint")}
			className="bg-muted/40 relative h-40 w-full overflow-hidden rounded-md border select-none"
			data-ramp-graph=""
		>
			{/* Room at the sides for the labels and for the points at the clip's ends. */}
			<div ref={plotRef} className="absolute inset-y-3 right-3.5 left-10 touch-manipulation" data-ramp-plot="" onDoubleClick={onDoubleClick}>
				<svg className="absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${RAMP_WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
					{RAMP_GRID.map((rate) => (
						<line
							key={rate} x1={0} x2={RAMP_WIDTH} y1={rateToY(rate) * HEIGHT} y2={rateToY(rate) * HEIGHT}
							className={rate === 1 ? "stroke-muted-foreground/50" : "stroke-border"} strokeDasharray={rate === 1 ? undefined : "2 4"}
							strokeWidth={1} vectorEffect="non-scaling-stroke"
						/>
					))}
					<path d={`${path} L${RAMP_WIDTH} ${normal} L0 ${normal} Z`} className="fill-primary/10" />
					<path d={path} fill="none" className="stroke-primary" strokeWidth={2} vectorEffect="non-scaling-stroke" />
				</svg>
				{RAMP_GRID.map((rate) => (
					<span
						key={rate}
						className={cn("pointer-events-none absolute -left-9 w-7 -translate-y-1/2 text-[10px] leading-none", rate === 1 ? "text-foreground" : "text-muted-foreground")}
						style={{ top: `${rateToY(rate) * 100}%` }}
					>
						{speedLabel(rate)}
					</span>
				))}
				<PlayheadLine clip={clip} view={view} />
				{shown.map(({ index, point }) => {
					const isSelected = index === selected;
					return (
						<div
							key={index}
							role="slider"
							tabIndex={0}
							data-ramp-point={index}
							data-control-keys="arrows delete"
							aria-orientation="vertical"
							aria-label={t("properties.rampPoint", { number: index + 1 })}
							aria-valuemin={MIN_RETIME_RATE}
							aria-valuemax={MAX_RETIME_RATE}
							aria-valuenow={point.rate}
							aria-valuetext={t("properties.rampPointAt", { rate: speedLabel(point.rate), seconds: seconds(point.time) })}
							aria-current={isSelected || undefined}
							className={cn(
								"focus-visible:ring-ring absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 active:cursor-grabbing",
								// A finger gets a wider area; the point looks the same.
								"pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']",
								isSelected ? "z-20" : "z-10",
							)}
							style={{ left: `${timeToX(view, point.time) * 100}%`, top: `${rateToY(point.rate) * 100}%` }}
							onFocus={() => onSelect(index)}
							onPointerDown={onPointerDown(index)}
							onPointerMove={onPointerMove}
							onPointerUp={(event) => endDrag(event, true)}
							onPointerCancel={(event) => endDrag(event, false)}
							onLostPointerCapture={(event) => endDrag(event, true)}
							onKeyDown={onKeyDown(index)}
						>
							<span className={cn("border-primary block rounded-full border-2 shadow-sm", isSelected ? "bg-primary ring-foreground/70 size-3.5 ring-2" : "bg-background size-3")} />
						</div>
					);
				})}
				{held && (
					<span
						className="bg-popover text-popover-foreground pointer-events-none absolute z-30 -translate-x-1/2 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap shadow"
						// Out of the way of the point: at the bottom while it is near the top.
						style={{ left: `${Math.min(80, Math.max(20, timeToX(view, held.point.time) * 100))}%`, ...(rateToY(held.point.rate) < 0.35 ? { bottom: 0 } : { top: 0 }) }}
						data-ramp-readout=""
					>
						{t("properties.rampPointAt", { rate: speedLabel(held.point.rate), seconds: seconds(held.point.time) })}
					</span>
				)}
			</div>
		</div>
	);
}

/** Where the playhead is on the curve: moved by the playhead itself, without drawing the panel again, and only in view. */
function PlayheadLine({ clip, view }: { clip: TimedRampClip; view: RampView }) {
	const { playback } = useEditor();
	const ref = useRef<HTMLSpanElement>(null);
	const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");

	useEffect(() => {
		const graph = ref.current?.parentElement;
		if (!graph || typeof IntersectionObserver === "undefined") return;
		// A folded section clips the graph to no height, which can still count as touching the view: ask for some of it.
		const observer = new IntersectionObserver(([entry]) => setInView((entry?.intersectionRatio ?? 0) >= 0.05), { threshold: [0, 0.05] });
		observer.observe(graph);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		if (!inView) return;
		const place = () => {
			const line = ref.current;
			if (!line) return;
			const time = playheadSource(clip, playback.getCurrentTime());
			// Zoomed in, the playhead can be on the clip and not here.
			const here = time !== null && time >= view.from && time <= view.to;
			line.hidden = !here;
			if (here) line.style.left = `${timeToX(view, time) * 100}%`;
		};
		place();
		return playback.subscribeTime(place);
	}, [playback, clip, view, inView]);

	return <span ref={ref} hidden aria-hidden="true" className="bg-foreground/60 pointer-events-none absolute -inset-y-3 w-px -translate-x-1/2" data-ramp-playhead="" />;
}
