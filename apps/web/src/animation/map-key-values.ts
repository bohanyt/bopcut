import { isScalarChannel } from "./interpolation";
import { getChannel, setChannel } from "./keyframes";
import type { AnimationPath, CurveHandle, ElementAnimations } from "./types";

/**
 * Every key of a property with its value mapped: on a clip the playhead is not in, a keyframe at the
 * playhead would not show, so its whole animation moves (or scales: with `slope`, each key's curve
 * handles scale by what that key's value was scaled by, and a wiggle by what the first one was).
 */
export function mapKeyValues({ animations, propertyPath, map, slope }: {
	animations: ElementAnimations | undefined;
	propertyPath: AnimationPath;
	map: (value: number) => number;
	slope?: (value: number, mapped: number) => number;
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
	const wider = slope && rule?.kind === "wiggle" && keys[0] ? slope(channel.keys[0].value, keys[0].value) : 1;
	// Nothing changed (a key already at the smallest size scaled down): no update, so no Undo step.
	if (wider === 1 && keys.every((key, index) => key.value === channel.keys[index].value)) return animations;
	return setChannel({ animations, propertyPath, channel: { ...channel, keys, ...(rule?.kind === "wiggle" && { rule: { ...rule, amount: rule.amount * wider } }) } });
}
