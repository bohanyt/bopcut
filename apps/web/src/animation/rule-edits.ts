// Giving a property a rule, taking it off, and turning it into keyframes.
import type { AnimationPath, ElementAnimations, PropertyFollow, PropertyRule, ScalarAnimationChannel } from "@/animation/types";
import type { MediaTime } from "@/wasm";
import { parseColorToLinearRgba, type ParamValue } from "@/params";
import { generateUUID } from "@/utils/id";
import { getChannelEntriesFromData } from "./channel-data";
import { channelActs, isScalarChannel, normalizeScalarChannel } from "./interpolation";
import { setBindingComponentChannel } from "./keyframes";
import { limitsOf, type ValueLimits } from "./limits";
import { jumpsBack, ruleAsKeys } from "./rule-keys";
import { loopedTime, standsAlone } from "./rules";

type Of = { animations: ElementAnimations | undefined; propertyPath: AnimationPath };

const scalarChannels = ({ animations, propertyPath }: Of): [string, ScalarAnimationChannel][] =>
	getChannelEntriesFromData({ data: animations?.[propertyPath] }).flatMap(([key, channel]): [string, ScalarAnimationChannel][] => (isScalarChannel(channel) ? [[key, channel]] : []));

/** The rule of a property; a color has one for all its channels. */
export const getRule = (of: Of): PropertyRule | undefined => scalarChannels(of)[0]?.[1].rule;

/** What a property follows; nothing for one with a movement of its own. */
export const getFollow = (of: Of): PropertyFollow | undefined => scalarChannels(of)[0]?.[1].follow;

/** Whether the property changes over time: it has keyframes, or a rule moves it without them. */
export const isPathAnimated = ({ animations, propertyPath }: Of): boolean => getChannelEntriesFromData({ data: animations?.[propertyPath] }).some(([, channel]) => channelActs(channel));

/** Why the property cannot have this rule; undefined when it can. */
export type RuleRefusal = "color" | "choice" | "keys";

/** A loop or a spring needs two keyframes; a color can only loop. `value`: what the property holds. */
export function ruleRefusal({ animations, propertyPath, rule, value }: Of & { rule: PropertyRule; value: ParamValue }): RuleRefusal | undefined {
	const isColor = typeof value === "string" && parseColorToLinearRgba({ color: value }) !== null;
	if (typeof value !== "number" && !isColor) return "choice";
	if (isColor && rule.kind !== "loop") return "color";
	return standsAlone(rule) || (scalarChannels({ animations, propertyPath })[0]?.[1].keys.length ?? 0) > 1 ? undefined : "keys";
}

/**
 * The animations with this rule on the property, or with its rule taken off (`undefined`). The keyframes stay; those
 * of a property that followed another are its own from then on.
 */
export function setRule({ animations, propertyPath, rule }: Of & { rule: PropertyRule | undefined }): ElementAnimations | undefined {
	const channels = scalarChannels({ animations, propertyPath });
	if (channels.length === 0) {
		return rule && standsAlone(rule) && !animations?.[propertyPath] ? setBindingComponentChannel({ animations, propertyPath, componentKey: "value", channel: { keys: [], rule } }) : animations;
	}
	return channels.reduce<ElementAnimations | undefined>((next, [componentKey, { rule: _, follow: __, ...channel }]) => setBindingComponentChannel({
		animations: next, propertyPath, componentKey, channel: { ...channel, ...(rule && { rule }) },
	}), animations);
}

/**
 * The animations with the property's rule as keyframes that play the same, from the clip's start to its end
 * (`duration`, ticks); one that follows another keeps its movement and follows no more. `value`: the property's own
 * value, and `limits` how far it goes.
 */
export function bakeRule({ animations, propertyPath, value, limits = limitsOf(propertyPath), duration, idPrefix }: Of & { value: ParamValue; limits?: ValueLimits; duration: number; idPrefix?: string }): ElementAnimations | undefined {
	const channels = scalarChannels({ animations, propertyPath });
	if (!channels[0]?.[1].rule && !channels[0]?.[1].follow) return animations;
	const ids: string[] = [];
	const idOf = (index: number) => (ids[index] ??= idPrefix ? `${idPrefix}:${propertyPath}:${index}` : generateUUID());
	const jumps = channels.some(([, channel]) => jumpsBack(normalizeScalarChannel({ channel })));
	return channels.reduce<ElementAnimations | undefined>((next, [componentKey, channel]) => setBindingComponentChannel({
		animations: next, propertyPath, componentKey, channel: ruleAsKeys({ channel, value: typeof value === "number" ? value : 0, limits, duration, jumps, idOf }),
	}), animations);
}

/** The same for every rule of these properties (all of them without `paths`). `valueOf`: a property's own value. */
export function bakeRules({ animations, paths = Object.keys(animations ?? {}), valueOf, duration }: {
	animations: ElementAnimations | undefined; paths?: readonly AnimationPath[]; valueOf: (path: AnimationPath) => ParamValue; duration: number;
}): ElementAnimations | undefined {
	return paths.reduce((next, propertyPath) => bakeRule({ animations: next, propertyPath, value: valueOf(propertyPath), duration }), animations);
}

// --- editing a property that has a rule ---

const resting = new WeakMap<ElementAnimations, ElementAnimations>();

/**
 * What the person set: the values without what a rule adds, so that a field or a drag changes
 * those and not the value of one moment. A loop stays, as it shows the keys themselves.
 */
export function atRest(animations: ElementAnimations | undefined): ElementAnimations | undefined {
	if (!animations) return animations;
	let rest = resting.get(animations);
	if (!rest) {
		rest = Object.keys(animations).reduce((next, propertyPath) => {
			const rule = getRule({ animations, propertyPath });
			if (!rule || rule.kind === "loop") return next;
			const [[, { rule: _, ...still }]] = scalarChannels({ animations, propertyPath });
			return still.follow ? { ...next, [propertyPath]: still } : (setRule({ animations: next, propertyPath, rule: undefined }) ?? {});
		}, animations);
		resting.set(animations, rest);
	}
	return rest;
}

/** The moment of the keyframes that a clip shows at `time` of it: in a later round of a loop, that of its first. */
export function keyTime({ animations, propertyPath, time }: Of & { time: MediaTime }): MediaTime {
	const channel = scalarChannels({ animations, propertyPath })[0]?.[1];
	if (channel?.rule?.kind !== "loop") return time;
	return loopedTime({ keys: normalizeScalarChannel({ channel }).keys, time, mirror: channel.rule.mode === "mirror" }) as MediaTime;
}
