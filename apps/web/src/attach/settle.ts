// A clip let go by what it follows: its settings and keyframes put it where it was seen.
import {
	bakeRules, getChannel, hasKeyframesForPath, resolveAnimationPathValueAtTime, setChannel, shiftAnimationTimes, splitAnimationsAtTime,
} from "@/animation";
import { isScalarChannel } from "@/animation/interpolation";
import { mapKeyValues } from "@/animation/map-key-values";
import { getFollow } from "@/animation/rule-edits";
import type { ElementAnimations, ScalarAnimationKey } from "@/animation/types";
import { buildTransformFromParams } from "@/rendering";
import { readPlace3d } from "@/space3d/place";
import { isSceneClip } from "@/space3d/scene-roles";
import type { TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { type Follow, ownPoseAt, poseOf, shownPose } from "./follow";
import { type Pose, POSE_KEYS, POSE_PATHS } from "./pose";

/** How often a movement without keyframes of its own (round a turning clip) is looked at. */
const STEP = TICKS_PER_SECOND / 60;
/** How far from what was seen a number may be: pixels, degrees, or a share of the size. */
const CLOSE: Record<keyof Pose, number> = { x: 0.05, y: 0.05, z: 0.05, rotate: 0.01, rotateX: 0.01, rotateY: 0.01, scaleX: 5e-5, scaleY: 5e-5 };
const FLAT_KEYS: readonly (keyof Pose)[] = ["x", "y", "rotate", "scaleX", "scaleY"];

type Samples = { times: number[]; values: number[] };
const rounded = (key: keyof Pose, value: number) => {
	const by = key === "scaleX" || key === "scaleY" ? 1e6 : 1e4;
	// No "-0" among the settings.
	return Math.round(value * by) / by + 0;
};

const PATHS = POSE_KEYS.map((key) => POSE_PATHS[key]);

/** The keyframes of a clip's place, with what its rules do as keyframes too. `still`: its place without any. */
const played = (animations: ElementAnimations | undefined, still: Pose, duration: number) =>
	bakeRules({ animations, paths: PATHS, duration, valueOf: (path) => still[POSE_KEYS[PATHS.findIndex((known) => known === path)]] });

const stillPose = ({ params }: TimelineElement): Pose => poseOf(buildTransformFromParams({ params }), readPlace3d(params));
const ownMoves = (element: TimelineElement): ElementAnimations[] => {
	const own = played(element.animations, stillPose(element), element.duration);
	return own ? [own] : [];
};

/** The clip's keyframes, where a rule without any gets its value as one: that goes along when it moves. */
const withRuleKeys = (element: TimelineElement) => POSE_KEYS.reduce((animations, key) => {
	const propertyPath = POSE_PATHS[key];
	const channel = getChannel({ animations, propertyPath });
	if (!channel || !isScalarChannel(channel) || channel.keys.length > 0) return animations;
	return setChannel({ animations, propertyPath, channel: { ...channel, keys: [{ id: generateUUID(), time: mediaTime({ ticks: 0 }), value: stillPose(element)[key], segmentToNext: "linear", tangentMode: "flat" }] } });
}, element.animations);

/** All that has keyframes and moves the clip, with its keyframes at the clip's own times. */
function movers(element: TimelineElement, follow: Follow): ElementAnimations[] {
	const through = ({ holders }: Follow): ElementAnimations[] => holders.flatMap(({ startTime, duration, transform, place, animations, follow: above }) => {
		// What is followed stays as it ended after its end, and is as it starts before its start.
		const shifted = shiftAnimationTimes({ animations: within(played(animations, poseOf(transform, place), duration), duration), offset: (startTime - element.startTime) as MediaTime });
		const here = within(shifted, element.duration);
		return [...(here ? [here] : []), ...(above ? through(above) : [])];
	});
	return [...ownMoves(element), ...through(follow)];
}

/** The keyframes of its place from a clip's start to its end, with one at each where they go on past it. */
function within(animations: ElementAnimations | undefined, duration: number): ElementAnimations | undefined {
	let kept: ElementAnimations | undefined;
	for (const propertyPath of Object.values(POSE_PATHS)) {
		let channel = getChannel({ animations, propertyPath });
		const cut = (time: number, side: "leftAnimations" | "rightAnimations") => {
			const only = setChannel({ animations: undefined, propertyPath, channel });
			channel = getChannel({ animations: splitAnimationsAtTime({ animations: only, splitTime: time as MediaTime })[side], propertyPath });
		};
		if (channel?.keys.some(({ time }) => time > duration)) cut(duration, "leftAnimations");
		if (channel?.keys.some(({ time }) => time < 0)) cut(0, "rightAnimations");
		if (channel) kept = setChannel({ animations: kept, propertyPath, channel });
	}
	return kept;
}

const keyTimes = (animations: ElementAnimations): number[] => POSE_KEYS.flatMap((key) => {
	const channel = getChannel({ animations, propertyPath: POSE_PATHS[key] });
	return channel ? channel.keys.map(({ time }) => time as number) : [];
});

/** The moments that tell how the clip moves: often where something moves, and both sides of every jump. */
function momentsOf({ duration, startTime }: TimelineElement, moving: readonly ElementAnimations[], follow: Follow): number[] {
	const starts = ({ holders }: Follow): number[] => holders.flatMap((holder) => [holder.startTime - startTime, holder.startTime - startTime + holder.duration, ...(holder.follow ? starts(holder.follow) : [])]);
	const marks = [...moving.flatMap(keyTimes), ...starts(follow)].filter((time) => time > 0 && time < duration);
	const times = new Set<number>([0, duration, ...marks, ...marks.map((time) => time - 1)]);
	if (marks.length > 0 || moving.length > 0) {
		const keys = moving.flatMap(keyTimes);
		const from = Math.max(0, Math.min(...keys, duration)), to = Math.min(duration, Math.max(...keys, 0));
		for (let time = from; time < to; time += STEP) times.add(Math.round(time));
	}
	return [...times].sort((one, other) => one - other);
}

/** `a` and `b` for which `values` are `a` times `from` plus `b`, all of them this close; undefined where none are. */
function lineThrough(from: readonly number[], values: readonly number[], close: number): { a: number; b: number } | undefined {
	let low = 0, high = 0;
	for (let i = 1; i < from.length; i++) {
		if (from[i] < from[low]) low = i;
		if (from[i] > from[high]) high = i;
	}
	if (from[high] - from[low] < 1e-9) return undefined;
	const a = (values[high] - values[low]) / (from[high] - from[low]);
	const b = values[low] - a * from[low];
	return values.every((value, i) => Math.abs(a * from[i] + b - value) <= close) ? { a, b } : undefined;
}

/** Straight pieces through the samples, as few as stay this close to all of them. */
function thinned({ times, values }: Samples, close: number): number[] {
	const kept = new Set([0, times.length - 1]);
	const open: [number, number][] = [[0, times.length - 1]];
	while (open.length > 0) {
		const [from, to] = open.pop()!;
		let far = close, at = -1;
		for (let i = from + 1; i < to; i++) {
			const straight = values[from] + ((values[to] - values[from]) * (times[i] - times[from])) / (times[to] - times[from]);
			if (Math.abs(values[i] - straight) > far) { far = Math.abs(values[i] - straight); at = i; }
		}
		if (at < 0) continue;
		kept.add(at);
		open.push([from, at], [at, to]);
	}
	return [...kept].sort((one, other) => one - other);
}

/**
 * The clip on its own, where it was seen while it followed. Where that moved it, its keyframes do now: those
 * of what it followed where they are the same movement, else straight pieces close to it. `heldAt` (a moment
 * of the timeline): what it followed counts only as it is then, so the clip stays where it is seen at that
 * moment and from there goes its own way. `space`: in a 3D scene.
 */
export function settled<E extends TimelineElement>(element: E, { follow, space, heldAt }: { follow: Follow | undefined; space: boolean; heldAt?: number }): E {
	const { attachedTo: _, ...rest } = element;
	const free = rest as E;
	if (!follow) return free;
	const moving = heldAt === undefined ? movers(element, follow) : ownMoves(element);
	const whole = withRuleKeys(element);
	const times = momentsOf(element, moving, heldAt === undefined ? follow : { holders: [], rest: follow.rest });
	const faceCamera = readPlace3d(element.params).faceCamera;
	const own = times.map((time) => ownPoseAt(element, time));
	const seen = own.map((pose, i) => shownPose(pose, follow, heldAt ?? element.startTime + times[i], space, faceCamera));
	const keys = space ? POSE_KEYS.filter((key) => !((faceCamera || isSceneClip(element)) && (key === "rotateX" || key === "rotateY"))) : FLAT_KEYS;

	const params = { ...element.params };
	let animations = element.animations;
	for (const key of keys) {
		const propertyPath = POSE_PATHS[key];
		const close = CLOSE[key];
		const values = seen.map((pose) => pose[key]);
		if (values.every((value, i) => Math.abs(value - own[i][key]) <= close / 100)) continue;
		params[propertyPath] = rounded(key, values[0]);
		const shift = values[0] - own[0][key];
		if (getFollow({ animations, propertyPath }) && values.every((value, i) => Math.abs(value - own[i][key] - shift) <= close)) {
			// Only moved: it goes on following the clip that gives it this number.
			animations = mapKeyValues({ animations, propertyPath, map: (value) => rounded(key, value + shift) });
			continue;
		}
		if (values.every((value) => Math.abs(value - values[0]) <= close)) {
			animations = setChannel({ animations, propertyPath, channel: undefined });
			continue;
		}
		animations = keysLike({ animations, moving: whole ? [whole, ...moving] : moving, propertyPath, times, values, close, key });
		const channel = getChannel({ animations, propertyPath });
		// And is its value again.
		if (channel && isScalarChannel(channel) && channel.rule && channel.keys.length === 1 && !hasKeyframesForPath({ animations: element.animations, propertyPath })) {
			params[propertyPath] = channel.keys[0].value;
			animations = setChannel({ animations, propertyPath, channel: { ...channel, keys: [] } });
		}
	}
	return { ...free, params, animations };
}

/** The clip's keyframes with those of `propertyPath` going through `values` at `times`. */
function keysLike({ animations, moving, propertyPath, times, values, close, key: shown }: Samples & {
	animations: ElementAnimations | undefined; moving: readonly ElementAnimations[]; propertyPath: string; close: number; key: keyof Pose;
}): ElementAnimations | undefined {
	// The same movement as one that has keyframes: those, with their easing.
	for (const source of moving) {
		for (const from of [POSE_PATHS[shown], ...POSE_KEYS.map((key) => POSE_PATHS[key])]) {
			if (!hasKeyframesForPath({ animations: source, propertyPath: from })) continue;
			const line = lineThrough(times.map((localTime) => resolveAnimationPathValueAtTime({ animations: source, propertyPath: from, localTime, fallbackValue: 0 })), values, close);
			if (!line) continue;
			const mapped = mapKeyValues({ animations: source, propertyPath: from, map: (value) => rounded(shown, line.a * value + line.b), slope: () => line.a });
			const channel = getChannel({ animations: mapped, propertyPath: from });
			if (!channel || !isScalarChannel(channel)) continue;
			return setChannel({ animations, propertyPath, channel: { ...channel, keys: channel.keys.map((key) => ({ ...key, id: generateUUID() })) } });
		}
	}
	const keys = thinned({ times, values }, close).map((i): ScalarAnimationKey => ({
		id: generateUUID(), time: mediaTime({ ticks: times[i] }), value: rounded(shown, values[i]), segmentToNext: "linear", tangentMode: "flat",
	}));
	return setChannel({ animations, propertyPath, channel: { keys } });
}
