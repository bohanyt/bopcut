// Pasting only the easing of a copied keyframe onto other keyframes (Paste attributes with copied
// keyframes): each selected keyframe's segment to its next keyframe takes the copied curve, or turns
// straight or held, and the values and times stay. Pure.
import { getKeyframeById, setSegmentEasing, setSegmentKind } from "@/animation";
import { getChannelEntriesFromData } from "@/animation/channel-data";
import { getNormalizedCubicBezierForScalarSegment } from "@/animation/curve-bridge";
import { isScalarChannel } from "@/animation/interpolation";
import type { AnimationPath, ElementAnimations, SelectedKeyframeRef } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import type { KeyframeEasing } from "./types";

/** The easing of the segment from a keyframe to the next one, or undefined for a last keyframe. */
export function outgoingEasing({
	element,
	propertyPath,
	keyframeId,
}: {
	element: TimelineElement;
	propertyPath: AnimationPath;
	keyframeId: string;
}): KeyframeEasing | undefined {
	const data = element.animations?.[propertyPath];
	if (!data) return undefined;
	for (const [, channel] of getChannelEntriesFromData({ data })) {
		if (!channel || !isScalarChannel(channel)) continue;
		const index = channel.keys.findIndex((key) => key.id === keyframeId);
		if (index < 0 || index + 1 >= channel.keys.length) continue;
		const left = channel.keys[index];
		if (left.segmentToNext !== "bezier") return left.segmentToNext;
		// A segment whose value does not change has no curve to read; another component may have one.
		const curve = getNormalizedCubicBezierForScalarSegment({ leftKey: left, rightKey: channel.keys[index + 1] });
		if (curve) return curve;
	}
	return undefined;
}

export interface PasteEasingPlan {
	updates: { trackId: string; elementId: string; patch: { animations: ElementAnimations | undefined } }[];
	/** Keyframes that took the easing. */
	pasted: number;
	/** Keyframes left alone: a last keyframe, or one whose value does not change to the next. */
	skipped: number;
}

export function planPasteEasing({
	easing,
	keyframes,
	getElement,
}: {
	easing: KeyframeEasing;
	keyframes: SelectedKeyframeRef[];
	getElement: (ref: { trackId: string; elementId: string }) => TimelineElement | undefined;
}): PasteEasingPlan {
	const animationsOf = new Map<string, { trackId: string; animations: ElementAnimations | undefined }>();
	let pasted = 0;
	let skipped = 0;
	for (const ref of keyframes) {
		const element = getElement(ref);
		if (!element) {
			skipped++;
			continue;
		}
		const current = animationsOf.get(ref.elementId)?.animations ?? element.animations;
		const keyframe = getKeyframeById({ animations: current, propertyPath: ref.propertyPath, keyframeId: ref.keyframeId });
		const next = !keyframe
			? current
			: Array.isArray(easing)
				? setSegmentEasing({ animations: current, propertyPath: ref.propertyPath, time: keyframe.time, curve: easing })
				: setSegmentKind({ animations: current, propertyPath: ref.propertyPath, time: keyframe.time, kind: easing });
		if (next === current) {
			skipped++;
			continue;
		}
		pasted++;
		animationsOf.set(ref.elementId, { trackId: ref.trackId, animations: next });
	}
	const updates = [...animationsOf].map(([elementId, { trackId, animations }]) => ({ trackId, elementId, patch: { animations } }));
	return { updates, pasted, skipped };
}
