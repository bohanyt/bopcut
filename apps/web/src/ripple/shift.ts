import { isLockedElement } from "@/timeline/lock";
import type { TimelineElement } from "@/timeline/types";

/**
 * `elements` (of `track`) with those from `afterTime` on moved back by `shiftAmount` (later when it is
 * negative), as ripple editing does. A locked clip (or a clip on a locked track) is not moved, so the
 * shift stops at the first one from `afterTime` on: it and the clips after it stay. `stop` is where it
 * starts (Infinity when none is in the way), so a caller can refuse a shift that would run into it.
 */
export function rippleShiftElements<TElement extends TimelineElement>({
	track,
	elements,
	afterTime,
	shiftAmount,
}: {
	track: { locked?: boolean };
	elements: TElement[];
	afterTime: number;
	shiftAmount: number;
}): { elements: TElement[]; stop: number } {
	const stop = Math.min(...elements
		.filter((element) => element.startTime >= afterTime && isLockedElement(track, element))
		.map((element) => element.startTime as number));
	return {
		stop,
		elements: elements.map((element) =>
			element.startTime >= afterTime && element.startTime < stop
				? ({ ...element, startTime: element.startTime - shiftAmount } as TElement)
				: element,
		),
	};
}

/**
 * Whether a clip of `after` that changed (the same clips as `before`, in order) now reaches the locked clip
 * at `stop`: only clips before it change, so one ending past its start runs into it or over it.
 */
export function runsIntoLocked<TElement extends TimelineElement>({ before, after, stop }: {
	before: readonly TElement[];
	after: readonly TElement[];
	stop: number;
}): boolean {
	return Number.isFinite(stop) && after.some((element, index) =>
		element !== before[index] && element.startTime + element.duration > stop);
}
