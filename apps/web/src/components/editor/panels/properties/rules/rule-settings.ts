// What the *Moves by itself* panel of a property reads and writes: where a rule starts, how its numbers are
// shown, and what the person should know about it.
import { MOST_DELAY } from "@/animation/follow";
import { arrivalAt, springLength, standsAlone } from "@/animation/rules";
import { bakeRule, getFollow, getRule, ruleRefusal, setRule } from "@/animation/rule-edits";
import { getChannelEntriesFromData } from "@/animation/channel-data";
import { isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import type { AnimationPath, ElementAnimations, PropertyRule, ScalarAnimationKey } from "@/animation/types";
import type { NumberParamDefinition, ParamDefinition } from "@/params";
import type { TimelineElement } from "@/timeline";
import { type AnimationPathDescriptor, resolveAnimationTarget } from "@/timeline/animation-targets";

export const RULE_KINDS = ["sway", "loop", "wiggle", "spring"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
export const isRuleKind = (kind: string | undefined): kind is RuleKind => RULE_KINDS.some((known) => known === kind);

/** The same setting of the other direction (Position X of Position Y), if the clip has it. */
export function partnerOf(element: TimelineElement, path: AnimationPath): { path: AnimationPath; target: AnimationPathDescriptor } | undefined {
	const other = path.endsWith("X") ? `${path.slice(0, -1)}Y` : path.endsWith("Y") ? `${path.slice(0, -1)}X` : undefined;
	const target = other && resolveAnimationTarget({ element, path: other });
	return target && target.param.type === "number" ? { path: other, target } : undefined;
}

/** A property of a clip; a size has both its sides, which go as one. */
export interface RuledProperty {
	element: TimelineElement;
	paths: readonly [AnimationPath, ...AnimationPath[]];
}

/** The rule of a property itself; what one that follows another clip does is that clip's. */
export const ownRule = ({ animations }: Pick<TimelineElement, "animations">, propertyPath: AnimationPath): PropertyRule | undefined => (getFollow({ animations, propertyPath }) ? undefined : getRule({ animations, propertyPath }));
export const ruleIn = ({ element, paths }: RuledProperty): PropertyRule | undefined => paths.map((path) => ownRule(element, path)).find(Boolean);

/** The other direction of a property, what it does by itself or that it follows another clip, and whether it does the same (`together`). */
export function otherDirection({ element, paths }: RuledProperty): { path: AnimationPath; target: AnimationPathDescriptor; rule: PropertyRule | undefined; follows: boolean; together: boolean } | undefined {
	if (paths.length > 1 || resolveAnimationTarget({ element, path: paths[0] })?.param.type !== "number") return undefined;
	const other = partnerOf(element, paths[0]);
	if (!other) return undefined;
	const [own, rule] = [paths[0], other.path].map((path) => ownRule(element, path));
	return { ...other, rule, follows: getFollow({ animations: element.animations, propertyPath: other.path }) !== undefined, together: own !== undefined && sameRule(own, rule) };
}

const keysOfParts = (animations: ElementAnimations | undefined, path: AnimationPath): ScalarAnimationKey[][] =>
	getChannelEntriesFromData({ data: animations?.[path] }).map(([, channel]) => (isScalarChannel(channel) ? normalizeScalarChannel({ channel }).keys : []));

/** The keyframes of a property, in order; those of a color's first part. */
export const keysOf = (animations: ElementAnimations | undefined, path: AnimationPath): ScalarAnimationKey[] => keysOfParts(animations, path)[0] ?? [];

/** Whether its movement ends somewhere else than it starts, in any part of a color. */
export const endsElsewhere = (animations: ElementAnimations | undefined, path: AnimationPath): boolean =>
	keysOfParts(animations, path).some((keys) => keys.length > 1 && keys[0].value !== keys[keys.length - 1].value);

export const isTurn = (path: string) => /rotat|angle|orbit|roll/i.test(path);
export const isPlace = (path: string) => /\.position[XYZ]$/.test(path);
/** The middle of a mask, as a share of the clip's picture. */
const isMaskPlace = (path: string) => /^masks\..+\.center[XY]$/.test(path);
export const isSize = (path: string) => path.startsWith("transform.scale") || path === "fontSize" || /^masks\..+\.(width|height|scale)$/.test(path);

/** How far a setting reaches, as it is stored: that of its slider, or the whole of it. */
function reachOf({ slider, min, max, displayMultiplier = 1 }: NumberParamDefinition): number | undefined {
	const [from, to] = [slider?.min ?? min, slider?.max ?? max];
	return to === undefined ? undefined : (to - from) / displayMultiplier;
}

/** How far a sway or a wiggle goes at first: enough to see, and little enough to keep. */
export function startAmount({ path, param, value, frameHeight }: { path: AnimationPath; param: NumberParamDefinition; value: number; frameHeight: number }): number {
	const step = param.step / (param.displayMultiplier ?? 1);
	const amount = isPlace(path) ? frameHeight * 0.02
		: isTurn(path) ? 2
		: isMaskPlace(path) ? 0.02
		: isSize(path) ? Math.abs(value) * 0.04
		: path === "opacity" ? 0.2
		: path === "volume" ? 3
		: (reachOf(param) ?? Math.abs(value)) * 0.1;
	return Math.max(step, Number((Math.round(amount / step) * step).toFixed(6)));
}

/** The same for a property of a clip, as it is now. */
export function startOf({ element, paths: [path] }: RuledProperty, frameHeight: number): number {
	const target = resolveAnimationTarget({ element, path });
	return target?.param.type === "number" ? startAmount({ path, param: target.param, value: keysOf(element.animations, path)[0]?.value ?? Number(target.getBaseValue()), frameHeight }) : 0;
}

/** The field of *How far*, in the unit the property's own field has (`shown`), with a slider up to ten times the start. */
export function amountParam({ shown, start }: { shown: NumberParamDefinition; start: number }): NumberParamDefinition {
	const { step, displayMultiplier = 1, scrubPerPixel } = shown;
	const reach = reachOf(shown);
	return {
		key: "rule.amount", labelKey: "rules.amount", type: "number", default: start, min: 0, step, displayMultiplier,
		...(scrubPerPixel !== undefined && { scrubPerPixel }),
		slider: { min: 0, max: Math.max(step, Math.min(start * 10, reach ?? Number.POSITIVE_INFINITY) * displayMultiplier), curve: "quadratic" },
	};
}

export const amountSuffix = (path: AnimationPath, suffix: string | undefined): string | undefined => suffix ?? (isPlace(path) ? "px" : isTurn(path) ? "°" : path === "volume" ? "dB" : undefined);

export const number = (key: string, labelKey: NumberParamDefinition["labelKey"], rest: Omit<NumberParamDefinition, "key" | "labelKey" | "type">): NumberParamDefinition => ({ key: `rule.${key}`, labelKey, type: "number", ...rest });
/** The fields of the other numbers; those of an agent have the same limits (agent/rules.ts). */
export const SECONDS = number("seconds", "rules.seconds", { default: 3, min: 0.1, max: 600, step: 0.1, slider: { min: 0.2, max: 12, curve: "quadratic" } });
export const PER_SECOND = number("perSecond", "rules.perSecond", { default: 2, min: 0.1, max: 30, step: 0.1, slider: { min: 0.1, max: 12, curve: "quadratic" } });
export const PAST = number("past", "rules.past", { default: 0.4, min: 0, max: 200, step: 1, displayMultiplier: 100, slider: { min: 0, max: 100 } });
export const SETTLE = number("settle", "rules.settle", { default: 0.45, min: 0.05, max: 10, step: 0.05, slider: { min: 0.1, max: 3, curve: "quadratic" } });
/** How much later than the clip it follows, in seconds; typing goes further than the slider. Of several, the first one, and each next one than the one before it. */
export const DELAY = number("delay", "follow.delay", { default: 0, min: -MOST_DELAY, max: MOST_DELAY, step: 0.05, slider: { min: -2, max: 2, detent: 0 } });
export const DELAY_FIRST: NumberParamDefinition = { ...DELAY, key: "rule.delayFirst", labelKey: "follow.delayFirst" };
export const DELAY_EACH = number("delayEach", "follow.delayEach", { default: 0.1, min: 0, max: MOST_DELAY, step: 0.05, slider: { min: 0, max: 1 } });

export const anySeed = (): number => Math.floor(Math.random() * 100_000);

/** The rule a person gets for this kind. Between a sway and a wiggle, how far it goes stays. */
export function firstRule(kind: RuleKind, { amount, elsewhere = false, before }: { amount: number; /** Its keyframes end at another value than they start. */ elsewhere?: boolean; before?: PropertyRule }): PropertyRule {
	const far = standsAlone(before) ? before.amount : amount;
	switch (kind) {
		case "sway":
			return { kind, amount: far, seconds: SECONDS.default };
		case "wiggle":
			return { kind, amount: far, perSecond: PER_SECOND.default, seed: anySeed() };
		case "spring":
			return { kind, past: PAST.default, settle: SETTLE.default };
		case "loop":
			return { kind, mode: elsewhere ? "mirror" : "repeat" };
	}
}

/** Whether two properties do the same; a wiggle of each goes its own way. */
export function sameRule(one: PropertyRule | undefined, other: PropertyRule | undefined): boolean {
	const plain = (rule: PropertyRule | undefined) => JSON.stringify({ ...rule, seed: undefined, shift: undefined });
	return one?.kind === other?.kind && plain(one) === plain(other);
}

/**
 * The animations with the rule on these properties, which go as one (both sides of a size), and on `along`,
 * which goes its own way when it wiggles. Where a cut left a movement, it goes on.
 */
export function withRule({ animations, paths, along, rule }: { animations: ElementAnimations | undefined; paths: readonly AnimationPath[]; along?: AnimationPath; rule: PropertyRule | undefined }): ElementAnimations | undefined {
	return [...paths, ...(along ? [along] : [])].reduce((next, propertyPath) => {
		const before = getRule({ animations: next, propertyPath });
		let given = rule;
		if (given?.kind === "wiggle" && propertyPath === along) given = { ...given, seed: before?.kind === "wiggle" ? before.seed : anySeed() };
		if (standsAlone(given) && standsAlone(before) && given.kind === before.kind) {
			const { shift: _, ...rest } = given;
			given = { ...rest, ...(before.shift !== undefined && { shift: before.shift }) } as PropertyRule;
		}
		return setRule({ animations: next, propertyPath, rule: given });
	}, animations);
}

/**
 * The animations with the movement a person chose, or without one. The other direction goes along when it did the
 * same. Two directions that wiggle look alive, and one alone like a fault: there it goes along too, unless it does
 * something already.
 */
export function withChosen(of: RuledProperty, rule: PropertyRule | undefined): ElementAnimations | undefined {
	const other = otherDirection(of);
	const goes = other && (other.together || (rule?.kind === "wiggle" && !other.rule && !other.follows)) && !(rule && refusalOf(of.element, other.path, rule));
	return withRule({ animations: of.element.animations, paths: of.paths, along: goes ? other.path : undefined, rule });
}

/** The animations with other settings of the property's rule, and of the other direction when it does the same. */
export function withSettings(of: RuledProperty, fields: Partial<PropertyRule>): ElementAnimations | undefined {
	const rule = ruleIn(of);
	if (!rule) return of.element.animations;
	const other = otherDirection(of);
	return withRule({ animations: of.element.animations, paths: of.paths, along: other?.together ? other.path : undefined, rule: { ...rule, ...fields } as PropertyRule });
}

/** The animations with the other direction doing the same as the property, or nothing by itself. */
export function withOther(of: RuledProperty, on: boolean): ElementAnimations | undefined {
	const { animations } = of.element;
	const [other, rule] = [otherDirection(of), ruleIn(of)];
	if (!other || !rule || other.together === on || (on && refusalOf(of.element, other.path, rule))) return animations;
	return on ? withRule({ animations, paths: [], along: other.path, rule }) : withRule({ animations, paths: [other.path], rule: undefined });
}

/** The animations with what the properties do as keyframes. */
export function asKeyframes(element: TimelineElement, paths: readonly AnimationPath[]): ElementAnimations | undefined {
	return paths.reduce((animations, propertyPath) => {
		const target = resolveAnimationTarget({ element, path: propertyPath });
		return bakeRule({ animations, propertyPath, value: target?.getBaseValue() ?? 0, limits: target?.limits, duration: element.duration });
	}, element.animations);
}

/** Why the property cannot have a rule of this kind now. */
export const refusalOf = (element: TimelineElement, path: AnimationPath, rule: PropertyRule): ReturnType<typeof ruleRefusal> =>
	ruleRefusal({ animations: element.animations, propertyPath: path, rule, value: resolveAnimationTarget({ element, path })?.getBaseValue() ?? 0 });

/** What the person should know: it waits for keyframes, or the clip is too short for it. */
export function ruleNote(rule: PropertyRule | undefined, keys: readonly ScalarAnimationKey[], duration: number): "rules.waiting" | "rules.roundTooLong" | "rules.springCut" | undefined {
	if (!rule || standsAlone(rule)) return undefined;
	if (keys.length < 2) return "rules.waiting";
	if (rule.kind === "loop") return keys[keys.length - 1].time >= duration ? "rules.roundTooLong" : undefined;
	if (rule.kind !== "spring") return undefined;
	const stop = keys.findLast((_, index) => arrivalAt(keys, index) !== 0);
	return stop && stop.time + springLength(rule) > duration ? "rules.springCut" : undefined;
}

/** Whether the property can move by itself: a number, and a color once it has a movement to repeat. */
export function canHaveRule(param: ParamDefinition, animations: ElementAnimations | undefined, path: AnimationPath): boolean {
	if (param.keyframable === false) return false;
	return param.type === "number" || (param.type === "color" && (keysOf(animations, path).length > 1 || getRule({ animations, propertyPath: path }) !== undefined));
}
