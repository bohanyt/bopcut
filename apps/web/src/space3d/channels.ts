// Keyframes of a clip's numbers, scaled, moved and added up, for a clip that gets another place.
import { resolveAnimationPathValueAtTime } from "@/animation";
import { isLeafChannelData } from "@/animation/channel-data";
import { isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import type { ElementAnimations, ScalarAnimationChannel, ScalarAnimationKey } from "@/animation/types";

/** The keyframes of a number, if it has any. */
export function scalarOf(animations: ElementAnimations | undefined, path: string): ScalarAnimationChannel | undefined {
	const data = animations?.[path];
	return isLeafChannelData(data) && isScalarChannel(data) && data.keys.length > 0 ? data : undefined;
}

/** A channel with every value put through `value × times + plus`; its curves go along. */
export function mapped(channel: ScalarAnimationChannel, times: number, plus = 0): ScalarAnimationChannel {
	const handle = (side: ScalarAnimationKey["leftHandle"]) => side && { dt: side.dt, dv: side.dv * times };
	return normalizeScalarChannel({ channel: { ...channel, keys: channel.keys.map((key) => ({
		...key, value: key.value * times + plus,
		...(key.leftHandle && { leftHandle: handle(key.leftHandle) }), ...(key.rightHandle && { rightHandle: handle(key.rightHandle) }),
	})) } });
}

const valueAt = (channel: ScalarAnimationChannel, time: number): number =>
	resolveAnimationPathValueAtTime({ animations: { value: channel }, propertyPath: "value", localTime: time, fallbackValue: 0 });

/** Two channels as one. It goes through the right values at every key of either, and between keys that both have, with the same curve. */
function added(first: ScalarAnimationChannel, second: ScalarAnimationChannel): ScalarAnimationChannel {
	const keyAt = (channel: ScalarAnimationChannel, time: number) => channel.keys.find((key) => key.time === time);
	const times = [...new Set([...first.keys, ...second.keys].map((key) => key.time))].sort((one, other) => one - other);
	return normalizeScalarChannel({ channel: { ...first, keys: times.map((time): ScalarAnimationKey => {
		const [one, other] = [keyAt(first, time), keyAt(second, time)];
		const handle = (side: "leftHandle" | "rightHandle") => {
			const [mine, theirs] = [one?.[side], other?.[side]];
			const both = mine && theirs ? { dt: mine.dt, dv: mine.dv + theirs.dv } : (mine ?? theirs);
			return both && { [side]: both };
		};
		return { ...((one ?? other) as ScalarAnimationKey), value: valueAt(first, time) + valueAt(second, time), ...handle("leftHandle"), ...handle("rightHandle") };
	}) } });
}

/** A number of a clip, as stored and with its keyframes, that counts `times`. */
export type Part = { value: number; channel: ScalarAnimationChannel | undefined; times: number };

/** Such numbers added up, and `plus`. */
export function sumOf(parts: readonly Part[], plus: number): { value: number; channel: ScalarAnimationChannel | undefined } {
	// Rounding leaves next to nothing of what does not count, which would bring its keyframes along.
	const counted = parts.filter(({ times }) => Math.abs(times) > 1e-9);
	const still = counted.reduce((sum, { value, channel, times }) => (channel ? sum : sum + value * times), plus);
	const moving = counted.flatMap(({ channel, times }) => (channel ? [mapped(channel, times)] : []));
	return {
		value: counted.reduce((sum, { value, times }) => sum + value * times, plus),
		channel: moving.length > 0 ? mapped(moving.reduce(added), 1, still) : undefined,
	};
}
