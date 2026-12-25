// A mask lives in its clip's own frame: the renderer draws it inside the clip's rotation and flip.
// The handles are worked out in that frame unrotated and unflipped (as for an upright clip), then mapped
// onto the canvas the way the renderer draws them; a drag on the canvas is mapped back (pure).
import type { ElementBounds } from "@/preview/element-bounds";
import type { SnapLine } from "@/preview/preview-snap";
import type { MaskHandlePosition, MaskOverlay } from "@/masks/types";

export type ElementFrame = { cx: number; cy: number; cos: number; sin: number; sx: 1 | -1; sy: 1 | -1; rotation: number; upright: boolean; turned: boolean };

export function elementFrame(bounds: ElementBounds): ElementFrame {
	const radians = (bounds.rotation * Math.PI) / 180;
	const sx = bounds.width < 0 ? -1 : 1;
	const sy = bounds.height < 0 ? -1 : 1;
	return {
		cx: bounds.cx, cy: bounds.cy, cos: Math.cos(radians), sin: Math.sin(radians), sx, sy, rotation: bounds.rotation,
		upright: bounds.rotation % 360 === 0 && sx === 1 && sy === 1, turned: bounds.rotation % 360 !== 0,
	};
}

/** The clip's bounds as if it were upright and unflipped: what the handle math expects. */
export function uprightBounds(bounds: ElementBounds): ElementBounds {
	return { cx: bounds.cx, cy: bounds.cy, width: Math.abs(bounds.width), height: Math.abs(bounds.height), rotation: 0 };
}

/** A point of the upright frame on the canvas: flipped, then rotated about the clip's centre. */
export function frameToCanvas(frame: ElementFrame, point: { x: number; y: number }): { x: number; y: number } {
	const dx = (point.x - frame.cx) * frame.sx;
	const dy = (point.y - frame.cy) * frame.sy;
	return { x: frame.cx + dx * frame.cos - dy * frame.sin, y: frame.cy + dx * frame.sin + dy * frame.cos };
}

/** A path (absolute commands, points as `x,y`) of the upright frame, on the canvas. */
const pathToCanvas = (frame: ElementFrame, path: string): string =>
	path.replace(/(-?[\d.]+(?:e[+-]?\d+)?),(-?[\d.]+(?:e[+-]?\d+)?)/gi, (_, x: string, y: string) => {
		const point = frameToCanvas(frame, { x: Number(x), y: Number(y) });
		return `${point.x},${point.y}`;
	});

/**
 * Snap lines of a flipped clip's upright frame on the canvas (positions from the canvas's centre). A
 * turned clip has none: they would lie askew, and a snap line is always along the canvas.
 */
export function snapLinesToCanvas(frame: ElementFrame, lines: SnapLine[], canvas: { width: number; height: number }): SnapLine[] {
	return lines.map((line) => line.type === "vertical"
		? { ...line, position: frameToCanvas(frame, { x: line.position + canvas.width / 2, y: frame.cy }).x - canvas.width / 2 }
		: { ...line, position: frameToCanvas(frame, { x: frame.cx, y: line.position + canvas.height / 2 }).y - canvas.height / 2 });
}

/** A canvas point in the upright frame. */
export function canvasToFrame(frame: ElementFrame, point: { x: number; y: number }): { x: number; y: number } {
	const dx = point.x - frame.cx;
	const dy = point.y - frame.cy;
	return { x: frame.cx + (dx * frame.cos + dy * frame.sin) * frame.sx, y: frame.cy + (-dx * frame.sin + dy * frame.cos) * frame.sy };
}

/**
 * A rotation in the upright frame (degrees) as it shows on the canvas. A mirror reverses its direction,
 * and a vertical flip is a mirror turned half a turn (the box shapes are symmetric left to right).
 */
export function frameRotationToCanvas(frame: ElementFrame, rotation: number): number {
	const mirrored = frame.sx * frame.sy < 0;
	return frame.rotation + (mirrored ? -rotation : rotation) + (frame.sy < 0 ? 180 : 0);
}

export function handleToCanvas(frame: ElementFrame, handle: MaskHandlePosition): MaskHandlePosition {
	const { x, y } = frameToCanvas(frame, handle);
	return { ...handle, x, y, ...(handle.rotation !== undefined ? { rotation: frameRotationToCanvas(frame, handle.rotation) } : {}) };
}

export function overlayToCanvas(frame: ElementFrame, overlay: MaskOverlay): MaskOverlay {
	switch (overlay.type) {
		case "line":
			return { ...overlay, start: frameToCanvas(frame, overlay.start), end: frameToCanvas(frame, overlay.end) };
		case "rect":
		case "shape":
			return { ...overlay, center: frameToCanvas(frame, overlay.center), rotation: frameRotationToCanvas(frame, overlay.rotation) };
		case "canvas-path":
			return { ...overlay, pathData: pathToCanvas(frame, overlay.pathData) };
	}
}
