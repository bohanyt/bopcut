// The way a slide (or whip) transition moves the clip after the cut in: two position keys on that clip, which
// belong to the transition and go with it (pure).
import { isScalarChannel } from "@/animation/interpolation";
import { getChannel, removeElementKeyframe } from "@/animation/keyframes";
import type { TimelineElement } from "@/timeline";
import { SLIDE_IN, type TransitionType } from "@/timeline/transition-types";

/** The keys of one position of an element, in time order. */
function keysOf(element: TimelineElement, path: string) {
	const channel = getChannel({ animations: element.animations, propertyPath: path });
	return channel && isScalarChannel(channel) ? [...channel.keys].sort((a, b) => a.time - b.time) : [];
}

/**
 * The clip without the slide-in the transition part `part` (of the kind `type`) gave it: its keys of the
 * position the slide moves at 0 s and where the slide ends (the part's length; else the next key, for a part
 * that got shorter since), when the first is as far from the second as the part itself travels. That is the
 * width or height of the canvas the slide was made on, whatever its size is now. Keys the person added later
 * stay, also ones inside the slide.
 */
export function withoutSlideIn({ element, part, type }: { element: TimelineElement; part: TimelineElement; type: TransitionType | undefined }): TimelineElement {
	const slide = type && SLIDE_IN[type];
	if (!slide) return element;
	const leaving = keysOf(part, slide.path);
	if (leaving.length < 2) return element;
	const keys = keysOf(element, slide.path);
	const first = keys[0];
	const second = keys.find((key) => Math.abs(key.time - part.duration) <= 1) ?? keys[1];
	const travel = leaving[0].value - leaving[leaving.length - 1].value;
	if (!first || !second || first === second || first.time !== 0 || Math.abs(first.value - second.value - travel) > 0.5) return element;
	let animations = removeElementKeyframe({ animations: element.animations, propertyPath: slide.path, keyframeId: first.id });
	animations = removeElementKeyframe({ animations, propertyPath: slide.path, keyframeId: second.id });
	return { ...element, animations } as TimelineElement;
}
