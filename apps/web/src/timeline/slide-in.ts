// The way a slide (or whip) transition moves the clip after the cut in: two position keys on that clip, which
// belong to the transition and go with it (pure).
import { isScalarChannel } from "@/animation/interpolation";
import { getChannel, removeElementKeyframe } from "@/animation/keyframes";
import type { CurveHandle, ScalarAnimationKey, ScalarChannel } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { type Canvas, SLIDE_IN, type TransitionType } from "@/timeline/transition-types";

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
export function withoutSlideIn({ element, part, type }: SlidInto): TimelineElement {
	const slide = slideInOf({ element, part, type });
	if (!slide) return element;
	let animations = element.animations;
	for (const { id } of slide.keys) animations = removeElementKeyframe({ animations, propertyPath: slide.path, keyframeId: id });
	return { ...element, animations } as TimelineElement;
}

type SlidInto = { element: TimelineElement; part: TimelineElement; type: TransitionType | undefined };

/** The two keys the part gave the clip to come in with (see withoutSlideIn), and the position they are of. */
function slideInOf({ element, part, type }: SlidInto) {
	const slide = type && SLIDE_IN[type];
	if (!slide) return undefined;
	const leaving = keysOf(part, slide.path);
	if (leaving.length < 2) return undefined;
	const keys = keysOf(element, slide.path);
	const first = keys[0];
	const second = keys.find((key) => Math.abs(key.time - part.duration) <= 1) ?? keys[1];
	const travel = leaving[0].value - leaving[leaving.length - 1].value;
	if (!first || !second || first === second || first.time !== 0 || Math.abs(first.value - second.value - travel) > 0.5) return undefined;
	return { path: slide.path, keys: [first, second] };
}

/**
 * The clip `now`, which was `element` before an edit moved its footage under it (a trim of its start, another
 * speed): its other keys went with the footage, but it still comes in at its start, with the transition.
 */
export function withSlideInKept({ now, ...was }: SlidInto & { now: TimelineElement }): TimelineElement {
	const slide = slideInOf(was);
	const channel = slide && (now.animations?.[slide.path] as ScalarChannel | undefined);
	if (!slide || !channel) return now;
	const [first, second] = slide.keys;
	const rest = channel.keys.filter((key) => key.id !== first.id && key.id !== second.id && key.time !== first.time && key.time !== second.time);
	const keys = [...slide.keys, ...rest].sort((a, b) => a.time - b.time);
	if (keys.length === channel.keys.length && keys.every((key, i) => key.id === channel.keys[i].id && key.time === channel.keys[i].time)) return now;
	return { ...now, animations: { ...now.animations, [slide.path]: { ...channel, keys } } } as TimelineElement;
}

/**
 * How the part and the clip it leads into slide on a canvas of this size: as far as it is wide (or high). Their
 * keys travel as far as the canvas was when the slide was made. Undefined when that is as far, for another kind,
 * and when a person moved the keys of one of the two or put one between them.
 */
export function slideOnCanvas({ element, part, type, canvas }: SlidInto & { canvas: Canvas }): { element: TimelineElement; part: TimelineElement } | undefined {
	const slide = slideInOf({ element, part, type });
	if (!slide || !type) return undefined;
	const leaving = keysOf(part, slide.path), [first, second] = slide.keys;
	if (leaving.length !== 2 || keysOf(element, slide.path)[1].id !== second.id) return undefined;
	const here = leaving[0].value, travel = leaving[1].value - here;
	const wanted = -SLIDE_IN[type]!.from(canvas);
	// Another way than the kind goes, or no way at all: not the slide as it was made.
	if (travel * wanted <= 0 || Math.abs(travel - wanted) <= 0.5) return undefined;
	const by = wanted / travel;
	const slid = (key: ScalarAnimationKey, from: number) => ({ ...key, value: from + (key.value - from) * by, ...(key.rightHandle && { rightHandle: bent(key.rightHandle, by) }), ...(key.leftHandle && { leftHandle: bent(key.leftHandle, by) }) });
	return {
		part: withKeys(part, slide.path, (key) => slid(key, here)),
		element: withKeys(element, slide.path, (key) =>
			key.id === first.id ? slid(key, second.value) : key.id === second.id && key.leftHandle ? { ...key, leftHandle: bent(key.leftHandle, by) } : key),
	};
}

const bent = (handle: CurveHandle, by: number): CurveHandle => ({ ...handle, dv: handle.dv * by });

function withKeys(element: TimelineElement, path: string, change: (key: ScalarAnimationKey) => ScalarAnimationKey): TimelineElement {
	const channel = element.animations?.[path] as ScalarChannel;
	return { ...element, animations: { ...element.animations, [path]: { ...channel, keys: channel.keys.map(change) } } } as TimelineElement;
}
