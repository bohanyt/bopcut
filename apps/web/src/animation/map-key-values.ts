import { isScalarChannel } from "./interpolation";
import { getChannel, setChannel } from "./keyframes";
import { limitsOf } from "./limits";
import { standsAlone, swayRound } from "./rules";
import type { AnimationPath, CurveHandle, ElementAnimations, SwayRule, WiggleRule } from "./types";

/**
 * A wiggle or a sway that goes `by` times as far: an amount is never below 0, so below 0 a sway goes on half a
 * round later. A mirrored size needs no such thing: what moves it makes it larger on either side (`swingSign`).
 */
function widened<T extends WiggleRule | SwayRule>(rule: T, by: number, isSize: boolean): T {
	const wider = { ...rule, amount: rule.amount * Math.abs(by) };
	if (by >= 0 || isSize || wider.kind !== "sway") return wider;
	const round = swayRound(wider);
	return { ...wider, shift: Math.round(((wider.shift ?? 0) + round / 2) % round) };
}

/**
 * Every key of a property with its value mapped: on a clip the playhead is not in, a keyframe at the
 * playhead would not show, so its whole animation moves (or scales: with `slope`, each key's curve
 * handles scale by what that key's value was scaled by, and how far a wiggle or a sway goes by what the first
 * one was, or without keys `value`, the property's own). Mirrored, a sway starts to the other side; a wiggle
 * is at random to both anyway. One that follows another clip goes on doing so, from there.
 */
export function mapKeyValues({ animations, propertyPath, map, slope, value: own = 1 }: {
	animations: ElementAnimations | undefined;
	propertyPath: AnimationPath;
	map: (value: number) => number;
	slope?: (value: number, mapped: number) => number;
	value?: number;
}): ElementAnimations | undefined {
	const channel = getChannel({ animations, propertyPath });
	if (!channel || !isScalarChannel(channel)) return animations;
	const keys = channel.keys.map((key) => {
		const value = map(key.value);
		const by = slope ? slope(key.value, value) : 1;
		const handle = (curve: CurveHandle | undefined) => curve && { ...curve, dv: curve.dv * by };
		return {
			...key,
			value,
			...(key.leftHandle && { leftHandle: handle(key.leftHandle) }),
			...(key.rightHandle && { rightHandle: handle(key.rightHandle) }),
		};
	});
	const { rule } = channel;
	const first = channel.keys[0]?.value ?? own;
	const by = slope ? slope(first, map(first)) : 1;
	const wider = standsAlone(rule) ? by : 1;
	// Nothing changed (a key already at the smallest size scaled down): no update, so no Undo step.
	if (wider === 1 && keys.every((key, index) => key.value === channel.keys[index].value)) return animations;
	const { follow } = channel;
	return setChannel({ animations, propertyPath, channel: {
		...channel, keys,
		...(standsAlone(rule) && { rule: widened(rule, wider, limitsOf(propertyPath)?.minMagnitude !== undefined) }),
		...(follow && { follow: { ...follow, amount: follow.amount * by, offset: follow.offset * by + map(first) - first * by } }),
	} });
}
