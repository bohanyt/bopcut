"use client";

import { cn } from "@/utils/ui";
import { HugeiconsIcon } from "@hugeicons/react";
import type { IconSvgElement } from "@hugeicons/react";
import { isCoarsePointer } from "@/utils/platform";
import { usePreviewCaptureTarget, usePreviewViewport } from "./preview-viewport";

export const HANDLE_SIZE = 10;
export const HANDLE_HIT_AREA_SIZE = 18;
export const ICON_HANDLE_RADIUS = 10;
export const EDGE_HANDLE_THIN_SIZE = 6;
export const EDGE_HANDLE_THICK_SIZE = 14;
export const LINE_HIT_AREA_SIZE = 48;
/** The least a handle takes under a finger (min-h-8 below). */
const COARSE_HIT_AREA_SIZE = 32;

/**
 * How far a handle on the edge of a box moves its press area outward, so that it reaches at most a quarter
 * of the box's side into it. On a small box (one line of text in a tall frame) the handles would otherwise
 * cover its middle: a drag there stretched the text instead of moving it, and a double click did not open it.
 * `toward` is the handle's side of the box, before its rotation.
 */
export function pressAreaShift({ toward, box, rotation, coarse }: {
	toward: { x: number; y: number };
	box: { width: number; height: number };
	rotation: number;
	coarse: boolean;
}): { x: number; y: number } {
	const radius = (coarse ? COARSE_HIT_AREA_SIZE : HANDLE_HIT_AREA_SIZE) / 2;
	const x = Math.sign(toward.x) * Math.max(0, radius - box.width / 4);
	const y = Math.sign(toward.y) * Math.max(0, radius - box.height / 4);
	const angle = (rotation * Math.PI) / 180;
	return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
}

/** The farthest an icon handle moves from its place to stay in view, in screen pixels. */
const ICON_HANDLE_REACH = 48;

/**
 * Where an icon handle (turn, feather) goes when its place is just outside the preview: to the edge, wholly in
 * view. A clip that fills the frame has no room above it at Fit, so its turn handle was out of reach there.
 * One that is farther away stays where it is: its box is zoomed or moved out of view.
 */
export function iconHandlePlace({ screen, view, radius }: {
	screen: { x: number; y: number };
	view: { width: number; height: number };
	radius: number;
}): { x: number; y: number } {
	const inside = (value: number, size: number) => Math.max(radius, Math.min(size - radius, value));
	const place = { x: inside(screen.x, view.width), y: inside(screen.y, view.height) };
	return Math.hypot(place.x - screen.x, place.y - screen.y) <= ICON_HANDLE_REACH ? place : screen;
}

export function getResizeCursor({ angleDeg }: { angleDeg: number }): string {
	const normalized = ((angleDeg % 180) + 180) % 180;
	if (normalized < 22.5 || normalized >= 157.5) return "ew-resize";
	if (normalized < 67.5) return "nwse-resize";
	if (normalized < 112.5) return "ns-resize";
	return "nesw-resize";
}

export function HandleButton({
	screen,
	cursor,
	hitAreaSize,
	shift,
	visualClassName,
	onPointerDown,
	onPointerMove,
	onPointerUp,
	children,
}: {
	screen: { x: number; y: number };
	cursor?: string;
	hitAreaSize: number;
	/** Where the press area sits from `screen` (pressAreaShift); the handle itself is drawn at `screen`. */
	shift?: { x: number; y: number };
	visualClassName?: string;
	onPointerDown: (event: React.PointerEvent) => void;
	onPointerMove: (event: React.PointerEvent) => void;
	onPointerUp: (event: React.PointerEvent) => void;
	children: React.ReactNode;
}) {
	const captureTarget = usePreviewCaptureTarget();
	return (
		<button
			ref={captureTarget}
			type="button"
			tabIndex={-1}
			className="absolute -ml-[var(--handle-radius)] -mt-[var(--handle-radius)] flex touch-none items-center justify-center outline-none pointer-coarse:-ml-4 pointer-coarse:-mt-4 pointer-coarse:min-h-8 pointer-coarse:min-w-8"
			style={{
				left: screen.x + (shift?.x ?? 0),
				top: screen.y + (shift?.y ?? 0),
				width: hitAreaSize,
				height: hitAreaSize,
				"--handle-radius": `${hitAreaSize / 2}px`,
				pointerEvents: "auto",
				cursor,
			} as React.CSSProperties}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onLostPointerCapture={onPointerUp}
			onPointerLeave={onPointerUp}
			onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
			onKeyUp={(event) => event.key === "Enter" && event.preventDefault()}
		>
			{/* The visible handle wins over nearby buttons' expanded hit areas. */}
			<span
				className={cn("relative z-10 flex items-center justify-center", visualClassName)}
				style={shift && (shift.x || shift.y) ? { transform: `translate(${-shift.x}px, ${-shift.y}px)` } : undefined}
			>
				{children}
			</span>
		</button>
	);
}

export function CornerHandle({
	cursor,
	screen,
	shift,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	cursor?: string;
	screen: { x: number; y: number };
	shift?: { x: number; y: number };
	onPointerDown: (event: React.PointerEvent) => void;
	onPointerMove: (event: React.PointerEvent) => void;
	onPointerUp: (event: React.PointerEvent) => void;
}) {
	return (
		<HandleButton
			screen={screen}
			shift={shift}
			cursor={cursor}
			hitAreaSize={HANDLE_HIT_AREA_SIZE}
			visualClassName="z-20"
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
		>
			<div
				className="rounded-sm bg-white"
				style={{ width: HANDLE_SIZE, height: HANDLE_SIZE }}
			/>
		</HandleButton>
	);
}

export function CircleHandle({
	cursor,
	screen,
	size = HANDLE_SIZE,
	isSelected = false,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	cursor?: string;
	screen: { x: number; y: number };
	size?: number;
	isSelected?: boolean;
	onPointerDown: (event: React.PointerEvent) => void;
	onPointerMove: (event: React.PointerEvent) => void;
	onPointerUp: (event: React.PointerEvent) => void;
}) {
	return (
		<HandleButton
			screen={screen}
			cursor={cursor}
			hitAreaSize={HANDLE_HIT_AREA_SIZE}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
		>
			<div
				className={cn("rounded-full", isSelected ? "bg-primary" : "bg-white")}
				style={{ width: size, height: size }}
			/>
		</HandleButton>
	);
}

export function EdgeHandle({
	edge,
	screen,
	shift,
	rotation,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	edge: "right" | "left" | "bottom";
	screen: { x: number; y: number };
	shift?: { x: number; y: number };
	rotation: number;
	onPointerDown: (event: React.PointerEvent) => void;
	onPointerMove: (event: React.PointerEvent) => void;
	onPointerUp: (event: React.PointerEvent) => void;
}) {
	const isHorizontalEdge = edge === "right" || edge === "left";
	const width = isHorizontalEdge
		? EDGE_HANDLE_THIN_SIZE
		: EDGE_HANDLE_THICK_SIZE;
	const height = isHorizontalEdge
		? EDGE_HANDLE_THICK_SIZE
		: EDGE_HANDLE_THIN_SIZE;
	const cursor = getResizeCursor({
		angleDeg: isHorizontalEdge ? rotation : rotation + 90,
	});

	return (
		<HandleButton
			screen={screen}
			shift={shift}
			cursor={cursor}
			hitAreaSize={HANDLE_HIT_AREA_SIZE}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
		>
			<div
				className="rounded-sm bg-white"
				style={{ width, height, transform: `rotate(${rotation}deg)` }}
			/>
		</HandleButton>
	);
}

export function IconHandle({
	icon,
	screen,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	icon: IconSvgElement;
	screen: { x: number; y: number };
	onPointerDown: (event: React.PointerEvent) => void;
	onPointerMove: (event: React.PointerEvent) => void;
	onPointerUp: (event: React.PointerEvent) => void;
}) {
	const { viewSize } = usePreviewViewport();
	return (
		<HandleButton
			screen={iconHandlePlace({ screen, view: viewSize, radius: isCoarsePointer() ? COARSE_HIT_AREA_SIZE / 2 : ICON_HANDLE_RADIUS })}
			hitAreaSize={ICON_HANDLE_RADIUS * 2}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
		>
			<span className="flex size-5 items-center justify-center rounded-full bg-white text-black shadow-sm">
				<HugeiconsIcon icon={icon} className="size-3" strokeWidth={2.5} />
			</span>
		</HandleButton>
	);
}

export function BoundingBoxOutline({
	center,
	outlineWidth,
	outlineHeight,
	rotation,
	cursor,
	dashed = false,
	tone,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	center: { x: number; y: number };
	outlineWidth: number;
	outlineHeight: number;
	rotation: number;
	cursor?: string;
	dashed?: boolean;
	/** `warning`: amber and dashed, for a box that runs past the canvas edge. */
	tone?: "warning";
	onPointerDown?: (event: React.PointerEvent) => void;
	onPointerMove?: (event: React.PointerEvent) => void;
	onPointerUp?: (event: React.PointerEvent) => void;
}) {
	const captureTarget = usePreviewCaptureTarget();
	const warning = tone === "warning";
	return (
		<svg
			ref={captureTarget}
			className="absolute overflow-visible"
			aria-hidden="true"
			focusable="false"
			style={{
				left: center.x - outlineWidth / 2,
				top: center.y - outlineHeight / 2,
				width: outlineWidth,
				height: outlineHeight,
				transform: `rotate(${rotation}deg)`,
				transformOrigin: "center center",
				pointerEvents: onPointerDown ? "auto" : "none",
				cursor,
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onLostPointerCapture={onPointerUp}
			onPointerLeave={onPointerUp}
		>
			<rect
				x={0.5}
				y={0.5}
				width={Math.max(outlineWidth - 1, 0)}
				height={Math.max(outlineHeight - 1, 0)}
				fill="transparent"
				stroke={warning ? "#f59e0b" : "white"}
				strokeDasharray={dashed || warning ? "4 4" : undefined}
				strokeOpacity={warning ? 1 : 0.75}
				vectorEffect="non-scaling-stroke"
				style={{ pointerEvents: onPointerDown ? "all" : "none" }}
			/>
		</svg>
	);
}

export function ShapeOutline({
	center,
	outlineWidth,
	outlineHeight,
	rotation,
	pathData,
	cursor,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	center: { x: number; y: number };
	outlineWidth: number;
	outlineHeight: number;
	rotation: number;
	pathData: string;
	cursor?: string;
	onPointerDown?: (event: React.PointerEvent) => void;
	onPointerMove?: (event: React.PointerEvent) => void;
	onPointerUp?: (event: React.PointerEvent) => void;
}) {
	const captureTarget = usePreviewCaptureTarget();
	return (
		<svg
			ref={captureTarget}
			className="absolute overflow-visible"
			aria-hidden="true"
			focusable="false"
			style={{
				left: center.x - outlineWidth / 2,
				top: center.y - outlineHeight / 2,
				width: outlineWidth,
				height: outlineHeight,
				transform: `rotate(${rotation}deg)`,
				transformOrigin: "center center",
				pointerEvents: onPointerDown ? "auto" : "none",
				cursor,
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onLostPointerCapture={onPointerUp}
			onPointerLeave={onPointerUp}
		>
			<path
				d={pathData}
				fill="transparent"
				stroke="white"
				strokeOpacity={0.75}
				vectorEffect="non-scaling-stroke"
				style={{ pointerEvents: onPointerDown ? "all" : "none" }}
			/>
		</svg>
	);
}

export function CanvasPathOutline({
	pathData,
	translateX = 0,
	translateY = 0,
	scaleX = 1,
	scaleY = 1,
	cursor,
	strokeWidth = 1,
	strokeOpacity = 0.75,
	hit = "stroke",
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	pathData: string;
	translateX?: number;
	translateY?: number;
	scaleX?: number;
	scaleY?: number;
	cursor?: string;
	strokeWidth?: number;
	strokeOpacity?: number;
	/** Where a press counts: on the line, or inside the path too. */
	hit?: "stroke" | "all";
	onPointerDown?: (event: React.PointerEvent) => void;
	onPointerMove?: (event: React.PointerEvent) => void;
	onPointerUp?: (event: React.PointerEvent) => void;
}) {
	const captureTarget = usePreviewCaptureTarget();
	return (
		<svg
			ref={captureTarget}
			className="absolute inset-0 overflow-visible"
			aria-hidden="true"
			focusable="false"
			style={{
				pointerEvents: onPointerDown ? "auto" : "none",
				cursor,
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onLostPointerCapture={onPointerUp}
			onPointerLeave={onPointerUp}
		>
			<g
				transform={`translate(${translateX} ${translateY}) scale(${scaleX} ${scaleY})`}
			>
				<path
					d={pathData}
					fill="transparent"
					stroke="white"
					strokeWidth={strokeWidth}
					strokeOpacity={strokeOpacity}
					vectorEffect="non-scaling-stroke"
					style={{ pointerEvents: onPointerDown ? hit : "none" }}
				/>
			</g>
		</svg>
	);
}

export function LineOverlay({
	start,
	end,
	cursor,
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	start: { x: number; y: number };
	end: { x: number; y: number };
	cursor?: string;
	onPointerDown?: (event: React.PointerEvent) => void;
	onPointerMove?: (event: React.PointerEvent) => void;
	onPointerUp?: (event: React.PointerEvent) => void;
}) {
	const captureTarget = usePreviewCaptureTarget();
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const length = Math.sqrt(dx * dx + dy * dy);
	const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
	const cx = (start.x + end.x) / 2;
	const cy = (start.y + end.y) / 2;

	const sharedStyle = {
		left: cx - length / 2,
		width: length,
		transform: `rotate(${angleDeg}deg)`,
		transformOrigin: "center center",
	};

	return (
		<>
			{onPointerDown && (
				<div
					ref={captureTarget}
					className="absolute"
					style={{
						...sharedStyle,
						top: cy - LINE_HIT_AREA_SIZE / 2,
						height: LINE_HIT_AREA_SIZE,
						pointerEvents: "auto",
						cursor,
					}}
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onPointerUp={onPointerUp}
					onPointerCancel={onPointerUp}
					onLostPointerCapture={onPointerUp}
					onPointerLeave={onPointerUp}
				/>
			)}
			<div
				className="pointer-events-none absolute"
				style={{
					...sharedStyle,
					top: cy - 0.5,
					height: 1,
					backgroundColor: "white",
					opacity: 0.75,
				}}
			/>
		</>
	);
}
