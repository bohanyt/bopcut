"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, ArrowTurnBackwardIcon, Delete02Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { NumberField } from "@/components/ui/number-field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import { useEditor } from "@/editor/use-editor";
import { curvePoints, curveText, isStraight, MAX_CURVE_POINTS, STRAIGHT_CURVE, type CurvePoint } from "@/effects/curves/curve";
import {
	addPoint,
	addPointBeside,
	curvePath,
	dragPoint,
	firstPoint,
	fromLevel,
	isEndPoint,
	LEVELS,
	movePoint,
	nudgePoint,
	pressedLine,
	removePoint,
	toLevel,
	type PointChange,
} from "@/effects/curves/curve-view";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useI18n } from "@/i18n/provider";
import { finishFocusedField } from "@/utils/browser";
import { parseDecimalInput } from "@/utils/math";
import { cn } from "@/utils/ui";

/** The drawing box, stretched to the panel. */
const BOX = 1000;
/** A press that moved less than this is a click; a finger's tap wanders farther than a mouse's. */
const CLICK_SLOP_PX = 3;
const TAP_SLOP_PX = 10;
/** How close to the line a press adds a point. */
const MOUSE_REACH_PX = 9;
const FINGER_REACH_PX = 24;

/** Each curve in its channel's own color; the one for all three in the text's. `light` is the bright end of its scales. */
const CHANNEL_LOOKS: Record<string, { text: string; light: string }> = {
	red: { text: "text-red-600 dark:text-red-400", light: "#ff0000" },
	green: { text: "text-green-600 dark:text-green-400", light: "#00ff00" },
	blue: { text: "text-blue-600 dark:text-blue-400", light: "#0000ff" },
};
const ALL_CHANNELS_LOOK = { text: "text-foreground", light: "#ffffff" };
const lookOf = (key: string) => CHANNEL_LOOKS[key] ?? ALL_CHANNELS_LOOK;

export interface EditedCurve {
	/** The setting it is kept in. */
	key: string;
	label: string;
	/** As the project has it. */
	saved: string;
	/** As the preview shows it: with a change under way. */
	live: string;
}

/**
 * An effect's curves in one graph: one is edited, and the others that change something stay faintly behind it.
 * A press on the line adds a point, a drag moves one (off the graph takes it out), and the row below does the
 * same by buttons and typed levels, so nothing needs a steady hand. A drag previews and is saved once, on release.
 */
export function CurvesField({ curves, onPreview, onCommit }: {
	curves: readonly EditedCurve[];
	onPreview: (key: string, value: string) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	// It opens on a curve that does something.
	const [channel, setChannel] = useState(() => (curves.find(({ live }) => !isStraight(curvePoints(live))) ?? curves[0]).key);
	const curve = curves.find(({ key }) => key === channel) ?? curves[0];
	const points = useMemo(() => curvePoints(curve.live), [curve.live]);
	const [selected, setSelected] = useState(() => firstPoint(points));
	// The points under the pointer: the one being dragged off stays drawn, while the preview goes without it.
	const [held, setHeld] = useState<(PointChange & { off: boolean }) | null>(null);
	const [focused, setFocused] = useState<{ index: number } | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const latest = useCommittedRef({ curve, onPreview, onCommit });

	// A change that adds or removes a point moves the focus with it, so the next key goes to a point and not to
	// the clip. Once the new points are drawn.
	useEffect(() => {
		if (focused) rootRef.current?.querySelector<HTMLElement>(`[data-curve-point="${focused.index}"]`)?.focus({ preventScroll: true });
	}, [focused]);

	const shown = held?.points ?? points;
	// Undo can take the picked point away.
	const picked = held?.index ?? Math.min(selected, points.length - 1);

	/** The points every change starts from: without what a drag or a typed level previews. */
	const savedPoints = () => curvePoints(latest.current.curve.saved);
	const preview = (next: readonly CurvePoint[]) => latest.current.onPreview(latest.current.curve.key, curveText(next));
	/** Saves the curve as one Undo step; none when it is as it was. */
	const save = ({ points: next, index }: PointChange) => {
		setSelected(index);
		if (curveText(next) === curveText(savedPoints())) {
			timeline.discardPreview();
			return;
		}
		preview(next);
		latest.current.onCommit();
	};
	const saveAndFocus = (change: PointChange) => {
		save(change);
		setFocused({ index: change.index });
	};
	const full = () => toast.info(t("properties.curveFull", { count: MAX_CURVE_POINTS }), { id: "curve-full" });
	const add = (index: number) => {
		const from = savedPoints();
		const added = addPointBeside(from, index);
		if (added) saveAndFocus(added);
		else if (from.length >= MAX_CURVE_POINTS) full();
	};
	const remove = (index: number) => {
		const left = removePoint(savedPoints(), index);
		if (left) saveAndFocus({ points: left, index: index - 1 });
	};

	const label = curve.label;
	const straight = curveText(points) === STRAIGHT_CURVE;

	return (
		<div ref={rootRef} className="@container flex flex-col gap-2" data-curves-field={curve.key}>
			<ToggleGroup
				type="single"
				size="sm"
				className="w-full"
				aria-label={t("properties.curveChoice")}
				value={curve.key}
				onValueChange={(next) => {
					const chosen = curves.find(({ key }) => key === next);
					if (!chosen) return;
					setChannel(chosen.key);
					setSelected(firstPoint(curvePoints(chosen.live)));
				}}
			>
				{curves.map(({ key, label: name, live }) => {
					const bent = !isStraight(curvePoints(live));
					return (
						<ToggleGroupItem
							key={key}
							value={key}
							aria-label={bent ? t("properties.curveBent", { curve: name }) : name}
							// In a narrow panel the color goes above the name, so the name still fits.
							className="h-7 min-w-0 flex-1 gap-1.5 px-1 text-xs @max-[16rem]:h-9 @max-[16rem]:flex-col @max-[16rem]:gap-0.5 pointer-coarse:h-9"
							data-curve-channel={key}
							data-bent={bent || undefined}
						>
							{/* Filled once the curve changes something. */}
							<span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full border border-current", lookOf(key).text, bent && "bg-current")} />
							<span className="truncate">{name}</span>
						</ToggleGroupItem>
					);
				})}
			</ToggleGroup>
			<CurveGraph
				curve={curve}
				behind={curves.filter(({ key }) => key !== curve.key)}
				points={shown}
				picked={picked}
				off={held?.off ?? false}
				dragging={held !== null}
				savedPoints={savedPoints}
				onSelect={setSelected}
				onHold={(change) => {
					setHeld(change);
					if (change) preview(change.off ? change.points.filter((_, index) => index !== change.index) : change.points);
				}}
				onSave={saveAndFocus}
				onFocusPoint={(index) => setFocused({ index })}
				onAdd={add}
				onRemove={remove}
				onFull={full}
			/>
			<div className="flex items-center gap-1">
				<p className="text-muted-foreground min-w-0 flex-1 text-xs" data-curve-status="">
					{straight ? t("properties.curveStart") : t("properties.curvePoint", { number: picked + 1, count: shown.length })}
				</p>
				<IconTooltip label={t("properties.curveAddPoint")}>
					<Button variant="ghost" size="icon" aria-label={t("properties.curveAddPoint")} disabled={points.length >= MAX_CURVE_POINTS} onClick={() => add(picked)}>
						<HugeiconsIcon icon={Add01Icon} />
					</Button>
				</IconTooltip>
				<IconTooltip label={t("properties.curveRemovePoint")}>
					<Button variant="ghost" size="icon" aria-label={t("properties.curveRemovePoint")} disabled={isEndPoint(shown, picked)} onClick={() => remove(picked)}>
						<HugeiconsIcon icon={Delete02Icon} />
					</Button>
				</IconTooltip>
				<IconTooltip label={t("properties.curveReset", { curve: label })}>
					<Button
						variant="ghost"
						size="icon"
						aria-label={t("properties.curveReset", { curve: label })}
						disabled={straight}
						onClick={() => saveAndFocus({ points: curvePoints(STRAIGHT_CURVE), index: 0 })}
					>
						<HugeiconsIcon icon={ArrowTurnBackwardIcon} />
					</Button>
				</IconTooltip>
			</div>
			<div className="grid grid-cols-2 gap-2">
				{(["x", "y"] as const).map((axis) => (
					<LevelField
						// Another point or curve is another number: what was being typed stays with the old one.
						key={`${curve.key}:${picked}:${axis}`}
						short={t(axis === "x" ? "properties.curveIn" : "properties.curveOut")}
						label={t(axis === "x" ? "properties.curveInHint" : "properties.curveOutHint")}
						level={toLevel(shown[picked][axis])}
						onPreview={(level) => preview(movePoint({ points: savedPoints(), index: picked, to: { [axis]: fromLevel(level) } }))}
						onCommit={(level) => save({ points: movePoint({ points: savedPoints(), index: picked, to: { [axis]: fromLevel(level) } }), index: picked })}
					/>
				))}
			</div>
		</div>
	);
}

function CurveGraph({ curve, behind, points, picked, off, dragging, savedPoints, onSelect, onHold, onSave, onFocusPoint, onAdd, onRemove, onFull }: {
	curve: EditedCurve;
	/** The curves not being edited. */
	behind: readonly EditedCurve[];
	points: readonly CurvePoint[];
	picked: number;
	/** The picked point is dragged off the graph: letting go removes it. */
	off: boolean;
	dragging: boolean;
	savedPoints: () => CurvePoint[];
	onSelect: (index: number) => void;
	/** The curve while a drag is under way; null once it is over. */
	onHold: (change: (PointChange & { off: boolean }) | null) => void;
	onSave: (change: PointChange) => void;
	onFocusPoint: (index: number) => void;
	onAdd: (index: number) => void;
	onRemove: (index: number) => void;
	onFull: () => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const plotRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{
		pointerId: number; x: number; y: number; points: CurvePoint[]; index: number; start: CurvePoint; last: CurvePoint; fine: boolean;
		next: { points: CurvePoint[]; off: boolean } | null; gesture: PreviewGesture;
	} | null>(null);
	// A finger or pen on the line: a tap adds a point, and anything longer scrolls the panel.
	const tap = useRef<{ pointerId: number; x: number; y: number } | null>(null);
	// Where a click would add a point, under the mouse.
	const [offered, setOffered] = useState<number | null>(null);
	const look = lookOf(curve.key);

	// Off the graph, the point is drawn where it was let go of, and the line without it.
	const line = useMemo(() => curvePath(off ? points.filter((_, index) => index !== picked) : points, BOX), [points, off, picked]);
	const others = behind.filter(({ live }) => !isStraight(curvePoints(live)));

	// The panel can go away under a drag (the clip is deleted from elsewhere): its preview goes too.
	useEffect(() => () => drag.current?.gesture.cancel(), []);

	/** The place on the line under the pointer, 0 to 1 across, or null when it is not on it. */
	const lineUnder = (event: PointerEvent, on: readonly CurvePoint[]): number | null => {
		const rect = plotRef.current?.getBoundingClientRect();
		return rect ? pressedLine({
			points: on, x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height,
			reach: event.pointerType === "touch" ? FINGER_REACH_PX : MOUSE_REACH_PX,
		}) : null;
	};

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || drag.current) return;
		// A level being typed is saved first, and the drag starts from it.
		flushSync(() => finishFocusedField(event.currentTarget));
		const from = savedPoints();
		const handle = (event.target as Element).closest<HTMLElement>("[data-curve-point]");
		let change: PointChange;
		if (handle) change = { points: from, index: Number(handle.dataset.curvePoint) };
		else {
			const x = lineUnder(event, from);
			if (x === null) return;
			if (event.pointerType === "touch" || event.pointerType === "pen") {
				tap.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
				return;
			}
			const added = addPoint(from, x);
			if (!added) return onFull();
			change = added;
		}
		const { points: start, index } = change;
		if (!start[index]) return;
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
		setOffered(null);
		onSelect(index);
		// Escape (or anything else that cancels a preview) puts the curve back, without a point just added.
		const gesture = timeline.beginPreviewGesture(() => {
			drag.current = null;
			onHold(null);
		});
		const added = start.length > from.length;
		drag.current = {
			pointerId: event.pointerId, x: event.clientX, y: event.clientY, points: start, index, start: start[index], last: start[index],
			fine: event.shiftKey, next: added ? { points: start, off: false } : null, gesture,
		};
		if (added) onHold({ points: start, index, off: false });
		onFocusPoint(index);
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (!current) {
			const free = event.pointerType !== "touch" && points.length < MAX_CURVE_POINTS && !(event.target as Element).closest("[data-curve-point]");
			setOffered(free ? lineUnder(event, points) : null);
			return;
		}
		const rect = plotRef.current?.getBoundingClientRect();
		if (current.pointerId !== event.pointerId || !rect) return;
		// Shift pressed or let go mid-drag: carry on from here at the new speed, without a jump.
		if (event.shiftKey !== current.fine) Object.assign(current, { start: current.last, x: event.clientX, y: event.clientY, fine: event.shiftKey });
		const dx = event.clientX - current.x;
		const dy = event.clientY - current.y;
		if (!current.next && Math.hypot(dx, dy) < CLICK_SLOP_PX) return;
		const { index } = current;
		current.next = dragPoint({ points: current.points, index, start: current.start, dx, dy, width: rect.width, height: rect.height, fine: current.fine });
		current.last = current.next.points[index];
		onHold({ ...current.next, index });
	};

	const endDrag = (event: PointerEvent<HTMLDivElement>, keep: boolean) => {
		const current = drag.current;
		if (!current || current.pointerId !== event.pointerId) return;
		if (!keep) return current.gesture.cancel();
		drag.current = null;
		current.gesture.finish();
		onHold(null);
		if (!current.next) return;
		const { points: next, off: gone } = current.next;
		onSave(gone ? { points: next.filter((_, index) => index !== current.index), index: current.index - 1 } : { points: next, index: current.index });
	};

	const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
		const tapped = tap.current;
		tap.current = null;
		if (tapped?.pointerId !== event.pointerId) return endDrag(event, true);
		if (Math.hypot(event.clientX - tapped.x, event.clientY - tapped.y) > TAP_SLOP_PX) return;
		const from = savedPoints();
		const x = lineUnder(event, from);
		const added = x === null ? null : addPoint(from, x);
		if (added) onSave(added);
		else if (x !== null) onFull();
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
		if (event.key === "Enter") {
			event.preventDefault();
			if (!event.repeat) onAdd(index);
			return;
		}
		const next = nudgePoint({ points: savedPoints(), index, key: event.key, shift: event.shiftKey });
		if (!next) return;
		event.preventDefault();
		onSave({ points: next, index });
	};

	const at = points[picked];
	return (
		<div
			role="group"
			aria-label={t("properties.curveGraph", { curve: curve.label })}
			title={dragging ? undefined : t("properties.curveHint")}
			className={cn("bg-muted/40 relative aspect-square max-h-72 w-full touch-manipulation overflow-hidden rounded-md border select-none", offered !== null && "cursor-copy")}
			data-curve-graph=""
			// The effect around it is dragged to another place in the list: a drag that starts here is the graph's.
			draggable
			onDragStart={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={(event) => {
				tap.current = null;
				endDrag(event, false);
			}}
			onPointerLeave={() => setOffered(null)}
			// Not the capture a finger first has on the point itself, which the graph takes over.
			onLostPointerCapture={(event) => {
				if (event.target === event.currentTarget) endDrag(event, true);
			}}
		>
			{/* What goes in (across) and comes out (up), from dark to light. */}
			<span aria-hidden="true" className="absolute inset-x-4 bottom-1 h-1.5 rounded-full border" style={{ background: `linear-gradient(to right, #000000, ${look.light})` }} />
			<span aria-hidden="true" className="absolute inset-y-4 left-1 w-1.5 rounded-full border" style={{ background: `linear-gradient(to top, #000000, ${look.light})` }} />
			<div ref={plotRef} className="absolute inset-4" data-curve-plot="">
				<svg className="absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${BOX} ${BOX}`} preserveAspectRatio="none" fill="none" aria-hidden>
					{[0, 0.25, 0.5, 0.75, 1].map((part) => (
						<path key={part} d={`M0 ${part * BOX} H${BOX} M${part * BOX} 0 V${BOX}`} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
					))}
					<path d={`M0 ${BOX} L${BOX} 0`} className="stroke-muted-foreground/50" strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
					{others.map(({ key, live }) => (
						<path key={key} d={curvePath(curvePoints(live), BOX)} className={lookOf(key).text} stroke="currentColor" strokeOpacity={0.4} strokeWidth={1.5} vectorEffect="non-scaling-stroke" data-curve-behind={key} />
					))}
					<path d={line} className={look.text} stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" data-curve-line="" />
				</svg>
				{offered !== null && <OfferedPoint points={points} x={offered} className={look.text} />}
				{points.map((point, index) => {
					const isPicked = index === picked;
					return (
						<div
							key={index}
							role="slider"
							tabIndex={0}
							data-curve-point={index}
							data-control-keys="arrows shift-arrows delete"
							aria-orientation="vertical"
							aria-label={t("properties.curvePoint", { number: index + 1, count: points.length })}
							aria-valuemin={0}
							aria-valuemax={LEVELS}
							aria-valuenow={toLevel(point.y)}
							aria-valuetext={t("properties.curvePointAt", { input: toLevel(point.x), output: toLevel(point.y) })}
							aria-current={isPicked || undefined}
							className={cn(
								"focus-visible:ring-ring absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 active:cursor-grabbing",
								// A finger gets a wider area; the point looks the same.
								"pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']",
								isPicked ? "z-20" : "z-10",
								isPicked && off && "opacity-40",
								look.text,
							)}
							style={{ left: `${point.x * 100}%`, top: `${(1 - point.y) * 100}%` }}
							onFocus={() => onSelect(index)}
							onKeyDown={onKeyDown(index)}
						>
							<span className={cn("block rounded-full border-2 border-current shadow-sm", isPicked ? "ring-background size-3.5 bg-current ring-2" : "bg-background size-3")} />
						</div>
					);
				})}
				{dragging && at && (
					<span
						aria-hidden="true"
						className="bg-popover text-popover-foreground pointer-events-none absolute z-30 -translate-x-1/2 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap tabular-nums shadow"
						// Out of the way of the point: at the bottom while it is near the top.
						style={{ left: `${Math.min(70, Math.max(30, at.x * 100))}%`, ...(at.y > 0.65 ? { bottom: 0 } : { top: 0 }) }}
						data-curve-readout=""
					>
						{off ? t("properties.curveLetGo") : `${toLevel(at.x)} → ${toLevel(at.y)}`}
					</span>
				)}
			</div>
		</div>
	);
}

/** The point a click would add, on the line under the mouse. */
function OfferedPoint({ points, x, className }: { points: readonly CurvePoint[]; x: number; className: string }) {
	const added = addPoint(points, x);
	const at = added && added.points.length > points.length ? added.points[added.index] : null;
	return at && (
		<span
			aria-hidden="true"
			className={cn("pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-current opacity-60", className)}
			style={{ left: `${at.x * 100}%`, top: `${(1 - at.y) * 100}%` }}
			data-curve-offered=""
		/>
	);
}

/** One level of the picked point, typed or dragged. */
function LevelField({ short, label, level, onPreview, onCommit }: {
	short: string;
	label: string;
	level: number;
	onPreview: (level: number) => void;
	onCommit: (level: number) => void;
}) {
	const { timeline } = useEditor();
	const draft = usePropertyDraft({
		displayValue: String(level),
		parse: (input) => {
			const typed = parseDecimalInput({ input });
			return typed === null ? null : Math.min(LEVELS, Math.max(0, Math.round(typed)));
		},
		onPreview,
		onCommit,
		onInvalid: () => timeline.discardPreview(),
	});
	return (
		<NumberField
			icon={<span className="text-xs">{short}</span>}
			aria-label={label}
			title={label}
			value={draft.displayValue}
			scrubClamp={{ min: 0, max: LEVELS }}
			onFocus={draft.onFocus}
			onChange={draft.onChange}
			onBlur={draft.onBlur}
			onKeyDown={draft.onKeyDown}
			onScrub={draft.scrubTo}
			onScrubEnd={draft.commitScrub}
			onScrubCancel={draft.cancelScrub}
			beginScrubGesture={timeline.beginPreviewGesture}
		/>
	);
}
