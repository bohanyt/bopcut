// What a number does over its whole clip, for the small drawings of it: in the panel of *Moves by itself*, behind a
// keyframe lane and above the graph editor's handles.
import type { AnimationPath, ElementAnimations, ScalarAnimationChannel } from "@/animation/types";
import { isLeafChannelData } from "./channel-data";
import { channelActs, getNormalizedScalarValueAtTime, isScalarChannel, normalizeScalarChannel } from "./interpolation";
import type { ValueLimits } from "./limits";
import { springLength, swayRound, wiggleStep } from "./rules";

export interface ValueCurve {
	/** Moments of the clip (ticks, in order) and the value there. */
	points: readonly (readonly [time: number, value: number])[];
	low: number;
	high: number;
	duration: number;
	/** Ticks of one round, where it goes the same way again and again. */
	round?: number;
	/** Where the next rounds of a loop begin. */
	rounds: readonly number[];
}

/** Values a drawing takes: enough for its width, more where the value turns often, and never more than it can show. */
const FEWEST = 120;
const PER_TURN = 12;
/** A number that no round divides, so a fast movement is a band and not a slow wave that is not there. */
const MOST = 1201;
const SPRING_POINTS = 32;
/** More rounds than this are too close to tell apart. */
const MOST_ROUNDS = 400;

const cache = new WeakMap<ScalarAnimationChannel, { value: number; duration: number; limits: ValueLimits | undefined; curve: ValueCurve }>();
const sameLimits = (one: ValueLimits | undefined, other: ValueLimits | undefined) => one === other || (one?.min === other?.min && one?.max === other?.max && one?.minMagnitude === other?.minMagnitude);

/**
 * The curve of a property from the clip's start to its end (`duration`, ticks); nothing for one that stands
 * still, and for a color. `value` is the property's own, and `limits` how far it goes (both of `resolveAnimationTarget`,
 * as what is drawn on the frame has them). One channel keeps its last one, so a clip that is drawn again costs nothing.
 */
export function valueCurveOf({ animations, propertyPath, value, limits, duration }: {
	animations: ElementAnimations | undefined; propertyPath: AnimationPath; value: number; limits: ValueLimits | undefined; duration: number;
}): ValueCurve | null {
	const channel = animations?.[propertyPath];
	if (!isLeafChannelData(channel) || !isScalarChannel(channel) || !channelActs(channel) || !(duration > 0)) return null;
	const known = cache.get(channel);
	if (known?.value === value && known.duration === duration && sameLimits(known.limits, limits)) return known.curve;
	const curve = drawn(normalizeScalarChannel({ channel }), value, limits, duration);
	cache.set(channel, { value, duration, limits, curve });
	return curve;
}

function drawn(channel: ScalarAnimationChannel, value: number, limits: ValueLimits | undefined, duration: number): ValueCurve {
	const { keys, rule } = channel;
	const span = keys.length > 1 ? keys[keys.length - 1].time - keys[0].time : 0;
	const round = rule?.kind === "loop" ? (rule.mode === "mirror" ? 2 * span : span) : rule?.kind === "sway" ? swayRound(rule) : 0;
	const turn = rule?.kind === "wiggle" ? wiggleStep(rule) : rule?.kind === "loop" ? span / Math.max(1, keys.length - 1) : round;
	const count = Math.round(Math.min(MOST, Math.max(FEWEST, turn > 0 ? (duration / turn) * PER_TURN : 0)));
	const times = new Set(Array.from({ length: count + 1 }, (_, index) => Math.round((index / count) * duration)));
	const add = (time: number) => { if (time >= 0 && time <= duration) times.add(Math.round(time)); };
	for (const { time } of keys) {
		// A value that jumps at a key is drawn as a jump.
		add(time - 1);
		add(time);
		if (rule?.kind === "spring") for (let index = 1; index <= SPRING_POINTS; index++) add(time + (springLength(rule) * index) / SPRING_POINTS);
	}
	const rounds: number[] = [];
	if (rule?.kind === "loop" && round > 0 && (duration - keys[0].time) / round <= MOST_ROUNDS) {
		for (let time = keys[0].time + round; time < duration; time += round) {
			if (time <= 0) continue;
			rounds.push(time);
			add(time);
			add(time + 1);
		}
	}
	const points = [...times].sort((one, other) => one - other).map((time) => [time, getNormalizedScalarValueAtTime({ channel, time, fallbackValue: value, limits })] as const);
	const values = points.map(([, at]) => at);
	return { points, low: Math.min(...values), high: Math.max(...values), duration, rounds, ...(round > 0 && { round }) };
}

const WIDTH = 1000;
const HEIGHT = 100;
/** Room above and below, for the width of the line. */
const EDGE = 8;
const paths = new WeakMap<ValueCurve, string>();

/** The curve as a path in a box of `CURVE_BOX`, time to the right and the value up; a value that stays is a line in the middle. */
export function curvePath(curve: ValueCurve): string {
	const known = paths.get(curve);
	if (known) return known;
	const { points, low, high, duration } = curve;
	const reach = high - low;
	const path = `M${points.map(([time, value]) => `${((time / duration) * WIDTH).toFixed(1)} ${(reach > 0 ? HEIGHT - EDGE - ((value - low) / reach) * (HEIGHT - 2 * EDGE) : HEIGHT / 2).toFixed(1)}`).join("L")}`;
	paths.set(curve, path);
	return path;
}
export const CURVE_BOX = `0 0 ${WIDTH} ${HEIGHT}`;
