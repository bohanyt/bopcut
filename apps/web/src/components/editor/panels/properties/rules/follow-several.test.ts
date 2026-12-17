import { expect, mock, test } from "bun:test";
import { upsertPathKeyframe } from "@/animation";
import { getFollow, getRule } from "@/animation/rule-edits";
import type { ElementAnimations } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { audio, fixture, rect, t } from "@/timeline/__tests__/compound-fixtures";
import { propertyValueAt } from "@/timeline/property-follow";
import type { ElementUpdate } from "@/timeline/update-pipeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { amountForAll, chosenInstead, followedByAll, orderOf, otherForFollowers, otherOfFollowers, sharedNumber, stepsOf, withSteps } = await import("./follow-several");
const { followables } = await import("./follow-settings");
const { firstProperty, followersOf, severalRules, sharedProperties } = await import("./several");

const [X, Y] = ["transform.positionX", "transform.positionY"];
const keys = (path: string, ...values: [number, number][]) => values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
	animations: all, propertyPath: path, time: t(seconds), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear",
}), undefined);
const box = (id: string, x: number, change: Partial<TimelineElement> = {}, params: object = {}) => ({ ...rect(id, 0, 8), name: id, ...change, params: { [X]: x, ...params } }) as TimelineElement;
type Clips = { trackId: string; element: TimelineElement }[];
const clipsOf = (...elements: TimelineElement[]): Clips => elements.map((element) => ({ trackId: `t-${element.id}`, element }));
const tracksWith = (clips: Clips): SceneTracks => ({ ...fixture()[0].tracks, main: { ...fixture()[0].tracks.main, elements: [] }, overlay: clips.map(({ trackId, element }) => ({ id: trackId, name: "", type: element.type, hidden: false, elements: [element] })), audio: [] }) as never;
const after = (clips: Clips, updates: readonly ElementUpdate[]): Clips => clips.map(({ trackId, element }) => ({ trackId, element: { ...element, ...updates.find(({ elementId }) => elementId === element.id)?.patch } as TimelineElement }));
const opacity = { paths: ["opacity"] as const };
const followAt = (clips: Clips, path: string) => clips.map(({ element }) => getFollow({ animations: element.animations, propertyPath: path }));
const delays = (clips: Clips, path = "opacity") => Object.fromEntries(followAt(clips, path).flatMap((follow, index) => (follow ? [[clips[index].element.id, follow.delay]] : [])));
const FLAT = { isModel: false, in3dScene: false };

/** Five boxes from right to left in the list, the first of which grows; the others follow it, as a person chooses it. */
function five() {
	const clips = clipsOf(box("e", 400), box("d", 300), box("c", 200), box("b", 100), box("a", 0, { animations: keys("opacity", [0, 0], [1, 1]) }));
	const tracks = tracksWith(clips), followed = clips[4].element;
	const there = followables(followed, { element: clips[0].element, ...opacity }, FLAT).find(({ paths }) => paths[0] === "opacity")!;
	return after(clips, followedByAll({ tracks, clips, property: opacity, followed, there, time: t(1), amount: 1, steps: { first: 0.1, each: 0.1 } }));
}

test("each follows the first directly, one a little later than the other, from left to right", () => {
	const clips = five();
	expect(delays(clips)).toEqual({ b: 0.1, c: 0.2, d: 0.3, e: 0.4 });
	expect(followAt(clips, "opacity").map((follow) => follow?.to.join())).toEqual(["a", "a", "a", "a", undefined]);
	expect(clips.map(({ element }) => Number(propertyValueAt(element, "opacity", t(0.5))?.toFixed(3)))).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]);
	// The one that is followed is one of them: together they follow.
	const followers = followersOf(clips, opacity)!;
	expect(followers.map(({ element }) => element.id)).toEqual(["e", "d", "c", "b"]);
	expect(severalRules(clips, sharedProperties(clips, () => ({ has: () => true })).find(({ paths }) => paths[0] === "opacity")!)).toEqual({ kind: "follow", rules: [], still: 0 });
	expect(firstProperty(clips, sharedProperties(clips, () => ({ has: () => true })))?.paths).toEqual(["opacity"]);
	expect(stepsOf(followers, t(1))).toMatchObject({ ids: ["b", "c", "d", "e"], first: 0.1, each: 0.1, differs: false, way: "across", order: "there" });
	// One that does not, or another clip that is followed, makes them differ.
	expect(followersOf([...clips, ...clipsOf(box("f", 0))], opacity)).toBeUndefined();
	const other = followedByAll({ tracks: tracksWith(clips), clips: [clips[0]], property: opacity, followed: clips[1].element, there: { paths: ["opacity"] } as never, time: 0, amount: 1, steps: { first: 0, each: 0 } });
	expect(followersOf(after(clips, other), opacity)).toBeUndefined();
});

test("the steps and their order change for all, in one edit", () => {
	const clips = five(), tracks = tracksWith(clips), time = t(1);
	const set = (from: Clips, ids: string[], steps: { first: number; each: number }) => after(from, withSteps({ tracks, followers: followersOf(from, opacity)!, time }, ids, steps));
	const { ids } = stepsOf(followersOf(clips, opacity)!, time);
	const wider = set(clips, ids, { first: -0.5, each: 0.25 });
	expect(delays(wider)).toEqual({ b: -0.5, c: -0.25, d: 0, e: 0.25 });
	const turned = set(wider, ids.toReversed(), { first: -0.5, each: 0.25 });
	expect(stepsOf(followersOf(turned, opacity)!, time)).toMatchObject({ ids: ["e", "d", "c", "b"], first: -0.5, each: 0.25, order: "back" });
	// All at once there is no order; the next number takes their places again.
	const together = set(turned, ids, { first: 0, each: 0 });
	expect(stepsOf(followersOf(together, opacity)!, time)).toMatchObject({ ids: ["b", "c", "d", "e"], each: 0, order: undefined });
	// Steps that are not the same.
	const uneven = after(clips, withSteps({ tracks, followers: followersOf(clips, opacity)!.slice(0, 1), time }, ["e"], { first: 2, each: 0 }));
	expect(stepsOf(followersOf(uneven, opacity)!, time)).toMatchObject({ ids: ["b", "c", "d", "e"], first: 0.1, differs: true });
	// No further than a property can be behind.
	expect(Math.max(...Object.values(delays(set(clips, ids, { first: 9, each: 5 }))))).toBe(10);
	expect(withSteps({ tracks, followers: followersOf(clips, opacity)!, time }, ids, { first: 0.1, each: 0.1 })).toEqual([]);
});

test("they go across or down the picture, the way they are spread more, and by their start without places", () => {
	const row = [box("one", 300, {}, { [Y]: 20 }), box("two", -300), box("three", 0)];
	expect(orderOf(row, 0)).toEqual({ way: "across", ids: ["two", "three", "one"] });
	const column = [box("low", 0, {}, { [Y]: 300 }), box("high", 40, {}, { [Y]: -300 })];
	expect(orderOf(column, 0)).toEqual({ way: "down", ids: ["high", "low"] });
	// Where it is at the playhead, or at its end when it does not show any more.
	const moving = box("moving", 0, { animations: keys(X, [0, -500], [2, 500]) });
	expect(orderOf([moving, box("still", 0)], 0).ids).toEqual(["moving", "still"]);
	expect(orderOf([moving, box("still", 0)], t(60)).ids).toEqual(["still", "moving"]);
	const sounds = [audio("later", 4, 2), audio("first", 0, 2)] as TimelineElement[];
	expect(orderOf(sounds, 0)).toEqual({ way: "time", ids: ["first", "later"] });
	expect(orderOf([box("same", 0, { startTime: t(3) as never }), box("place", 0)], 0)).toEqual({ way: "time", ids: ["place", "same"] });
});

test("how much is one number for all, and the other direction goes along for all", () => {
	const lead = box("lead", 0, { animations: keys(X, [0, 0], [4, 400]) });
	const clips = clipsOf(lead, box("p", 10, {}, { [Y]: 5 }), box("q", 20, {}, { [Y]: 7 })), time = t(1), place = { paths: [X] as const };
	const there = followables(lead, { element: clips[1].element, ...place }, FLAT).find(({ paths }) => paths[0] === X)!;
	const trail = after(clips, followedByAll({ tracks: tracksWith(clips), clips, property: place, followed: lead, there, time, amount: 1, steps: { first: 0, each: 0 } }));
	const now = (from: Clips) => ({ tracks: tracksWith(from), followers: followersOf(from, place)!, time });
	expect(sharedNumber(now(trail).followers, "amount")).toEqual({ value: 1, differs: false });
	const half = after(trail, amountForAll(now(trail), 0.5));
	// Each stays where it is now.
	expect(half.map(({ element }) => propertyValueAt(element, X, time))).toEqual([100, 10, 20]);
	expect(sharedNumber(now(after(trail, amountForAll({ ...now(trail), followers: now(trail).followers.slice(0, 1) }, 0.5))).followers, "amount")).toEqual({ value: 0.5, differs: true });
	expect(otherOfFollowers(now(trail))).toEqual({ labelKey: "params.positionY", together: false });
	const both = after(trail, otherForFollowers(now(trail), true));
	expect(otherOfFollowers(now(both))?.together).toBe(true);
	expect(followAt(both, Y).map((follow) => follow?.offset)).toEqual([undefined, 5, 7]);
});

test("another movement, or none, for clips that follow: what they got stays their own, or where it is seen", () => {
	const clips = five(), tracks = tracksWith(clips), property = sharedProperties(clips, () => ({ has: () => true })).find(({ paths }) => paths[0] === "opacity")!;
	const choose = (kind: "none" | "sway" | "loop") => chosenInstead({ tracks, time: t(0.5), clips, property, kind, frameHeight: 1080 });
	const none = after(clips, choose("none").updates);
	expect(none.map(({ element }) => [element.animations?.opacity ? "keys" : "none", Number((element.params.opacity as number)?.toFixed(3))])).toEqual([["none", 0.1], ["none", 0.2], ["none", 0.3], ["none", 0.4], ["keys", Number.NaN]]);
	const swaying = after(clips, choose("sway").updates);
	expect(followAt(swaying, "opacity")).toEqual(clips.map(() => undefined));
	expect(swaying.map(({ element }) => [getRule({ animations: element.animations, propertyPath: "opacity" })?.kind, (element.animations?.opacity as { keys: unknown[] }).keys.length])).toEqual(clips.map(() => ["sway", 2]));
	expect(choose("loop").leftOut).toBe(0);
	// Following one that stands still they had no movement: there is nothing to repeat.
	const lead = box("lead", 0, {}, { opacity: 0.5 }), still = clipsOf(lead, box("p", 10), box("q", 20));
	const there = followables(lead, { element: still[1].element, ...opacity }, FLAT).find(({ paths }) => paths[0] === "opacity")!;
	const followers = after(still, followedByAll({ tracks: tracksWith(still), clips: still, property: opacity, followed: lead, there, time: 0, amount: 1, steps: { first: 0, each: 0 } }));
	expect(followAt(followers, "opacity").filter(Boolean)).toHaveLength(2);
	const looped = chosenInstead({ tracks: tracksWith(followers), time: 0, clips: followers, property, kind: "loop", frameHeight: 1080 });
	expect(looped.leftOut).toBe(3);
});
