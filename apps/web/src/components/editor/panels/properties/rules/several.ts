// *Moves by itself* for several selected clips: the properties all of them have, what they do together, and the
// change each clip gets. Every function gives the updates of one edit, so a change is one Undo step.
import { getFollow } from "@/animation/rule-edits";
import type { ElementAnimations, PropertyFollow, PropertyRule } from "@/animation/types";
import { getGraphicDefinition } from "@/graphics";
import type { StaticMessageKey } from "@/i18n/translate";
import type { NumberParamDefinition, ParamDefinition } from "@/params";
import { buildDefaultParamValues, getElementParams } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { isVisible } from "../components/element-params-tab";
import { shownNumberParam } from "../components/property-param-field";
import { scaleInPercent } from "../components/scale-fields";
import { moreParams } from "../scene3d-settings";
import { partWith } from "./open-rules";
import {
	anySeed, endsElsewhere, firstRule, isRuleKind, otherDirection, refusalOf, type RuledProperty, type RuleKind, ruleIn, startOf, withChosen, withOther, withSettings,
} from "./rule-settings";

export type Clip = { trackId: string; element: TimelineElement };

/** A number setting that every one of the clips has and shows; both sides of a size are one. */
export interface SharedProperty {
	paths: RuledProperty["paths"];
	labelKey: StaticMessageKey;
	/** The setting as its own field shows it. */
	shown: NumberParamDefinition;
	suffix?: string;
}

const [SCALE_X, SCALE_Y] = ["transform.scaleX", "transform.scaleY"];
/** The one a person most often wants, when no clip moves by itself yet. */
const USUAL = "transform.positionY";

/** The settings of the clip itself with those it has `more`, and those of its shape. */
const settingsOf = (element: TimelineElement, more: readonly ParamDefinition[]): { path: string; param: ParamDefinition }[] => {
	const of = (params: readonly ParamDefinition[], prefix = "") => {
		const values = { ...buildDefaultParamValues(params), ...element.params };
		return params.filter((param) => isVisible({ param, values })).map((param) => ({ path: `${prefix}${param.key}`, param }));
	};
	return [...of([...getElementParams({ element }), ...more]), ...(element.type === "graphic" ? of(getGraphicDefinition({ definitionId: element.definitionId }).params, "params.") : [])];
};

/** The properties all these clips have, those of the place first. `partsOf`: the tabs a clip has in Properties. `in3dScene`: they stand in a 3D scene. */
export function sharedProperties(clips: readonly Clip[], partsOf: (element: TimelineElement) => Pick<ReadonlySet<string>, "has">, in3dScene = false): SharedProperty[] {
	const lists = clips.map(({ element }) => {
		const parts = partsOf(element);
		return new Map(settingsOf(element, moreParams(element, { in3dScene, isModel: parts.has("model3d") })).flatMap(({ path, param }) => {
			const part = partWith(element, path);
			return param.type === "number" && param.keyframable !== false && part && parts.has(part) ? [[path, { param, part }] as const] : [];
		}));
	});
	const [first, ...others] = lists;
	if (!first) return [];
	const shared = [...first].filter(([path, { param }]) => others.every((list) => list.get(path)?.param.labelKey === param.labelKey));
	const has = (path: string) => shared.some(([known]) => known === path);
	const asOne = has(SCALE_X) && has(SCALE_Y);
	const inOrder = [...shared.filter(([, { part }]) => part === "transform"), ...shared.filter(([, { part }]) => part !== "transform")];
	return inOrder.flatMap(([path, { param }]): SharedProperty[] => {
		if (asOne && path === SCALE_Y) return [];
		if (path === SCALE_X || path === SCALE_Y) return [{ paths: asOne ? [SCALE_X, SCALE_Y] : [path], labelKey: asOne ? "params.scale" : param.labelKey, shown: scaleInPercent(param), suffix: "%" }];
		return [{ paths: [path], labelKey: param.labelKey, shown: shownNumberParam(param), ...(param.unit === "percent" && { suffix: "%" }) }];
	});
}

export const on = ({ element }: Clip, { paths }: SharedProperty): RuledProperty => ({ element, paths });

/** A clip of these whose property follows another clip, and how. */
export interface Follower extends RuledProperty {
	trackId: string;
	follow: PropertyFollow;
}
const followersIn = (clips: readonly Clip[], { paths }: Pick<SharedProperty, "paths">): Follower[] => clips.flatMap(({ trackId, element }) => {
	const follow = paths.map((propertyPath) => getFollow({ animations: element.animations, propertyPath })).find(Boolean);
	return follow ? [{ trackId, element, paths, follow }] : [];
});

/** Those that follow, when that is what all of them do: the same of one clip, which can be one of these itself. */
export function followersOf(clips: readonly Clip[], property: Pick<SharedProperty, "paths">): Follower[] | undefined {
	const followers = followersIn(clips, property);
	if (followers.length === 0) return undefined;
	const [{ follow: { to, path } }] = followers;
	const isSame = followers.every(({ follow }) => follow.to.join() === to.join() && follow.path === path);
	return isSame && clips.every(({ element: { id } }) => to.includes(id) || followers.some(({ element }) => element.id === id)) ? followers : undefined;
}

/** The property the section opens with: one that moves by itself already, or the usual one. */
export const firstProperty = (clips: readonly Clip[], properties: readonly SharedProperty[]): SharedProperty | undefined =>
	properties.find((property) => clips.some((clip) => ruleIn(on(clip, property))) || followersIn(clips, property).length > 0) ?? properties.find(({ paths: [path] }) => path === USUAL) ?? properties[0];

export interface SeveralRules {
	/** What they all do; "mixed" when they differ. */
	kind: RuleKind | "none" | "follow" | "mixed";
	/** The rules of those that do it. */
	rules: PropertyRule[];
	/** How many do not, as they have no movement to repeat or to bounce. */
	still: number;
}

/** What the clips do with this property together. Those that cannot loop or bounce do not make it mixed. */
export function severalRules(clips: readonly Clip[], property: SharedProperty): SeveralRules {
	const own = clips.map((clip) => ({ of: on(clip, property), rule: ruleIn(on(clip, property)) }));
	const rules = own.flatMap(({ rule }) => (rule ? [rule] : []));
	const [first] = rules;
	if (followersOf(clips, property)) return { kind: "follow", rules: [], still: 0 };
	const isFollower = followersIn(clips, property).length > 0;
	if (!first) return { kind: isFollower ? "mixed" : "none", rules, still: 0 };
	const without = own.filter(({ rule }) => !rule);
	const same = !isFollower && isRuleKind(first.kind) && rules.every(({ kind }) => kind === first.kind) && without.every(({ of }) => refusalOf(of.element, of.paths[0], first));
	return same ? { kind: first.kind as RuleKind, rules, still: without.length } : { kind: "mixed", rules, still: 0 };
}

/** The value of a setting all these rules have, or the first one's and that they differ. */
export function sharedSetting<T>(rules: readonly PropertyRule[], setting: string): { value: T; differs: boolean } {
	const values = rules.map((rule) => (rule as unknown as Record<string, T>)[setting]);
	return { value: values[0], differs: new Set(values).size > 1 };
}

const updatesOf = (clips: readonly Clip[], next: (clip: Clip) => ElementAnimations | undefined): ElementUpdate[] => clips.flatMap((clip) => {
	const animations = next(clip);
	return animations === clip.element.animations ? [] : [{ trackId: clip.trackId, elementId: clip.element.id, patch: { animations } }];
});

/** Whether no clip can take it: a loop and a spring need a movement. */
export const nobodyCan = (clips: readonly Clip[], { paths: [path] }: SharedProperty, kind: RuleKind): boolean => clips.every(({ element }) => refusalOf(element, path, firstRule(kind, { amount: 0 })));

/**
 * The movement chosen for all. A clip that has this one already keeps its own, and the others get the same; with
 * none yet, each starts from its own value. A clip that cannot have it stays as it is and is counted (`leftOut`).
 */
export function chosenForAll(clips: readonly Clip[], property: SharedProperty, kind: RuleKind | "none", frameHeight: number): { updates: ElementUpdate[]; leftOut: number } {
	const [path] = property.paths;
	if (kind === "none") return { updates: updatesOf(clips, (clip) => (ruleIn(on(clip, property)) ? withChosen(on(clip, property), undefined) : clip.element.animations)), leftOut: 0 };
	const takers = clips.filter(({ element }) => !refusalOf(element, path, firstRule(kind, { amount: 0 })));
	const known = takers.map((clip) => ruleIn(on(clip, property))).find((rule) => rule?.kind === kind);
	const elsewhere = takers.some(({ element }) => endsElsewhere(element.animations, path));
	const ruleFor = (clip: Clip, before: PropertyRule | undefined): PropertyRule => {
		if (known) return copyOf(known);
		return firstRule(kind, { amount: startOf(on(clip, property), frameHeight), elsewhere, before });
	};
	return {
		updates: updatesOf(takers, (clip) => {
			const before = ruleIn(on(clip, property));
			return before?.kind === kind ? clip.element.animations : withChosen(on(clip, property), ruleFor(clip, before));
		}),
		leftOut: clips.length - takers.length,
	};
}

/** The same movement for another clip, from its own beginning; a wiggle goes its own way. */
function copyOf(rule: PropertyRule): PropertyRule {
	const { shift: _, ...copy } = { shift: undefined, ...rule };
	return (copy.kind === "wiggle" ? { ...copy, seed: anySeed() } : copy) as PropertyRule;
}

/** A setting of the movement, for every clip that has one. */
export const settingForAll = (clips: readonly Clip[], property: SharedProperty, fields: Partial<PropertyRule>): ElementUpdate[] => updatesOf(clips, (clip) => withSettings(on(clip, property), fields));

/** Another wiggle for each, all different. */
export const anotherForAll = (clips: readonly Clip[], property: SharedProperty): ElementUpdate[] => updatesOf(clips, (clip) => withSettings(on(clip, property), { seed: anySeed() }));

/** The other direction, where at least one clip can have it do the same: its name, and whether all do. */
export function otherOfAll(clips: readonly Clip[], property: SharedProperty): { labelKey: StaticMessageKey; together: boolean } | undefined {
	const own = clips.flatMap((clip) => {
		const [other, rule] = [otherDirection(on(clip, property)), ruleIn(on(clip, property))];
		return other && rule && (other.together || !refusalOf(clip.element, other.path, rule)) ? [other] : [];
	});
	return own[0] && { labelKey: own[0].target.param.labelKey, together: own.every(({ together }) => together) };
}

export const otherForAll = (clips: readonly Clip[], property: SharedProperty, isOn: boolean): ElementUpdate[] => updatesOf(clips, (clip) => withOther(on(clip, property), isOn));
