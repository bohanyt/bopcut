// What the *Follow* part of *Moves by itself* reads and writes: which clips and properties can be followed, how the
// numbers of it are shown, and the clip after each choice (pure).
import { isPathAnimated } from "@/animation";
import { buildEffectParamPath, parseEffectParamPath } from "@/animation/effect-param-channel";
import { buildMaskParamPath, parseMaskParamPath } from "@/animation/mask-param-channel";
import { getFollow, getRule } from "@/animation/rule-edits";
import type { AnimationPath, PropertyFollow } from "@/animation/types";
import { elementsById } from "@/attach/follow";
import { clipLabel, pieceAt } from "@/attach/targets";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import type { StaticMessageKey } from "@/i18n/translate";
import { getMaskDefinition, registerDefaultMasks } from "@/masks";
import { maskNumber } from "@/masks/modes";
import type { NumberParamDefinition } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { chainBetween, followFrom, propertyValueAt, withFollow, withoutFollow } from "@/timeline/property-follow";
import { isTransitionPart } from "@/timeline/transition-link";
import { TICKS_PER_SECOND } from "@/wasm";
import { shownNumberParam } from "../components/property-param-field";
import { amountSuffix, isPlace, isSize, isTurn, keysOf, number, partnerOf, type RuledProperty, startOf } from "./rule-settings";
import { sharedProperties, type SharedProperty } from "./several";

const [SCALE_X, SCALE_Y] = ["transform.scaleX", "transform.scaleY"];

/** What a property follows, where it follows something; both sides of a size follow the same clip. */
export const followIn = ({ element: { animations }, paths }: RuledProperty): PropertyFollow | undefined => paths.map((propertyPath) => getFollow({ animations, propertyPath })).find(Boolean);

/** What a clip is that it does not say itself: a 3D model, and one that stands in a 3D scene. */
export interface Standing {
	isModel: boolean;
	in3dScene: boolean;
}
type StandingOf = (element: TimelineElement) => Standing;

/** A number of a clip that another one can follow. */
export interface Followable extends SharedProperty {
	/** What the setting is of, where its own name does not say: an effect, a mask's shape (and which one). */
	ofKey?: StaticMessageKey;
	ofNumber?: number;
}

export const followableKey = ({ paths }: Pick<Followable, "paths">): string => paths.join(" ");

/** Its name: "Opacity", or with what it is of, "Blur · Intensity". */
export const followableName = ({ labelKey, ofKey, ofNumber }: Followable, t: (key: StaticMessageKey) => string): string =>
	(ofKey ? `${t(ofKey)}${ofNumber ? ` ${ofNumber}` : ""} · ${t(labelKey)}` : t(labelKey));

/** What a size does on each side: its value, keyframes and what moves it. */
const sideOf = ({ params, animations }: TimelineElement, propertyPath: AnimationPath): string =>
	JSON.stringify([params[propertyPath] ?? 1, keysOf(animations, propertyPath).map(({ time, value }) => [time, value]), getRule({ animations, propertyPath })]);

/**
 * The numbers of `element` that `of` can follow, those that move first. A size is one while both its sides do the
 * same, and for another size; else each side is there too.
 */
export function followables(element: TimelineElement, of: RuledProperty, { isModel, in3dScene }: Standing): Followable[] {
	registerDefaultEffects();
	registerDefaultMasks();
	const own = sharedProperties([{ trackId: "", element }], () => ({ has: (part) => part !== "model3d" || isModel }), in3dScene).flatMap((property): Followable[] => {
		if (property.paths.length === 1 || sideOf(element, SCALE_X) === sideOf(element, SCALE_Y)) return [property];
		const sides = ([[SCALE_X, "params.scaleX"], [SCALE_Y, "params.scaleY"]] as const).map(([path, labelKey]): Followable => ({ ...property, paths: [path], labelKey }));
		return of.paths.length > 1 ? [property, ...sides] : sides;
	});
	const others = (path: AnimationPath, param: NumberParamDefinition, rest: Pick<Followable, "ofKey" | "ofNumber">): Followable =>
		({ paths: [path], labelKey: param.labelKey, shown: shownNumberParam(param), ...(param.unit === "percent" && { suffix: "%" }), ...rest });
	const effects = ("effects" in element ? element.effects ?? [] : []).flatMap((effect): Followable[] => {
		if (!effectsRegistry.has(effect.type)) return [];
		const { params, nameKey } = effectsRegistry.get(effect.type);
		return params.flatMap((param) => (param.type === "number" && param.keyframable !== false ? [others(buildEffectParamPath({ effectId: effect.id, paramKey: param.key }), param, { ofKey: nameKey })] : []));
	});
	const masks = "masks" in element ? element.masks ?? [] : [];
	const ofMasks = masks.flatMap((mask) => {
		const { params, nameKey } = getMaskDefinition(mask.type);
		return params.flatMap((param) => {
			const path = buildMaskParamPath({ maskId: mask.id, paramKey: param.key });
			return param.type === "number" && propertyValueAt(element, path, 0) !== undefined ? [others(path, param, { ofKey: nameKey, ofNumber: maskNumber(masks, mask) })] : [];
		});
	});
	const all = [...own, ...effects, ...ofMasks];
	const moves = ({ paths }: Followable) => paths.some((propertyPath) => isPathAnimated({ animations: element.animations, propertyPath }));
	return [...all.filter(moves), ...all.filter((property) => !moves(property))];
}

/** Which setting a path is, whatever clip has it: that of an effect or a mask by the kind of it, not by its id. */
function settingOf(element: TimelineElement, propertyPath: AnimationPath): string {
	const effect = parseEffectParamPath({ propertyPath });
	if (effect) return `${"effects" in element ? element.effects?.find(({ id }) => id === effect.effectId)?.type : ""} effect ${effect.paramKey}`;
	const mask = parseMaskParamPath({ propertyPath });
	return mask ? `mask ${mask.paramKey}` : propertyPath;
}
const isSame = (one: TimelineElement, path: AnimationPath, other: TimelineElement, otherPath: AnimationPath) => settingOf(one, path) === settingOf(other, otherPath);

/** The one it follows at first: the same setting, or the first that moves where the clip does not have it. */
export const usualOf = (list: readonly Followable[], element: TimelineElement, of: RuledProperty): Followable | undefined =>
	list.find(({ paths }) => paths.length === of.paths.length && isSame(element, paths[0], of.element, of.paths[0]))
		?? list.find(({ paths }) => paths.some((path) => isSame(element, path, of.element, of.paths[0]))) ?? list[0];

/** The property there for each of the property's own paths: a side of a size takes the same side. */
const pathFor = ({ paths }: Pick<Followable, "paths">, own: AnimationPath, index: number): AnimationPath => paths.find((path) => path === own) ?? paths[index] ?? paths[0];

/** What of the property would follow what there: each of its paths, and the other direction when it goes along. */
function pairsOf(tracks: SceneTracks, of: RuledProperty, followed: TimelineElement, property: Followable): [own: AnimationPath, there: AnimationPath][] {
	const other = otherFollower({ tracks, of });
	const along = other?.together ? [[other.path, partnerOf(followed, property.paths[0])?.path ?? property.paths[0]] as [AnimationPath, AnimationPath]] : [];
	return [...of.paths.map((own, index): [AnimationPath, AnimationPath] => [own, pathFor(property, own, index)]), ...along];
}

/** Whether following it would make a circle, also by way of the other direction or side. */
export function wouldCircle(tracks: SceneTracks, of: RuledProperty, followed: TimelineElement, property: Followable): boolean {
	const pairs = pairsOf(tracks, of, followed, property);
	const reaches = (there: AnimationPath, own: AnimationPath) => chainBetween({ tracks, from: { id: followed.id, path: there }, to: { id: of.element.id, path: own } }) !== undefined;
	return pairs.some(([own, there]) => reaches(there, own)) || (pairs.length === 2 && reaches(pairs[0][1], pairs[1][0]) && reaches(pairs[1][1], pairs[0][0]));
}

/** The clips there are to follow at a moment of the timeline, from the top track down, then the sounds. Of several that follow one, it can be one of them. */
export function clipsToFollow({ tracks, all, time, standing }: { tracks: SceneTracks; all: readonly RuledProperty[]; time: number; standing: StandingOf }): TimelineElement[] {
	return [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) => ("hidden" in track && track.hidden ? [] : (track.elements as TimelineElement[]).filter((element) => {
		const [of, ...others] = all.filter((each) => each.element.id !== element.id);
		if (!of || ("hidden" in element && element.hidden) || isTransitionPart(element) || time < element.startTime || time >= element.startTime + element.duration) return false;
		const property = usualOf(followables(element, of, standing(element)), element, of);
		return property && ![of, ...others].some((each) => wouldCircle(tracks, each, element, property));
	})));
}

/** The clip that is followed, as it is called, with the property there and the ones to choose from; of one that was split, the piece at `time`. */
export function followedBy({ tracks, of, time, standing }: { tracks: SceneTracks; of: RuledProperty; time: number; standing: StandingOf }) {
	const follow = followIn(of);
	const element = follow && pieceAt(follow.to, tracks, time);
	if (!element) return undefined;
	const all = followables(element, of, standing(element));
	const property = all.find(({ paths }) => paths.length === of.paths.length && paths[0] === follow.path) ?? all.find(({ paths }) => paths.includes(follow.path));
	const list = all.filter((each) => each === property || !wouldCircle(tracks, of, element, each));
	return { follow, element, name: clipLabel(element), list, property, same: isSame(element, follow.path, of.element, of.paths[0]) };
}
export type FollowedClip = NonNullable<ReturnType<typeof followedBy>>;

// --- the numbers of it ---

/** How much, of the same setting: in percent. */
const SHARE = number("share", "follow.amount", { default: 1, min: -1000, max: 1000, step: 1, displayMultiplier: 100, slider: { min: -200, max: 200, detent: 100 } });

type Shown = { shown: NumberParamDefinition; suffix?: string };
const times = ({ shown: { displayMultiplier = 1 } }: Shown) => displayMultiplier;

/** How much of one of its units here for one unit there, for another setting than its own: what is stored as 1. */
const perUnit = (own: Shown, there: Shown) => times(own) / times(there);
/** The nearest of 1, 2 and 5 (or 0.1, 20 and so on), so a person reads "0.1" and not "0.0926". */
function roughly(value: number): number {
	const size = 10 ** Math.floor(Math.log10(value));
	const digit = [1, 2, 5, 10].reduce((best, next) => (Math.abs(next - value / size) < Math.abs(best - value / size) ? next : best));
	return Number((digit * size).toPrecision(1));
}

/** As much as it moves at first with another setting: what is a little there is a little here. */
export function firstAmount({ of, own, followed, property, frameHeight }: { of: RuledProperty; own: Shown; followed: TimelineElement; property: Followable; frameHeight: number }): number {
	if (isSame(followed, property.paths[0], of.element, of.paths[0])) return 1;
	const [here, there] = [startOf(of, frameHeight), startOf({ element: followed, paths: property.paths }, frameHeight)];
	const unit = perUnit(own, property);
	return there > 0 && here > 0 ? roughly((here / there) * unit) / unit : 1;
}

/** The field of *How much*, and for another setting what its number says: "1 px there = 0.1° here". */
export function amountField({ followed: { follow, element, property, same }, of, own }: { followed: FollowedClip; of: RuledProperty; own: Shown }): { param: NumberParamDefinition; suffix?: string; says?: { there: string; here: string } } {
	const digits = (value: number, unit: string | undefined) => `${Number(value.toFixed(2))}${unit ? (/^[%°]$/.test(unit) ? unit : ` ${unit}`) : ""}`;
	if (same || !property) return { param: SHARE, suffix: "%" };
	const [here, there] = [amountSuffix(of.paths[0], own.suffix), amountSuffix(property.paths[0], property.suffix)];
	const by = perUnit(own, property);
	return {
		param: number("amount", "follow.amount", { default: 1 / by, min: -100_000, max: 100_000, step: 0.01, displayMultiplier: by }), suffix: here,
		...(element && { says: { there: digits(1, there), here: digits(follow.amount * by, here) } }),
	};
}

// --- the choices: each gives the clip after it ---

type Link = readonly [path: AnimationPath, follow: PropertyFollow];
type In = { tracks: SceneTracks; of: RuledProperty };

/** The other direction (Position X of Position Y), what it follows, and whether that is the same clip in the same way. */
export function otherFollower({ tracks, of: { element, paths } }: In) {
	const other = paths.length > 1 ? undefined : partnerOf(element, paths[0]);
	if (!other) return undefined;
	const [own, follow] = [paths[0], other.path].map((propertyPath) => getFollow({ animations: element.animations, propertyPath }));
	const there = own && elementsById(tracks).get(own.to[0]);
	const path = there && own ? partnerOf(there, own.path)?.path ?? own.path : undefined;
	const together = !!own && !!follow && follow.path === path && follow.delay === own.delay && follow.to.join() === own.to.join() && (isSize(other.path) || follow.amount === own.amount);
	return { ...other, follow, followPath: path, together };
}

/** Whether the other direction can go along without a circle. */
export function otherMayFollow({ tracks, of }: In): boolean {
	const [other, follow] = [otherFollower({ tracks, of }), followIn(of)];
	if (other?.followPath === undefined || !follow) return false;
	return other.together || !chainBetween({ tracks, from: { id: follow.to[0], path: other.followPath }, to: { id: of.element.id, path: other.path } });
}

/** What the property follows, and the other direction when it goes along. */
export function followLinks({ tracks, of }: In): Link[] {
	const { animations } = of.element;
	const other = otherFollower({ tracks, of });
	return [...of.paths, ...(other?.together ? [other.path] : [])].flatMap((propertyPath): Link[] => {
		const follow = getFollow({ animations, propertyPath });
		return follow ? [[propertyPath, follow]] : [];
	});
}

const linked = (tracks: SceneTracks, element: TimelineElement, links: readonly Link[]): TimelineElement =>
	links.reduce((next, [path, follow]) => ({ ...next, animations: withFollow({ tracks, element: next, path, follow }) }), element);

/** Whether following starts from how the property is at that moment, when the person said nothing about it: the place, the turn and the size stay as they are, and any other setting takes the same value. */
export const startsFromNow = (of: RuledProperty, followed: TimelineElement, property: Followable): boolean =>
	isPlace(of.paths[0]) || isTurn(of.paths[0]) || isSize(of.paths[0]) || !isSame(followed, property.paths[0], of.element, of.paths[0]);

/** Which of the two it was, for the numbers a property follows with: when both were at 0, the numbers do not tell. */
const startedFromNow = new Map<string, boolean>();
const numbersOf = (of: RuledProperty): string => {
	const { to, path, amount, offset, delay } = followIn(of) ?? {};
	return JSON.stringify([of.element.id, of.paths[0], to, path, amount, offset, delay]);
};
/** Keeps it for the property as it follows now. `instead`: what was kept a moment ago, while a number is dragged. */
export function keepFromNow(of: RuledProperty, on: boolean, instead?: string): string {
	const numbers = numbersOf(of);
	if (instead !== undefined) startedFromNow.delete(instead);
	startedFromNow.set(numbers, on);
	return numbers;
}

/** Whether it started from how the property was: as it was chosen, else read back from how it follows. */
export function isFromNow(of: RuledProperty): boolean {
	const follow = followIn(of), [path] = of.paths;
	return startedFromNow.get(numbersOf(of)) ?? (!!follow && (follow.offset !== 0 || isSize(path) || ((isPlace(path) || isTurn(path)) && follow.amount === 1)));
}

/** The clip with the property following a property of another clip, and the other direction too when it went along before. `time`: the moment it is compared at. */
export function withFollowed({ tracks, of, followed, property, time, amount, delay = 0, fromNow = startsFromNow(of, followed, property) }: In & {
	followed: TimelineElement; property: Followable; time: number; amount: number; delay?: number; fromNow?: boolean;
}): TimelineElement {
	// Of a clip that was split, all its pieces are followed on.
	const to = followIn(of)?.to ?? [];
	return linked(tracks, of.element, pairsOf(tracks, of, followed, property).map(([path, followedPath]): Link => [path, {
		to: to.includes(followed.id) ? to : [followed.id], path: followedPath, delay,
		...(fromNow ? followFrom({ element: of.element, path, followed, followedPath, time, amount }) : { amount, offset: 0 }),
	}]));
}

/** The clip with other numbers of it. With another amount it stays as it is at `time` when it started from how it was (`fromNow`). */
export function withFollowNumbers({ tracks, of, time, fields, fromNow }: In & { time: number; fields: Partial<Pick<PropertyFollow, "amount" | "delay">>; fromNow: boolean }): TimelineElement {
	return linked(tracks, of.element, followLinks({ tracks, of }).map(([path, follow]): Link => {
		const next = { ...follow, ...fields };
		const there = pieceAt(follow.to, tracks, time - follow.delay * TICKS_PER_SECOND);
		const value = fromNow && there ? propertyValueAt(there, follow.path, time - follow.delay * TICKS_PER_SECOND) ?? 0 : 0;
		return [path, { ...next, offset: next.offset + (follow.amount - next.amount) * value }];
	}));
}

/** Taking what is followed as it is. A size that keeps its proportion has that in its amount. */
const asItIs = (path: AnimationPath, follow: PropertyFollow): PropertyFollow => ({ ...follow, offset: 0, ...(isSize(path) && isSize(follow.path) && follow.offset === 0 && { amount: 1 }) });

/** The clip with the property taking what is followed as it is (`on` false), or again starting from how it was `before` that. With nothing from before it already is as it is now. */
export function withFromNow({ tracks, of, on, before }: In & { on: boolean; before: readonly Link[] }): TimelineElement {
	const changed = followLinks({ tracks, of }).flatMap(([path, follow]): Link[] => {
		const was = before.find(([own]) => own === path)?.[1];
		const next = !on ? asItIs(path, follow) : was && JSON.stringify(asItIs(path, was)) === JSON.stringify(follow) ? was : follow;
		return JSON.stringify(next) === JSON.stringify(follow) ? [] : [[path, next]];
	});
	return linked(tracks, of.element, changed);
}

/** The clip with the other direction following the same clip in the same way, or no more. */
export function withOtherFollowing({ tracks, of, time, on, fromNow }: In & { time: number; on: boolean; fromNow: boolean }): TimelineElement {
	const { element } = of;
	const [other, follow] = [otherFollower({ tracks, of }), followIn(of)];
	const there = follow && pieceAt(follow.to, tracks, time);
	if (!other?.followPath || !there || other.together === on) return element;
	if (!on) return withoutFollow(element, other.path, time);
	const from = fromNow ? followFrom({ element, path: other.path, followed: there, followedPath: other.followPath, time, amount: isSize(other.path) ? 1 : follow.amount }) : { offset: 0 };
	return linked(tracks, element, [[other.path, { ...follow, path: other.followPath, ...from }]]);
}

/** The clip with the property following nothing: it stays as it is at `time`, and so does the other direction when it went along. */
export const letGo = ({ tracks, of, time }: In & { time: number }): TimelineElement => followLinks({ tracks, of }).reduce((next, [path]) => withoutFollow(next, path, time), of.element);

/** What an edit changed of a clip. */
export const patchOf = (before: TimelineElement, after: TimelineElement): Partial<TimelineElement> =>
	Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== (before as unknown as Record<string, unknown>)[key]));

/** How many keyframes of its own the property has: following a clip replaces them. */
export const ownKeyCount = ({ element, paths }: RuledProperty): number => (followIn({ element, paths }) ? 0 : keysOf(element.animations, paths[0]).length);
