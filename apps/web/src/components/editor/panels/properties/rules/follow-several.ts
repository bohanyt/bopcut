// *Follow* for several selected clips: each follows the same clip directly, one a little later than the other.
// Every function gives the updates of one edit, so a change is one Undo step (pure).
import { MOST_DELAY } from "@/animation/follow";
import type { PropertyFollow } from "@/animation/types";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { propertyValueAt } from "@/timeline/property-follow";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { type Followable, followIn, isFromNow, letGo, otherFollower, otherMayFollow, patchOf, withFollowed, withFollowNumbers, withOtherFollowing } from "./follow-settings";
import { keysOf, type RuledProperty, type RuleKind } from "./rule-settings";
import { chosenForAll, type Clip, type Follower, on, type SharedProperty } from "./several";

export interface Steps {
	first: number;
	each: number;
}

/** What the clips get, as one edit; those that stay as they are, not at all. */
const updatesTo = (clips: readonly { trackId: string; element: TimelineElement }[], next: (element: TimelineElement, index: number) => TimelineElement): ElementUpdate[] => clips.flatMap(({ trackId, element }, index) => {
	const patch = patchOf(element, next(element, index));
	return Object.keys(patch).length > 0 ? [{ trackId, elementId: element.id, patch }] : [];
});

/** Where a clip is at a moment, or at its nearest end when it does not show then. */
const valueNear = (element: TimelineElement, path: string, time: number): number | undefined =>
	propertyValueAt(element, path, Math.min(Math.max(time, element.startTime), element.startTime + element.duration));

/** The way clips go one after another: across or down the picture, the way they are spread more; by when they start when they have no places of their own. */
export type Way = "across" | "down" | "time";
export function orderOf(elements: readonly TimelineElement[], time: number): { way: Way; ids: string[] } {
	const [xs, ys] = ["transform.positionX", "transform.positionY"].map((path) => new Map(elements.map((element) => [element.id, valueNear(element, path, time)])));
	const spread = (places: typeof xs) => {
		const all = [...places.values()];
		return all.some((place) => place === undefined) ? 0 : Math.max(...(all as number[])) - Math.min(...(all as number[]));
	};
	const [across, down] = [spread(xs), spread(ys)];
	const way = across === 0 && down === 0 ? "time" : across >= down ? "across" : "down";
	const place = ({ id, startTime }: TimelineElement): number => (way === "time" ? startTime : (way === "across" ? xs : ys).get(id) ?? 0);
	return { way, ids: elements.toSorted((one, other) => place(one) - place(other)).map(({ id }) => id) };
}

/** How the clips come one after another: their order, how much later, and whether that goes the way of their places at `time`, or back. */
export function stepsOf(followers: readonly Follower[], time: number): Steps & { ids: string[]; there: string[]; differs: boolean; way: Way; order?: "there" | "back" } {
	const { way, ids: there } = orderOf(followers.map(({ element }) => element), time);
	const delays = new Map(followers.map(({ element, follow }) => [element.id, follow.delay]));
	const byDelay = (ids: readonly string[]) => ids.toSorted((one, other) => (delays.get(one) ?? 0) - (delays.get(other) ?? 0));
	const ids = byDelay(there), back = there.toReversed();
	const all = ids.map((id) => delays.get(id) ?? 0);
	const each = all.length > 1 ? Number(((all[all.length - 1] - all[0]) / (all.length - 1)).toFixed(4)) : 0;
	const order = each === 0 ? undefined : ids.join() === there.join() ? "there" as const : byDelay(back).join() === back.join() ? "back" as const : undefined;
	return { ids, there, way, order, first: all[0] ?? 0, each, differs: all.some((delay, index) => index > 0 && Math.abs(delay - all[index - 1] - each) > 1e-3) };
}

const delayAt = ({ first, each }: Steps, index: number): number => Number(Math.min(MOST_DELAY, Math.max(-MOST_DELAY, first + index * each)).toFixed(6));

/** The clips following `followed` one after another, in the order of their places, or in that of `ids`. */
export function followedByAll({ tracks, clips, property: { paths }, followed, there, time, amount, steps, ids }: {
	tracks: SceneTracks; clips: readonly Clip[]; property: Pick<SharedProperty, "paths">; followed: TimelineElement; there: Followable; time: number; amount: number; steps: Steps; ids?: readonly string[];
}): ElementUpdate[] {
	const others = clips.filter(({ element }) => element.id !== followed.id);
	const order = [...(ids ?? []), ...orderOf(others.map(({ element }) => element), time).ids.filter((id) => !ids?.includes(id))].filter((id) => others.some(({ element }) => element.id === id));
	return updatesTo(others, (element) => withFollowed({ tracks, of: { element, paths }, followed, property: there, time, amount, delay: delayAt(steps, order.indexOf(element.id)) }));
}

type All = { tracks: SceneTracks; followers: readonly Follower[]; time: number };

/** The clips in this order, with these steps. */
export const withSteps = ({ tracks, followers, time }: All, ids: readonly string[], steps: Steps): ElementUpdate[] => updatesTo(followers, (element, index) => {
	const delay = delayAt(steps, ids.indexOf(element.id));
	return delay === followers[index].follow.delay ? element : withFollowNumbers({ tracks, of: followers[index], time, fields: { delay }, fromNow: isFromNow(followers[index]) });
});

/** How much, for all of them; those that started from how they were stay as they are at `time`. */
export const amountForAll = ({ tracks, followers, time }: All, amount: number): ElementUpdate[] =>
	updatesTo(followers, (_, index) => withFollowNumbers({ tracks, of: followers[index], time, fields: { amount }, fromNow: isFromNow(followers[index]) }));

/** The other direction, where every one of them can have it follow along: whether all do. */
export function otherOfFollowers({ tracks, followers }: Omit<All, "time">) {
	const others = followers.map((of) => ({ other: otherFollower({ tracks, of }), may: otherMayFollow({ tracks, of }) }));
	const [first] = others;
	return first?.other && others.every(({ may }) => may) ? { labelKey: first.other.target.param.labelKey, together: others.every(({ other }) => other?.together) } : undefined;
}
export const otherForFollowers = ({ tracks, followers, time }: All, isOn: boolean): ElementUpdate[] =>
	updatesTo(followers, (_, index) => withOtherFollowing({ tracks, of: followers[index], time, on: isOn, fromNow: isFromNow(followers[index]) }));

/**
 * Another movement for all, or none, also where some follow a clip. None leaves those as they are seen at `time`;
 * for another movement they keep what they got from that clip as their own, unless that stood still.
 */
export function chosenInstead({ tracks, time, clips, property, kind, frameHeight }: { tracks: SceneTracks; time: number; clips: readonly Clip[]; property: SharedProperty; kind: RuleKind | "none"; frameHeight: number }): { updates: ElementUpdate[]; leftOut: number } {
	const free = clips.map((clip): Clip => {
		const of: RuledProperty = on(clip, property);
		return followIn(of) && (kind === "none" || keysOf(clip.element.animations, property.paths[0]).length < 2) ? { ...clip, element: letGo({ tracks, of, time }) } : clip;
	});
	const { updates, leftOut } = chosenForAll(free, property, kind, frameHeight);
	return { updates: updatesTo(clips, (element, index) => ({ ...free[index].element, ...updates.find(({ elementId }) => elementId === element.id)?.patch }) as TimelineElement), leftOut };
}

/** A number they all have, or the first one's and that they differ. */
export const sharedNumber = (followers: readonly Follower[], field: keyof Pick<PropertyFollow, "amount" | "delay">): { value: number; differs: boolean } =>
	({ value: followers[0].follow[field], differs: followers.some(({ follow }) => follow[field] !== followers[0].follow[field]) });
