// A rule turned into keyframes that play the same: a loop becomes its keys again and again, a sway a key at
// each end of its swing, and the others as few curves as stay on them.
import type { CurveHandle, PropertyRule, ScalarAnimationChannel, ScalarAnimationKey, SwayRule } from "@/animation/types";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { getNormalizedScalarValueAtTime, normalizeScalarChannel } from "./interpolation";
import { capped, type ValueLimits, withinLimits } from "./limits";
import { springLength, swayRound, swingSign, wiggleStep } from "./rules";

/** How far a curve may be from the rule, as a share of how far the property moves. */
const CLOSE = 1 / 1000;
/** Ticks between the moments that are compared: no film shows more pictures a second. */
const LOOK = TICKS_PER_SECOND / 60;
/** The handles of a curve between two ends of a swing, as a share of the way: within 1/4000 of a sine. */
const SINE_HANDLE = 0.3645;
/** A loop of a few ticks on a long clip would get more keys than the editor can hold: it stops there. A sway has no round that short. */
const MOST_KEYS = 50_000;

type Key = Omit<ScalarAnimationKey, "id">;
const ticks = (time: number) => mediaTime({ ticks: Math.round(time) });

/**
 * The channel without its rule, with keys from the clip's start to its end (`duration`, ticks) that play as
 * the rule did. `value`: the property's own value, which a rule without keys moves around, and `limits` how far
 * it goes. The channels of one color get the same keys, with the same names (`idOf` a key's number): where one
 * of them jumps back as it loops (`jumps`), all do.
 */
export function ruleAsKeys({ channel, value, limits, duration, jumps, idOf }: {
	channel: ScalarAnimationChannel; value: number; limits: ValueLimits | undefined; duration: number; jumps: boolean; idOf: (index: number) => string;
}): ScalarAnimationChannel {
	const { rule, follow, ...rest } = normalizeScalarChannel({ channel });
	// What it follows can go further than it goes itself: where it stops is part of the curve then.
	const stops = follow !== undefined && limits !== undefined && goesPast(rest.keys, limits);
	if (!rule && !stops) return rest;
	const keys = !rule || stops ? curvesOn({ channel: { ...rest, follow, ...(rule && { rule }) }, rule, value, limits, duration })
		: rule.kind === "loop" ? loopedKeys({ keys: rest.keys, mirror: rule.mode === "mirror", jumps, duration })
		: rule.kind === "sway" && rest.keys.length === 0 && !meets(limits, value, rule.amount) ? swingsOf({ rule, value, by: rule.amount * swingSign(value, limits), duration })
		: curvesOn({ channel: { ...rest, rule }, rule, value, limits, duration });
	return normalizeScalarChannel({ channel: { ...rest, keys: keys.map((key, index) => ({ ...key, id: idOf(index) })) } });
}

/** Whether a key, or the curve it leaves or arrives by, is past a limit. */
const goesPast = (keys: readonly Key[], limits: ValueLimits): boolean => keys.some(({ value, leftHandle, rightHandle }) =>
	[value, value + (leftHandle?.dv ?? 0), value + (rightHandle?.dv ?? 0)].some((number) => capped(number, limits) !== number));

// --- loop ---

const backwards = (handle: CurveHandle | undefined): CurveHandle | undefined => handle && { dt: ticks(-handle.dt), dv: handle.dv };

/** One round of a loop: its keys up to, not with, the first one of the next round. */
function roundOf(keys: readonly Key[], mirror: boolean, jumps: boolean): Key[] {
	const [first, last] = [keys[0], keys[keys.length - 1]];
	if (!mirror) {
		if (jumps) return [...keys.slice(0, -1), { ...last, segmentToNext: "step" }];
		return [{ ...first, leftHandle: last.leftHandle }, ...keys.slice(1, -1)];
	}
	const turn = last.time;
	const back: Key[] = [];
	for (let index = keys.length - 1; index > 0; index--) {
		const [key, before] = [keys[index], keys[index - 1]];
		const time = ticks(2 * turn - key.time);
		if (before.segmentToNext === "step") {
			// It held the value before this key: backwards it holds that one from here on.
			back.push({ ...key, time, leftHandle: backwards(key.rightHandle), rightHandle: undefined, segmentToNext: "step" });
			back.push({ ...before, time: ticks(time + 1), leftHandle: undefined, rightHandle: undefined, segmentToNext: "step" });
		} else {
			back.push({ ...key, time, leftHandle: backwards(key.rightHandle), rightHandle: backwards(key.leftHandle), segmentToNext: before.segmentToNext });
		}
	}
	// The last key is where it turns: it comes in as it did, and leaves the same way back.
	back[0] = { ...back[0], leftHandle: last.leftHandle };
	return [{ ...first, leftHandle: backwards(first.rightHandle) }, ...keys.slice(1, -1), ...back];
}

/** Whether a loop does not end where it began. */
export const jumpsBack = ({ keys, rule }: ScalarAnimationChannel): boolean => rule?.kind === "loop" && rule.mode === "repeat" && keys[0]?.value !== keys[keys.length - 1]?.value;

function loopedKeys({ keys, mirror, jumps, duration }: { keys: readonly Key[]; mirror: boolean; jumps: boolean; duration: number }): Key[] {
	const [first, last] = [keys[0], keys[keys.length - 1]];
	const length = keys.length < 2 ? 0 : last.time - first.time;
	if (length <= 0) return [...keys];
	const round = roundOf(keys, mirror, jumps);
	const every = mirror ? 2 * length : length;
	const played: Key[] = [];
	// A round that is over before the clip starts is not needed.
	const from = Math.max(0, Math.ceil(-first.time / every) - 1);
	let index = from;
	for (; index === from || (first.time + index * every < duration && played.length < MOST_KEYS); index++) {
		// It jumps one tick after the last key, which is seen where it is.
		for (const [at, key] of round.entries()) played.push({ ...key, time: ticks(key.time + index * every + (jumps && at === 0 && index > 0 ? 1 : 0)) });
	}
	if (!jumps) played.push({ ...round[0], time: ticks(first.time + index * every) });
	return played;
}

// --- sway ---

/** Whether a movement `by` to both sides of the value meets a limit. */
const meets = (limits: ValueLimits | undefined, value: number, by: number): boolean => !!limits && [value - by, value + by].some((end) => withinLimits(end, value, limits) !== end);

/** A sway around one value, as a person would key it: both ends of the swing, from the last one before the clip to the first one after it. */
function swingsOf({ rule, value, by, duration }: { rule: SwayRule; value: number; by: number; duration: number }): Key[] {
	const half = swayRound(rule) / 2;
	const shift = rule.shift ?? 0;
	// It is furthest, `by`, a quarter of a round after the value itself, and to the other side half a round later.
	const endAt = (index: number) => ticks((index + 0.5) * half - shift);
	const first = Math.floor(shift / half - 0.5);
	const keys: Key[] = [];
	for (let index = first; keys.length < 2 || endAt(index - 1) < duration; index++) {
		keys.push({
			time: endAt(index), value: value + (index % 2 === 0 ? by : -by), segmentToNext: "bezier", tangentMode: "flat",
			leftHandle: { dt: ticks(-SINE_HANDLE * half), dv: 0 }, rightHandle: { dt: ticks(SINE_HANDLE * half), dv: 0 },
		});
	}
	return keys;
}

// --- wiggle and spring, a sway on keys, and what stops at a limit ---

function curvesOn({ channel, rule, value, limits, duration }: { channel: ScalarAnimationChannel; rule: PropertyRule | undefined; value: number; limits: ValueLimits | undefined; duration: number }): Key[] {
	const valueAt = (time: number) => getNormalizedScalarValueAtTime({ channel, time, fallbackValue: value, limits });
	// Where its course changes: between these it is smooth.
	const bends = new Set<number>();
	for (const key of channel.keys) {
		bends.add(key.time);
		if (rule?.kind === "spring") bends.add(Math.round(key.time + springLength(rule)));
	}
	if (rule?.kind === "wiggle" || rule?.kind === "sway") {
		const step = rule.kind === "wiggle" ? wiggleStep(rule) : swayRound(rule) / 4;
		const shift = rule.shift ?? 0;
		for (let index = Math.ceil(shift / step); index * step - shift < duration; index++) bends.add(Math.round(index * step - shift));
	}
	// Where a limit stops it, and where it comes back.
	if (limits) {
		const free: ValueLimits | undefined = limits.minMagnitude === undefined ? undefined : { minMagnitude: Number.NEGATIVE_INFINITY };
		const isFree = (time: number) => valueAt(time) === getNormalizedScalarValueAtTime({ channel, time, fallbackValue: value, limits: free });
		for (let time = 0, was = isFree(0); time < duration; time += LOOK) {
			const next = Math.min(duration, time + LOOK);
			if (isFree(next) === was) continue;
			let [before, after] = [time, next];
			while (after - before > 1) {
				const middle = Math.floor((before + after) / 2);
				if (isFree(middle) === was) before = middle;
				else after = middle;
			}
			bends.add(after);
			was = !was;
		}
	}
	const stops = [0, ...[...bends].filter((time) => time > 0 && time < duration).sort((one, other) => one - other), Math.max(1, duration)];

	let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
	const look = (time: number) => {
		const seen = valueAt(time);
		low = Math.min(low, seen);
		high = Math.max(high, seen);
	};
	stops.forEach(look);
	for (let time = 0; time < duration; time += LOOK) look(time);
	return curveKeys({ valueAt, stops, close: Math.max(1e-9, (high - low) * CLOSE) });
}

/** As few keys as stay `close` to `valueAt`, with one at each of `stops` (ticks, in order): between two of those it is smooth. */
export function curveKeys({ valueAt, stops, close }: { valueAt: (time: number) => number; stops: readonly number[]; close: number }): Key[] {
	const keys: Key[] = [];
	const add = (curve: Curve) => {
		const last = keys[keys.length - 1];
		const span = curve.to - curve.from;
		const leaves = { dt: ticks(span / 3), dv: (curve.leaves * span) / 3 };
		const arrives = { dt: ticks(-span / 3), dv: (-curve.arrives * span) / 3 };
		if (last?.time === curve.from) keys[keys.length - 1] = { ...last, rightHandle: leaves, segmentToNext: "bezier" };
		else keys.push({ time: ticks(curve.from), value: curve.start, rightHandle: leaves, segmentToNext: "bezier", tangentMode: "broken" });
		keys.push({ time: ticks(curve.to), value: curve.end, leftHandle: arrives, segmentToNext: "linear", tangentMode: "broken" });
	};
	for (let index = 0; index + 1 < stops.length; index++) {
		const [from, to] = [stops[index], stops[index + 1]];
		// A value that jumps at `to` is there one tick later than the curve that comes before it.
		const jumps = to - from > 2 && Math.abs(valueAt(to) - valueAt(to - 1)) > close;
		for (const curve of curvesThrough({ valueAt, from, to: jumps ? to - 1 : to, close })) add(curve);
		if (jumps) keys.push({ time: ticks(to), value: valueAt(to), segmentToNext: "linear", tangentMode: "broken" });
	}
	return keys;
}

/** A smooth piece: its ends, and how steep it is there (per tick). */
type Curve = { from: number; to: number; start: number; end: number; leaves: number; arrives: number };

/** As few curves from `from` to `to` as stay `close` to `valueAt` in between. */
function curvesThrough({ valueAt, from, to, close }: { valueAt: (time: number) => number; from: number; to: number; close: number }): Curve[] {
	const near = Math.min(8, (to - from) / 4);
	const [start, end] = [valueAt(from), valueAt(to)];
	const curve: Curve = { from, to, start, end, leaves: (valueAt(from + near) - start) / near, arrives: (end - valueAt(to - near)) / near };
	let middle: number | undefined;
	let off = close;
	for (let time = Math.ceil((from + 1) / LOOK) * LOOK; time < to; time += LOOK) {
		const away = Math.abs(onCurve(curve, time) - valueAt(time));
		if (away > off) {
			off = away;
			middle = time;
		}
	}
	if (middle === undefined) return [curve];
	const half = Math.round(middle);
	if (half <= from || half >= to) return [curve];
	return [...curvesThrough({ valueAt, from, to: half, close }), ...curvesThrough({ valueAt, from: half, to, close })];
}

function onCurve({ from, to, start, end, leaves, arrives }: Curve, time: number): number {
	const span = to - from;
	const t = (time - from) / span;
	const [out, into] = [leaves * span, arrives * span];
	return start + t * (out + t * (3 * (end - start) - 2 * out - into + t * (2 * (start - end) + out + into)));
}
