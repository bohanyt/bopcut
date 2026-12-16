import { getChannel, getElementLocalTime, hasKeyframesForPath, setChannel, upsertPathKeyframe } from "@/animation";
import { parseGraphicParamPath } from "@/animation/graphic-param-channel";
import { isScalarChannel } from "@/animation/interpolation";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { AnimationPath, CurveHandle, ElementAnimations } from "@/animation/types";
import { carried, carriedBack, elementsById, type Follow, followOf, ownPoseAt } from "@/attach/follow";
import { type Pose, POSE_KEYS, POSE_PATHS, transformOf } from "@/attach/pose";
import { NUMBER_CHANNEL_LAYOUT, type ParamValues } from "@/params";
import type { Transform } from "@/rendering";
import type { SceneTracks, TimelineElement, VisualElement } from "@/timeline";
import { mediaTime, type MediaTime } from "@/wasm";

export function transformValues(transform: Transform) {
	return {
		"transform.positionX": transform.position.x,
		"transform.positionY": transform.position.y,
		"transform.scaleX": transform.scaleX,
		"transform.scaleY": transform.scaleY,
		"transform.rotate": transform.rotate,
	};
}

type TransformValues = ReturnType<typeof transformValues>;

/** A clip when a drag starts: some of its numbers at that moment, by the paths their keyframes have. */
export interface GestureTarget<Values extends Record<string, number>> {
	values: Values;
	animations: VisualElement["animations"];
	localTime: MediaTime;
	isWithinRange: boolean;
	/** For a clip attached to another: `values` say where it is shown, these how its own numbers make that. */
	attached?: { own: Pose; there: Pose; follow: Follow; time: number; space: boolean };
}
/** The scene a dragged clip is in, for one attached to another clip of it. `space`: a 3D scene. */
type Around = { tracks?: SceneTracks; space?: boolean };
export interface TransformGestureTarget extends GestureTarget<TransformValues> {
	transform: Transform;
}

/** The moment a drag of this clip changes, and whether the clip shows then. */
function momentOf(element: VisualElement, timelineTime: number, { tracks, space = false }: Around): Pick<TransformGestureTarget, "animations" | "localTime" | "isWithinRange" | "attached"> {
	const localTime = mediaTime({ ticks: getElementLocalTime({ timelineTime, elementStartTime: element.startTime, elementDuration: element.duration }) });
	const follow = tracks && followOf(element, () => elementsById(tracks));
	const own = ownPoseAt(element, localTime);
	const time = element.startTime + localTime;
	return {
		animations: element.animations,
		localTime,
		...(follow && { attached: { own, there: carried(own, follow, time, space), follow, time, space } }),
		// As the canvas shows it: from its start up to, not at, its end (the next clip shows there).
		isWithinRange: timelineTime >= element.startTime &&
			timelineTime < element.startTime + element.duration,
	};
}

/** The same for any of its numbers: `values` is what they are at that moment. */
export function captureGestureTarget<Values extends Record<string, number>>({ element, timelineTime, values, ...around }: Around & {
	element: VisualElement; timelineTime: number; values: Values;
}): GestureTarget<Values> {
	return { ...momentOf(element, timelineTime, around), values };
}

export function captureTransformGestureTarget({
	element,
	timelineTime,
	...around
}: Around & {
	element: VisualElement;
	timelineTime: number;
}): TransformGestureTarget {
	const moment = momentOf(element, timelineTime, around);
	const transform = transformOf(moment.attached?.there ?? ownPoseAt(element, moment.localTime));
	return { ...moment, transform, values: transformValues(transform) };
}

/** The own numbers of an attached clip that show it at `values`, next to those it has now. */
function ownNumbers({ attached, values: from }: GestureTarget<Record<string, number>>, values: Readonly<Record<string, number | undefined>>): { from: Record<string, number>; to: Record<string, number | undefined> } {
	const { own, there, follow, time, space } = attached!;
	const asked = (...keys: (keyof Pose)[]) => keys.filter((key) => values[POSE_PATHS[key]] !== undefined);
	const places = asked("x", "y", "z"), turns = asked("rotate", "rotateX", "rotateY"), sizes = asked("scaleX", "scaleY");
	const wanted = { ...there };
	for (const key of [...places, ...turns, ...sizes]) wanted[key] = values[POSE_PATHS[key]]!;
	const next = carriedBack(wanted, follow, time, space);
	const to = { ...values };
	for (const key of POSE_KEYS) delete to[POSE_PATHS[key]];
	// What stays in one direction as shown can change in the other way round: all of a kind goes together.
	const changed: (keyof Pose)[] = [
		...(places.length ? (["x", "y", "z"] as const) : []),
		...(turns.length ? (["rotate", "rotateX", "rotateY"] as const) : []),
		...(turns.length || sizes.length ? (["scaleX", "scaleY"] as const) : []),
	];
	for (const key of changed) to[POSE_PATHS[key]] = next[key];
	return { from: { ...from, ...Object.fromEntries(POSE_KEYS.map((key) => [POSE_PATHS[key], own[key]])) }, to };
}

/**
 * Every key of a property with its value mapped: on a clip the playhead is not in, a keyframe at the
 * playhead would not show, so its whole animation moves (or scales: with `slope`, each key's curve
 * handles scale by what that key's value was scaled by).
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
	// Nothing changed (a key already at the smallest size scaled down): no update, so no Undo step.
	if (keys.every((key, index) => key.value === channel.keys[index].value)) return animations;
	return setChannel({ animations, propertyPath, channel: { ...channel, keys } });
}

/** A scale never below the smallest size, on the side (mirrored or not) it has, or `side` had when it is 0. */
export function floorScale(next: number, side: number): number {
	return Math.sign(next || side || 1) * Math.max(MIN_TRANSFORM_SCALE, Math.abs(next));
}

const SCALE_PATHS: readonly string[] = ["transform.scaleX", "transform.scaleY"];

/**
 * A keyed property of a clip the playhead is not in, changed from `from` to `to` as the canvas drag
 * shows it: every key moves by the difference, or for a scale, scales by the ratio (never below the
 * smallest size, a flip kept), as Properties does for several clips. A scale shown below the smallest size
 * (or at none) gives no true ratio: there its keys move by the difference, still kept above it. A rotation
 * about a shared point moves the position keys by the clip's own move; they are not turned with it.
 */
function shiftAllKeys({ animations, propertyPath, from, to }: {
	animations: ElementAnimations | undefined;
	propertyPath: string;
	from: number;
	to: number;
}): ElementAnimations | undefined {
	const scale = SCALE_PATHS.includes(propertyPath);
	if (!scale) return mapKeyValues({ animations, propertyPath, map: (value) => value + (to - from) });
	if (Math.abs(from) < MIN_TRANSFORM_SCALE) {
		return mapKeyValues({ animations, propertyPath, map: (value) => floorScale(value + (to - from), value) });
	}
	const ratio = to / from;
	return mapKeyValues({
		animations,
		propertyPath,
		// Scaled to nothing, a key keeps its side (mirrored or not) at the smallest size.
		map: (value) => floorScale(value * ratio, value),
		slope: (value, mapped) => value === 0 ? ratio : mapped / value,
	});
}

/** The update that gives a clip these numbers: as settings, or as keyframes at the playhead where it has some. */
export function buildTransformGesturePatch<Values extends Record<string, number>>({
	target,
	values,
}: {
	target: GestureTarget<Values>;
	values: Partial<Values>;
}): Partial<TimelineElement> {
	const params: ParamValues = {};
	let animations = target.animations;
	const { from, to } = target.attached ? ownNumbers(target, values) : { from: target.values as Record<string, number>, to: values as Record<string, number | undefined> };
	for (const propertyPath of Object.keys(to)) {
		const value = to[propertyPath];
		// A shared-pivot rotation can leave tiny floating-point residues on an unchanged axis.
		if (value === undefined || !Number.isFinite(value) ||
			Math.abs(value - from[propertyPath]) < (target.attached ? 1e-7 : 1e-9)) continue;
		if (!hasKeyframesForPath({ animations, propertyPath })) {
			// The keyframes of a graphic's own setting have a path of their own.
			params[parseGraphicParamPath({ propertyPath })?.paramKey ?? propertyPath] = value;
		} else if (target.isWithinRange) {
			animations = upsertPathKeyframe({
				animations,
				propertyPath,
				time: target.localTime,
				value,
				channelLayout: NUMBER_CHANNEL_LAYOUT,
				coerceValue: ({ value }) => value,
			});
		} else {
			// A plain value would never show (the keys draw it), and a key at the playhead would not either.
			animations = shiftAllKeys({ animations, propertyPath, from: from[propertyPath], to: value });
		}
	}
	return { params, ...(animations !== target.animations && { animations }) };
}
