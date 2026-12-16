// Where the controllers marked in a flat preview are, and how large their marks are to take hold of.
import { isCoarsePointer } from "@/utils/platform";
import type { ElementWithBounds } from "./element-bounds";

/** Across a controller's cross, in screen pixels; a finger gets more to press on. */
export const CONTROLLER_MARK_PX = 24;
const TOUCH_MARK_PX = 44;

/** The entry as its mark is pressed: as large on the screen at any zoom, whatever the controller's scale. `onCanvas` turns screen pixels into the canvas's. */
export function asMark(entry: ElementWithBounds, onCanvas: (size: { screenPixels: number }) => { x: number; y: number }): ElementWithBounds {
	const { x, y } = onCanvas({ screenPixels: isCoarsePointer() ? TOUCH_MARK_PX : CONTROLLER_MARK_PX });
	return { ...entry, bounds: { ...entry.bounds, width: x, height: y, rotation: 0 } };
}
