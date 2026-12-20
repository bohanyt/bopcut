// Mirroring a clip with one click (#1984): the sign of its scale turned, as typing -1 in Scale X does.
import { hasKeyframesForPath } from "@/animation/keyframe-query";
import { mapKeyValues } from "@/animation/map-key-values";
import { getBuiltInElementParams } from "@/params/registry";
import type { TimelineElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { isTransitionPart } from "@/timeline/transition-link";

export type FlipAxis = "x" | "y";

const KEY = { x: "transform.scaleX", y: "transform.scaleY" } as const;

/** Clips with a picture to mirror (not sound, effect clips or transition parts). */
export const canFlip = (element: TimelineElement) =>
	!isTransitionPart(element) && getBuiltInElementParams({ type: element.type }).some(({ key }) => key === KEY.x);

/**
 * The updates that mirror each clip left to right (`x`) or top to bottom (`y`): its scale turns sign, and so does
 * every keyframe of it, so a clip that grows stays mirrored all the way through. What follows the scale (a sway, a
 * follow of another clip) is mirrored with it. Clips that cannot be mirrored are left out.
 */
export function flipUpdates(clips: readonly { trackId: string; element: TimelineElement }[], axis: FlipAxis): ElementUpdate[] {
	const propertyPath = KEY[axis];
	return clips.flatMap(({ trackId, element }) => {
		if (!canFlip(element)) return [];
		const fallback = getBuiltInElementParams({ type: element.type }).find(({ key }) => key === propertyPath)?.default;
		const current = Number(element.params[propertyPath] ?? fallback ?? 1);
		const keyed = hasKeyframesForPath({ animations: element.animations, propertyPath });
		const animations = keyed ? mapKeyValues({ animations: element.animations, propertyPath, map: (value) => -value, slope: () => -1, value: current }) : undefined;
		return [{ trackId, elementId: element.id, patch: { params: { [propertyPath]: -current }, ...(animations && { animations }) } }];
	});
}
