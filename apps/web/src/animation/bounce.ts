import type { AnimationPath, ElementAnimations, NormalizedCubicBezier } from "@/animation/types";
import type { MediaTime } from "@/wasm";
import type { ParamChannelLayout, ParamValue } from "@/params";
import { isLeafChannelData } from "./channel-data";
import { isScalarChannel } from "./interpolation";
import { setSegmentEasing, upsertPathKeyframe } from "./keyframes";

/**
 * A bounce from a keyframe to the next one, as a dropped ball lands: it falls to the next value, bounces
 * back up three times, each lower (to 75%, 94% and 98% of the way), and settles. No single curve can do
 * that, so it is six keyframes in between, each arc an exact parabola: falling faster (ease in) towards
 * the next value, rising slower (ease out) away from it. They stay keyframes the person can edit.
 */
const BOUNCE: { at: number; share: number }[] = [
	{ at: 1 / 2.75, share: 1 },
	{ at: 1.5 / 2.75, share: 0.75 },
	{ at: 2 / 2.75, share: 1 },
	{ at: 2.25 / 2.75, share: 0.9375 },
	{ at: 2.5 / 2.75, share: 1 },
	{ at: 2.625 / 2.75, share: 0.984375 },
];
const FALL: NormalizedCubicBezier = [1 / 3, 0, 2 / 3, 1 / 3];
const RISE: NormalizedCubicBezier = [1 / 3, 2 / 3, 2 / 3, 1];

/** The bounce's progress (0 at the start key, 1 at the next) at `t` from 0 to 1, as the keys above play it. */
export function bounceProgress(t: number): number {
	const x = Math.min(1, Math.max(0, t));
	let start = 0;
	let from = 0;
	for (const [i, { at, share }] of BOUNCE.entries()) {
		if (x <= at) {
			const u = (x - start) / (at - start);
			// A fall eases in (u²), a rise eases out (1 - (1 - u)²): each arc is a parabola.
			const eased = i % 2 === 0 ? u * u : 1 - (1 - u) * (1 - u);
			return from + (share - from) * eased;
		}
		start = at;
		from = share;
	}
	// The last arc falls onto the next key.
	const u = (x - start) / (1 - start);
	return from + (1 - from) * u * u;
}

/**
 * Bounces the segment from the key at `time` of a number path to its next key. Returns the animations
 * unchanged for a key with no next key or a segment whose value does not change, and null for a path
 * that is not a single number (a color or a choice), which cannot bounce.
 */
export function bounceSegment({
	animations,
	propertyPath,
	time,
	channelLayout,
	coerceValue,
}: {
	animations: ElementAnimations | undefined;
	propertyPath: AnimationPath;
	time: MediaTime;
	channelLayout: ParamChannelLayout;
	coerceValue: ({ value }: { value: ParamValue }) => ParamValue | null;
}): ElementAnimations | undefined | null {
	const data = animations?.[propertyPath];
	if (!data || !isLeafChannelData(data) || !isScalarChannel(data)) return null;
	const index = data.keys.findIndex((key) => key.time === time);
	const from = data.keys[index];
	const to = data.keys[index + 1];
	if (!from || !to || from.value === to.value) return animations;
	let next: ElementAnimations | undefined = animations;
	const times = [from.time];
	for (const { at, share } of BOUNCE) {
		const keyTime = Math.round(from.time + (to.time - from.time) * at) as MediaTime;
		times.push(keyTime);
		next = upsertPathKeyframe({
			animations: next, propertyPath, time: keyTime, value: from.value + (to.value - from.value) * share,
			interpolation: "linear", channelLayout, coerceValue,
		});
	}
	for (const [i, keyTime] of times.entries()) {
		next = setSegmentEasing({ animations: next, propertyPath, time: keyTime, curve: i % 2 === 0 ? FALL : RISE });
	}
	return next;
}
