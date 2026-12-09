"use client";

import { useI18n } from "@/i18n/provider";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useShiftKey } from "@/hooks/use-shift-key";
import { useEditor } from "@/editor/use-editor";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import { getBezierPoint } from "@/animation/bezier";
import type { NormalizedCubicBezier } from "@/animation/types";
import { cn } from "@/utils/ui";
import { finishFocusedField } from "@/utils/browser";

const GRAPH_WIDTH = 140;
const GRAPH_HEIGHT = 94;
const GRAPH_PADDING = 12;
const SVG_WIDTH = GRAPH_WIDTH + GRAPH_PADDING * 2;
const SVG_HEIGHT = GRAPH_HEIGHT + GRAPH_PADDING * 2;
const HANDLE_RADIUS = 3.5;
/** The handle's grab area: about 32 px across at the popover's width, for fingers too. */
const HANDLE_HIT_RADIUS = 12;
const KEY_STEP = 0.01;
const KEY_STEP_LARGE = 0.1;
const ENDPOINT_RADIUS = 2;
const SNAP_THRESHOLD = 0.06;
const SNAP_TARGETS = [0, 1];
const CURVE_SEGMENTS = 64;
const Y_CLAMP_MIN = -0.5;
const Y_CLAMP_MAX = 1.5;

type BezierHandle = "c1" | "c2";

export const BEZIER_GRAPH_MIN_HEIGHT = SVG_HEIGHT;

function snap({
	value,
	targets,
	isEnabled,
}: {
	value: number;
	targets: number[];
	isEnabled: boolean;
}) {
	if (!isEnabled) return value;
	for (const target of targets) {
		if (Math.abs(value - target) < SNAP_THRESHOLD) return target;
	}
	return value;
}

function toSvgX({ value }: { value: number }) {
	return GRAPH_PADDING + value * GRAPH_WIDTH;
}

function toSvgY({ value }: { value: number }) {
	return GRAPH_PADDING + (1 - value) * GRAPH_HEIGHT;
}

function fromSvgX({ svgX }: { svgX: number }) {
	return Math.max(0, Math.min(1, (svgX - GRAPH_PADDING) / GRAPH_WIDTH));
}

function fromSvgY({ svgY }: { svgY: number }) {
	return Math.max(
		Y_CLAMP_MIN,
		Math.min(Y_CLAMP_MAX, 1 - (svgY - GRAPH_PADDING) / GRAPH_HEIGHT),
	);
}

function curvePath({ curve }: { curve: NormalizedCubicBezier }) {
	const points: string[] = [];
	for (let i = 0; i <= CURVE_SEGMENTS; i++) {
		const progress = i / CURVE_SEGMENTS;
		const x = toSvgX({ value: getBezierPoint({ progress, p0: 0, p1: curve[0], p2: curve[2], p3: 1 }) });
		const y = toSvgY({ value: getBezierPoint({ progress, p0: 0, p1: curve[1], p2: curve[3], p3: 1 }) });
		points.push(`${x},${y}`);
	}
	return `M${points.join("L")}`;
}

const roundStep = (value: number) => Math.round(value * 100) / 100;

/** The curve after an arrow key on a handle (Shift for larger steps), or null for another key. */
export function stepHandle({ value, handle, key, large }: {
	value: NormalizedCubicBezier;
	handle: "c1" | "c2";
	key: string;
	large: boolean;
}): NormalizedCubicBezier | null {
	const step = large ? KEY_STEP_LARGE : KEY_STEP;
	const dx = key === "ArrowRight" ? step : key === "ArrowLeft" ? -step : 0;
	const dy = key === "ArrowUp" ? step : key === "ArrowDown" ? -step : 0;
	if (!dx && !dy) return null;
	const [xIndex, yIndex] = handle === "c1" ? [0, 1] : [2, 3];
	const next: NormalizedCubicBezier = [...value];
	next[xIndex] = roundStep(Math.max(0, Math.min(1, value[xIndex] + dx)));
	next[yIndex] = roundStep(Math.max(Y_CLAMP_MIN, Math.min(Y_CLAMP_MAX, value[yIndex] + dy)));
	return next;
}

function clampHandleY({ svgY }: { svgY: number }) {
	return Math.max(HANDLE_RADIUS, Math.min(SVG_HEIGHT - HANDLE_RADIUS, svgY));
}

export function BezierGraph({
	value,
	onChange,
	onChangeEnd,
	onCancel,
}: {
	value: NormalizedCubicBezier;
	onChange?: (value: NormalizedCubicBezier) => void;
	onChangeEnd?: (value: NormalizedCubicBezier) => void;
	onCancel?: () => void;
}) {
	const { t, locale } = useI18n();
	const { timeline } = useEditor();
	const formatNumber = (value: number) => value.toLocaleString(locale);
	const svgRef = useRef<SVGSVGElement>(null);
	const [activeHandle, setActiveHandle] = useState<BezierHandle | null>(null);
	const isShiftPressedRef = useShiftKey();
	const drag = useRef<{
		handle: BezierHandle;
		pointerId: number;
		owner: PreviewGesture;
		/** The graph's box, read once when the drag starts rather than on every move. */
		rect: DOMRect | null;
		/** The last value sent as a preview. */
		value: NormalizedCubicBezier | null;
		/** The newest value from a move, sent on the next animation frame: one preview per frame. */
		pending: NormalizedCubicBezier | null;
		frame: number | null;
	} | null>(null);

	useLayoutEffect(() => () => {
		const gesture = drag.current;
		if (gesture?.frame != null) cancelAnimationFrame(gesture.frame);
		gesture?.owner.cancel();
	}, []);

	function getPointerPosition({
		event,
		rect,
	}: {
		event: PointerEvent;
		rect: DOMRect | null;
	}): { x: number; y: number } {
		if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
		return {
			x: (event.clientX - rect.left) * (SVG_WIDTH / rect.width),
			y: (event.clientY - rect.top) * (SVG_HEIGHT / rect.height),
		};
	}

	/** Sends the newest move as the preview, if one is waiting. */
	function flushPending() {
		const gesture = drag.current;
		if (!gesture) return;
		if (gesture.frame !== null) cancelAnimationFrame(gesture.frame);
		gesture.frame = null;
		const next = gesture.pending;
		if (!next) return;
		gesture.pending = null;
		gesture.value = next;
		onChange?.(next);
	}

	function onHandlePointerDown({ handle }: { handle: BezierHandle }) {
		return (event: PointerEvent<SVGCircleElement>) => {
			if (event.button !== 0 || drag.current) return;
			event.preventDefault();
			event.stopPropagation();
			finishFocusedField(event.currentTarget);
			const { currentTarget: target, pointerId } = event;
			const owner = timeline.beginPreviewGesture(() => {
				if (drag.current?.frame != null) cancelAnimationFrame(drag.current.frame);
				drag.current = null;
				setActiveHandle(null);
				if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
				onCancel?.();
			});
			drag.current = { handle, pointerId, owner, rect: svgRef.current?.getBoundingClientRect() ?? null, value: null, pending: null, frame: null };
			setActiveHandle(handle);
			target.setPointerCapture(pointerId);
		};
	}

	function onHandleKeyDown({ handle }: { handle: BezierHandle }) {
		return (event: KeyboardEvent<SVGCircleElement>) => {
			if (drag.current) return;
			const next = stepHandle({ value, handle, key: event.key, large: event.shiftKey });
			if (!next) return;
			// The arrow keys move the handle here, not the playhead.
			event.preventDefault();
			event.stopPropagation();
			onChangeEnd?.(next);
		};
	}

	function onPointerMove({ event }: { event: PointerEvent<SVGSVGElement> }) {
		const gesture = drag.current;
		if (gesture?.pointerId !== event.pointerId) return;
		const pointerPos = getPointerPosition({ event, rect: gesture.rect });
		const x = fromSvgX({ svgX: pointerPos.x });
		const y = snap({
			value: fromSvgY({ svgY: pointerPos.y }),
			targets: SNAP_TARGETS,
			isEnabled: !isShiftPressedRef.current,
		});
		const next: NormalizedCubicBezier = [...value];
		if (gesture.handle === "c1") {
			next[0] = x;
			next[1] = y;
		} else {
			next[2] = x;
			next[3] = y;
		}
		// Pointer moves come faster than frames: only the newest one of a frame becomes a preview.
		gesture.pending = next;
		gesture.frame ??= requestAnimationFrame(flushPending);
	}

	function onPointerUp(event: PointerEvent<SVGSVGElement>) {
		const gesture = drag.current;
		if (gesture?.pointerId !== event.pointerId) return;
		// The last move counts even when its frame has not come yet.
		flushPending();
		drag.current = null;
		gesture.owner.finish();
		setActiveHandle(null);
		if (gesture.value) onChangeEnd?.(gesture.value);
	}

	function onPointerCancel(event: PointerEvent<SVGSVGElement>) {
		if (drag.current?.pointerId === event.pointerId) drag.current.owner.cancel();
	}

	const path = curvePath({ curve: value });
	const c1 = { x: toSvgX({ value: value[0] }), y: toSvgY({ value: value[1] }) };
	const c2 = { x: toSvgX({ value: value[2] }), y: toSvgY({ value: value[3] }) };
	const c1Clamped = { x: c1.x, y: clampHandleY({ svgY: c1.y }) };
	const c2Clamped = { x: c2.x, y: clampHandleY({ svgY: c2.y }) };
	const p0 = { x: toSvgX({ value: 0 }), y: toSvgY({ value: 0 }) };
	const p1 = { x: toSvgX({ value: 1 }), y: toSvgY({ value: 1 }) };

	return (
		<svg
			ref={svgRef}
			viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
			className="bg-foreground/3 w-full cursor-crosshair touch-none select-none"
			onPointerMove={(event) => onPointerMove({ event })}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerCancel}
			onLostPointerCapture={onPointerCancel}
		>
			<title>{t("graph.bezierEditor")}</title>
			<line
				x1={p0.x}
				y1={p0.y}
				x2={p1.x}
				y2={p1.y}
				className="stroke-foreground/8"
				strokeWidth={1}
				strokeDasharray="3 3"
			/>
			<line
				x1={p0.x}
				y1={p0.y}
				x2={c1Clamped.x}
				y2={c1Clamped.y}
				className="stroke-primary/30"
				strokeWidth={1}
			/>
			<line
				x1={p1.x}
				y1={p1.y}
				x2={c2Clamped.x}
				y2={c2Clamped.y}
				className="stroke-primary/30"
				strokeWidth={1}
			/>
			<path
				d={path}
				fill="none"
				className="stroke-primary"
				strokeWidth={2}
				strokeLinecap="round"
			/>
			<circle
				cx={p0.x}
				cy={p0.y}
				r={ENDPOINT_RADIUS}
				className="fill-foreground/20"
			/>
			<circle
				cx={p1.x}
				cy={p1.y}
				r={ENDPOINT_RADIUS}
				className="fill-foreground/20"
			/>
			{(["c1", "c2"] as const).map((handle) => {
				const point = handle === "c1" ? c1Clamped : c2Clamped;
				const [x, y] = handle === "c1" ? [value[0], value[1]] : [value[2], value[3]];
				return (
					<g key={handle} className="group">
						<circle
							cx={point.x}
							cy={point.y}
							r={HANDLE_RADIUS}
							className="fill-primary group-focus-within:stroke-foreground pointer-events-none"
							strokeWidth={1.5}
						/>
						<circle
							cx={point.x}
							cy={point.y}
							r={HANDLE_HIT_RADIUS}
							fill="transparent"
							tabIndex={0}
							role="slider"
							aria-label={t(handle === "c1" ? "graph.handleStart" : "graph.handleEnd")}
							aria-valuemin={Y_CLAMP_MIN}
							aria-valuemax={Y_CLAMP_MAX}
							aria-valuenow={y}
							aria-valuetext={t("graph.handleValue", { x: formatNumber(roundStep(x)), y: formatNumber(roundStep(y)) })}
							className={cn("cursor-grab outline-none", activeHandle === handle && "cursor-grabbing")}
							onPointerDown={onHandlePointerDown({ handle })}
							onKeyDown={onHandleKeyDown({ handle })}
						/>
					</g>
				);
			})}
		</svg>
	);
}
