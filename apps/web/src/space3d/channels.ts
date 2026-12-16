// Keyframes of a clip's numbers, scaled, moved and added up, for a clip that gets another place.
import { splitAnimationsAtTime } from "@/animation";
import { isLeafChannelData } from "@/animation/channel-data";
import { getNormalizedScalarValueAtTime, isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import type { ElementAnimations, ScalarAnimationChannel, ScalarAnimationKey } from "@/animation/types";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";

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

const valueAt = (channel: ScalarAnimationChannel, time: number): number => getNormalizedScalarValueAtTime({ channel, time, fallbackValue: 0 });

/** The keys of a channel with one at each of these times (in order) too: they play the same. */
function keysAt(channel: ScalarAnimationChannel, times: readonly MediaTime[]): ScalarAnimationKey[] {
	const { keys } = channel;
	const [first, last] = [keys[0], keys[keys.length - 1]];
	const still = (time: MediaTime): ScalarAnimationKey => ({ id: `${last.id}-${time}`, time, value: valueAt(channel, time), segmentToNext: "linear", tangentMode: "flat" });
	const before = times.filter((time) => time < first.time).map(still);
	const after = times.filter((time) => time > last.time).map(still);
	const within: ScalarAnimationKey[] = [];
	let from = first;
	let at = before.length;
	for (let next of keys.slice(1)) {
		for (; times[at] < next.time; at++) {
			const time = times[at];
			if (time <= from.time) continue;
			const { leftAnimations, rightAnimations } = splitAnimationsAtTime({ animations: { value: { keys: [from, next] } }, splitTime: time });
			const [left, right] = [scalarOf(leftAnimations, "value")!.keys, scalarOf(rightAnimations, "value")!.keys];
			within.push({ ...left[0], leftHandle: from.leftHandle });
			from = { ...right[0], leftHandle: left[1].leftHandle, time };
			next = { ...next, leftHandle: right[1].leftHandle };
		}
		within.push(from);
		from = next;
	}
	return [...before, ...within, after.length > 0 ? { ...from, segmentToNext: "linear" } : from, ...after];
}

/** How far two curves added up may be from the sum, as a share of how far it moves. */
const CLOSE = 1 / 1000;
/** No film shows more pictures a second. */
const SHORT = TICKS_PER_SECOND / 60;

/** Two channels as one: with a key where either has one, and where one curve cannot be both (they ease differently) more of them. */
function added(first: ScalarAnimationChannel, second: ScalarAnimationChannel): ScalarAnimationChannel {
	// Two keys at one time are a jump there: here the first of them comes a tick earlier.
	const both = [first, second].map((channel) => normalizeScalarChannel({ channel: { ...channel, keys: channel.keys.map((key, index, keys) => (keys[index + 1]?.time === key.time ? { ...key, time: (key.time - 1) as MediaTime } : key)) } }));
	const sumAt = (time: number) => both.reduce((sum, channel) => sum + valueAt(channel, time), 0);
	let sum = addedAt(both, []);
	for (let more: MediaTime[] = []; ;) {
		const [low, high] = sum.keys.reduce(([least, most], { value }) => [Math.min(least, value), Math.max(most, value)], [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
		const close = Math.max(1e-9, (high - low) * CLOSE);
		const off = sum.keys.slice(1).flatMap(({ time }, index) => {
			const from = sum.keys[index].time;
			const far = (share: number) => {
				const at = Math.round(from + (time - from) * share);
				return Math.abs(valueAt(sum, at) - sumAt(at)) > close;
			};
			return time - from > SHORT && [0.25, 0.5, 0.75].some(far) ? [mediaTime({ ticks: Math.round((from + time) / 2) })] : [];
		});
		if (off.length === 0) return sum;
		more = [...more, ...off];
		sum = addedAt(both, more);
	}
}

function addedAt(both: readonly ScalarAnimationChannel[], more: readonly MediaTime[]): ScalarAnimationChannel {
	// A value held until it jumps, while the other one moves: the jump is the last tick.
	const jumps = both.every(({ keys }) => keys.every(({ segmentToNext }) => segmentToNext === "step")) ? []
		: both.flatMap(({ keys }) => keys.slice(1).filter((key, index) => keys[index].segmentToNext === "step" && key.time - keys[index].time > 1).map(({ time }) => time - 1));
	const times = [...new Set([...both.flatMap(({ keys }) => keys.map(({ time }) => time as number)), ...jumps, ...more])].sort((one, other) => one - other) as MediaTime[];
	const [mine, theirs] = both.map((channel) => keysAt(channel, times));
	const keys = times.map((time, index): ScalarAnimationKey => {
		const [one, other] = [mine[index], theirs[index]];
		const kinds = [one.segmentToNext, other.segmentToNext];
		// How both go on from here and come in there, as if either were a curve.
		const handle = (side: "leftHandle" | "rightHandle") => {
			const to = side === "rightHandle" ? index + 1 : index - 1;
			if (to < 0 || to >= times.length) return undefined;
			const each = [mine, theirs].map((all) => {
				const curved = all[Math.min(index, to)].segmentToNext === "bezier" && all[index][side];
				return curved || { dt: ((times[to] - time) / 3) as MediaTime, dv: all[Math.min(index, to)].segmentToNext === "step" ? 0 : (all[to].value - all[index].value) / 3 };
			});
			const [most, least] = Math.abs(each[0].dv) >= Math.abs(each[1].dv) ? each : [each[1], each[0]];
			return { dt: most.dt, dv: most.dv + least.dv };
		};
		return {
			...one, value: one.value + other.value, leftHandle: handle("leftHandle"), rightHandle: handle("rightHandle"),
			segmentToNext: kinds.includes("bezier") ? "bezier" : kinds.includes("linear") ? "linear" : "step",
			tangentMode: one.tangentMode === other.tangentMode ? one.tangentMode : "broken",
		};
	});
	return normalizeScalarChannel({ channel: { ...both[0], keys } });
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
