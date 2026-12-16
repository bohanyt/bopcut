import { getChannel, getElementLocalTime, hasKeyframesForPath, setChannel, upsertPathKeyframe } from "@/animation";
import { parseGraphicParamPath } from "@/animation/graphic-param-channel";
import { isScalarChannel } from "@/animation/interpolation";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { AnimationPath, CurveHandle, ElementAnimations } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT, type ParamValues } from "@/params";
import { buildTransformFromParams, type Transform } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import type { TimelineElement, VisualElement } from "@/timeline";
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
}
export interface TransformGestureTarget extends GestureTarget<TransformValues> {
	transform: Transform;
}

/** The moment a drag of this clip changes, and whether the clip shows then. */
function momentOf(element: VisualElement, timelineTime: number): Pick<TransformGestureTarget, "animations" | "localTime" | "isWithinRange"> {
	return {
		animations: element.animations,
		localTime: mediaTime({ ticks: getElementLocalTime({ timelineTime, elementStartTime: element.startTime, elementDuration: element.duration }) }),
		// As the canvas shows it: from its start up to, not at, its end (the next clip shows there).
		isWithinRange: timelineTime >= element.startTime &&
			timelineTime < element.startTime + element.duration,
	};
}

/** The same for any of its numbers: `values` is what they are at that moment. */
export function captureGestureTarget<Values extends Record<string, number>>({ element, timelineTime, values }: {
	element: VisualElement; timelineTime: number; values: Values;
}): GestureTarget<Values> {
	return { ...momentOf(element, timelineTime), values };
}

export function captureTransformGestureTarget({
	element,
	timelineTime,
}: {
	element: VisualElement;
	timelineTime: number;
}): TransformGestureTarget {
	const moment = momentOf(element, timelineTime);
	const transform = resolveTransformAtTime({
		baseTransform: buildTransformFromParams({ params: element.params }),
		animations: element.animations,
		localTime: moment.localTime,
	});
	return { ...moment, transform, values: transformValues(transform) };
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
	for (const propertyPath of Object.keys(values)) {
		const value = values[propertyPath];
		// A shared-pivot rotation can leave tiny floating-point residues on an unchanged axis.
		if (value === undefined || !Number.isFinite(value) ||
			Math.abs(value - target.values[propertyPath]) < 1e-9) continue;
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
			animations = shiftAllKeys({ animations, propertyPath, from: target.values[propertyPath], to: value });
		}
	}
	return { params, ...(animations !== target.animations && { animations }) };
}
