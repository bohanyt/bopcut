import { atRest, getElementLocalTime, getKeyframeAtTime, getRule, hasKeyframesForPath, keyTime, upsertPathKeyframe } from "@/animation";
import { parseGraphicParamPath } from "@/animation/graphic-param-channel";
import { mapKeyValues } from "@/animation/map-key-values";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { ElementAnimations } from "@/animation/types";
import { type Attachment, carried, carriedBack, elementsById, type Follow, followOf, ownPoseAt } from "@/attach/follow";
import { alongPaths, grownAt, grownBy, growthTimes, SIZE_PATHS, TURN_PATH, ungrown } from "@/attach/point-growth";
import { movedAlong } from "@/attach/point-path";
import { type Pose, POSE_KEYS, POSE_PATHS, transformOf } from "@/attach/pose";
import { NUMBER_CHANNEL_LAYOUT, type ParamValues } from "@/params";
import type { Transform } from "@/rendering";
import type { CompoundElement, SceneTracks, TimelineElement, VisualElement } from "@/timeline";
import { isVisualElement } from "@/timeline/element-utils";
import { mediaTime, type MediaTime } from "@/wasm";

/** A clip with a place, a size and a turn on the canvas. */
export type PlacedElement = VisualElement | CompoundElement;
export const isPlacedElement = (element: TimelineElement): element is PlacedElement => isVisualElement(element) || element.type === "compound";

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
	animations: PlacedElement["animations"];
	localTime: MediaTime;
	isWithinRange: boolean;
	/** For a clip attached to another: `values` say where it is shown, these how its own numbers make that. */
	attached?: { own: Pose; there: Pose; follow: Follow; time: number; space: boolean };
	/** For a clip that follows a point in a video: its place moves as a whole, away from or to the point. */
	onPoint?: Attachment & Required<Pick<Attachment, "offset">>;
}
/** The scene a dragged clip is in, for one attached to another clip of it. `space`: a 3D scene. */
type Around = { tracks?: SceneTracks; space?: boolean };
export interface TransformGestureTarget extends GestureTarget<TransformValues> {
	transform: Transform;
}

/** The pose a drag starts from: as set, without what a wiggle or a spring adds at this moment. */
const setPoseAt = ({ params, animations }: PlacedElement, localTime: MediaTime) => ownPoseAt({ params, animations: atRest(animations) }, localTime);

/** The moment a drag of this clip changes, and whether the clip shows then. */
function momentOf(element: PlacedElement, timelineTime: number, { tracks, space = false }: Around): Pick<TransformGestureTarget, "animations" | "localTime" | "isWithinRange" | "attached" | "onPoint"> {
	const localTime = mediaTime({ ticks: getElementLocalTime({ timelineTime, elementStartTime: element.startTime, elementDuration: element.duration }) });
	const follow = tracks && followOf(element, () => elementsById(tracks));
	const own = setPoseAt(element, localTime);
	const time = element.startTime + localTime;
	const { offset, ...link } = element.attachedTo ?? {};
	return {
		animations: element.animations,
		localTime,
		...(follow && { attached: { own, there: carried(own, follow, time, space), follow, time, space } }),
		...(offset && { onPoint: { ...(link as Attachment), offset } }),
		// As the canvas shows it: from its start up to, not at, its end (the next clip shows there).
		isWithinRange: timelineTime >= element.startTime &&
			timelineTime < element.startTime + element.duration,
	};
}

/** The same for any of its numbers: `values` is what they are at that moment. */
export function captureGestureTarget<Values extends Record<string, number>>({ element, timelineTime, values, ...around }: Around & {
	element: PlacedElement; timelineTime: number; values: Values;
}): GestureTarget<Values> {
	return { ...momentOf(element, timelineTime, around), values };
}

export function captureTransformGestureTarget({
	element,
	timelineTime,
	...around
}: Around & {
	element: PlacedElement;
	timelineTime: number;
}): TransformGestureTarget {
	const moment = momentOf(element, timelineTime, around);
	const transform = transformOf(moment.attached?.there ?? setPoseAt(element, moment.localTime));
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
 * about a shared point moves the position keys by the clip's own move; they are not turned with it. Without
 * keys only how far a size wiggles or sways changes, which grows with the size.
 */
export function shiftAllKeys({ animations, propertyPath, from, to }: {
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
		value: from,
	});
}

const PLACE_AXES = { "transform.positionX": "x", "transform.positionY": "y" } as const;
const axisOf = (propertyPath: string) => PLACE_AXES[propertyPath as keyof typeof PLACE_AXES] as "x" | "y" | undefined;

/**
 * Whether a drag at this moment moves a whole movement: the way (and the size and turn) of a point that is followed, or
 * one that repeats, and not one moment of its round, except on one of its keyframes.
 */
function movesWhole({ animations, localTime, onPoint }: Pick<GestureTarget<Record<string, number>>, "animations" | "localTime" | "onPoint">, propertyPath: string): boolean {
	if (onPoint && (axisOf(propertyPath) || alongPaths(onPoint).includes(propertyPath))) return true;
	return getRule({ animations, propertyPath })?.kind === "loop" && !getKeyframeAtTime({ animations, propertyPath, time: keyTime({ animations, propertyPath, time: localTime }) });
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
	const onPoint = target.onPoint && { ...target.onPoint, offset: { ...target.onPoint.offset } };
	const grows = onPoint && alongPaths(onPoint).length > 0;
	const by = { x: 0, y: 0 };
	const { from, to } = target.attached ? ownNumbers(target, values) : { from: target.values as Record<string, number>, to: values as Record<string, number | undefined> };
	for (const propertyPath of Object.keys(to)) {
		const value = to[propertyPath];
		// A shared-pivot rotation can leave tiny floating-point residues on an unchanged axis.
		if (value === undefined || !Number.isFinite(value) ||
			Math.abs(value - from[propertyPath]) < (target.attached ? 1e-7 : 1e-9)) continue;
		const axis = axisOf(propertyPath);
		if (onPoint && axis) {
			by[axis] = value - from[propertyPath];
			// Its way goes by as much as the thing has grown and turned: both axes at once, below.
			if (grows) continue;
			onPoint.offset[axis] += by[axis];
		}
		if (!hasKeyframesForPath({ animations, propertyPath })) {
			// The keyframes of a graphic's own setting have a path of their own.
			params[parseGraphicParamPath({ propertyPath })?.paramKey ?? propertyPath] = value;
			if (SCALE_PATHS.includes(propertyPath)) animations = shiftAllKeys({ animations, propertyPath, from: from[propertyPath], to: value });
		} else if (target.isWithinRange && !movesWhole(target, propertyPath)) {
			animations = upsertPathKeyframe({
				animations,
				propertyPath,
				time: keyTime({ animations, propertyPath, time: target.localTime }),
				value,
				channelLayout: NUMBER_CHANNEL_LAYOUT,
				coerceValue: ({ value }) => value,
			});
		} else {
			// A plain value would never show (the keys draw it), and a key at the playhead would not either, or would bend every round.
			animations = shiftAllKeys({ animations, propertyPath, from: from[propertyPath], to: value });
			if (onPoint?.size !== undefined && propertyPath === SIZE_PATHS[0] && from[propertyPath]) onPoint.size *= value / from[propertyPath];
			if (onPoint?.turn !== undefined && propertyPath === TURN_PATH) onPoint.turn += value - from[propertyPath];
		}
	}
	if (onPoint && grows && (by.x || by.y)) {
		const further = ungrown(by, grownAt(target.onPoint!, target.animations, target.localTime));
		onPoint.offset = { x: onPoint.offset.x + further.x, y: onPoint.offset.y + further.y };
		animations = movedAlong(animations, (time) => grownBy(further, grownAt(target.onPoint!, target.animations, time)), growthTimes(target.onPoint!, target.animations));
	}
	const moved = onPoint && (by.x || by.y || onPoint.size !== target.onPoint!.size || onPoint.turn !== target.onPoint!.turn);
	return { params, ...(animations !== target.animations && { animations }), ...(moved && { attachedTo: onPoint }) };
}

/** From a clip's place to the middle of its box, as its size and turn leave it. */
export function middleAt(middle: { x: number; y: number }, { scaleX, scaleY, rotate }: Pick<Transform, "scaleX" | "scaleY" | "rotate">): { x: number; y: number } {
	const radians = (rotate * Math.PI) / 180;
	const [x, y] = [middle.x * scaleX, middle.y * scaleY];
	return { x: x * Math.cos(radians) - y * Math.sin(radians), y: x * Math.sin(radians) + y * Math.cos(radians) };
}

/** The place that leaves the middle of a clip's box where it is when its size or turn changes; nothing for one whose place is its middle. */
export function placeAround(middle: { x: number; y: number } | undefined, from: Transform, change: Partial<Pick<Transform, "scaleX" | "scaleY" | "rotate">>): Partial<TransformValues> {
	if (!middle) return {};
	const [before, after] = [middleAt(middle, from), middleAt(middle, { ...from, ...change })];
	return { "transform.positionX": from.position.x + before.x - after.x, "transform.positionY": from.position.y + before.y - after.y };
}
