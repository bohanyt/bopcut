import type { MediaTime } from "@/wasm";
import type { ParamValue } from "@/params";

export const ANIMATION_PROPERTY_PATHS = [
	"transform.positionX",
	"transform.positionY",
	"transform.scaleX",
	"transform.scaleY",
	"transform.rotate",
	// In a 3D scene (space3d/place.ts).
	"transform.positionZ",
	"transform.rotateX",
	"transform.rotateY",
	"opacity",
	"volume",
	"color",
	"background.color",
	"background.paddingX",
	"background.paddingY",
	"background.offsetX",
	"background.offsetY",
	"background.cornerRadius",
	"background.borderWidth",
	"shake.intensity",
	"typewriter",
] as const;

export type AnimationPropertyPath = (typeof ANIMATION_PROPERTY_PATHS)[number];
export type GraphicParamPath = `params.${string}`;
export type EffectParamPath = `effects.${string}.params.${string}`;
export type MaskParamPath = `masks.${string}.params.${string}`;
export type AnimationPath = string;

export const ANIMATION_PROPERTY_GROUPS = {
	"transform.scale": ["transform.scaleX", "transform.scaleY"],
} as const satisfies Record<string, ReadonlyArray<AnimationPropertyPath>>;

export type AnimationPropertyGroup = keyof typeof ANIMATION_PROPERTY_GROUPS;

export type DiscreteValue = boolean | string;

export interface NumericSpec {
	min?: number;
	max?: number;
	step?: number;
}
export type AnimationColorPropertyPath = Extract<
	AnimationPropertyPath,
	"color" | "background.color"
>;
export type AnimationNumericPropertyPath = Exclude<
	AnimationPropertyPath,
	AnimationColorPropertyPath
>;

export type ContinuousKeyframeInterpolation = "linear" | "hold" | "bezier";
export type DiscreteKeyframeInterpolation = "hold";
export type AnimationInterpolation =
	| ContinuousKeyframeInterpolation
	| DiscreteKeyframeInterpolation;

export type ScalarSegmentType = "step" | "linear" | "bezier";
export type TangentMode = "auto" | "aligned" | "broken" | "flat";
export type ChannelExtrapolationMode = "hold" | "linear";

export interface CurveHandle {
	dt: MediaTime;
	dv: number;
}

interface BaseAnimationKeyframe<TValue extends ParamValue> {
	id: string;
	time: MediaTime; // relative to element start time
	value: TValue;
}

export interface ScalarAnimationKey extends BaseAnimationKeyframe<number> {
	leftHandle?: CurveHandle;
	rightHandle?: CurveHandle;
	segmentToNext: ScalarSegmentType;
	tangentMode: TangentMode;
}

export type DiscreteAnimationKey = BaseAnimationKeyframe<DiscreteValue>;

export type Keyframe<TValue extends ParamValue = ParamValue> =
	TValue extends number
		? ScalarAnimationKey
		: TValue extends DiscreteValue
			? DiscreteAnimationKey
			: never;

/** The keys play again and again after the last one: from the first (`repeat`), or back and forth (`mirror`). */
export interface LoopRule {
	kind: "loop";
	mode: "repeat" | "mirror";
}

/** A smooth, random movement on top of the value; the same seed always moves the same way. */
export interface WiggleRule {
	kind: "wiggle";
	/** How far from the value, in the property's own unit. */
	amount: number;
	/** New random points per second. */
	perSecond: number;
	seed: number;
	/** Ticks of the movement before the clip's start: a split or a trim cut them off. */
	shift?: number;
}

/** An even swing around the value, like a pendulum: the clip starts at the value, and the number grows first. */
export interface SwayRule {
	kind: "sway";
	/** How far to each side of the value, in the property's own unit. */
	amount: number;
	/** Seconds of one round, there and back. */
	seconds: number;
	/** As a wiggle's. */
	shift?: number;
}

/** Where a change of the keys stops, the value goes past its target and swings until it rests. */
export interface SpringRule {
	kind: "spring";
	/** How far past the target, as a share of the change (0.4 = 40%). */
	past: number;
	/** Seconds until it rests. */
	settle: number;
}

/** What a property does by itself, with or on top of its keys (animation/rules.ts). */
export type PropertyRule = LoopRule | WiggleRule | SwayRule | SpringRule;

/**
 * The property goes as one of another clip does (timeline/property-follow.ts): the keys and the rule of its channel
 * are that one's, its value times `amount` with `offset` added, and are worked out again whenever either clip changes.
 */
export interface PropertyFollow {
	/** The clip followed, by id; its pieces once it was split. */
	to: string[];
	/** The property it follows there. */
	path: AnimationPath;
	amount: number;
	offset: number;
	/** Seconds later than there; below 0 earlier. */
	delay: number;
}

export interface ScalarChannel {
	keys: ScalarAnimationKey[];
	rule?: PropertyRule;
	/** What it follows: its keys and its rule are then not its own. */
	follow?: PropertyFollow;
	extrapolation?: {
		before: ChannelExtrapolationMode;
		after: ChannelExtrapolationMode;
	};
}

export interface DiscreteChannel {
	keys: DiscreteAnimationKey[];
}

export type Channel<TValue extends ParamValue = ParamValue> =
	TValue extends number
		? ScalarChannel
		: TValue extends DiscreteValue
			? DiscreteChannel
			: never;

export type ScalarAnimationChannel = Channel<number>;
export type DiscreteAnimationChannel = Channel<DiscreteValue>;
export type AnimationChannel = Channel;

export type CompositeChannelData = Record<string, AnimationChannel | undefined>;
export type ChannelData = AnimationChannel | CompositeChannelData;

export interface ElementAnimations {
	[propertyPath: AnimationPath]: ChannelData | undefined;
}

export type NormalizedCubicBezier = [number, number, number, number];

export interface ScalarGraphChannelTarget {
	propertyPath: AnimationPath;
	componentKey: string;
}

export interface ScalarGraphChannel extends ScalarGraphChannelTarget {
	channel: ScalarAnimationChannel;
}

export interface ScalarGraphKeyframeRef extends ScalarGraphChannelTarget {
	keyframeId: string;
}

export interface ScalarGraphKeyframeContext extends ScalarGraphChannel {
	keyframe: ScalarAnimationKey;
	keyframeIndex: number;
	previousKey: ScalarAnimationKey | null;
	nextKey: ScalarAnimationKey | null;
}

export interface ScalarCurveKeyframePatch {
	leftHandle?: CurveHandle | null;
	rightHandle?: CurveHandle | null;
	segmentToNext?: ScalarSegmentType;
	tangentMode?: TangentMode;
}

export interface ElementKeyframe {
	propertyPath: AnimationPath;
	id: string;
	time: MediaTime;
	value: ParamValue;
	interpolation: AnimationInterpolation;
}

export interface SelectedKeyframeRef {
	trackId: string;
	elementId: string;
	propertyPath: AnimationPath;
	keyframeId: string;
}
