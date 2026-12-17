import { expect, mock, test } from "bun:test";
import { upsertPathKeyframe } from "@/animation";
import { getFollow, getRule, setRule } from "@/animation/rule-edits";
import type { ElementAnimations, PropertyFollow } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT, type NumberParamDefinition } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { audio, fixture, rect, t, text } from "@/timeline/__tests__/compound-fixtures";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { propertyValueAt, withFollow } from "@/timeline/property-follow";
import type { RuledProperty } from "./rule-settings";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const {
	amountField, clipsToFollow, firstAmount, followableName, followables, followedBy, followIn, followLinks, isFromNow, keepFromNow, letGo, otherFollower, patchOf, usualOf,
	withFollowed, withFollowNumbers, withFromNow, withOtherFollowing, wouldCircle,
} = await import("./follow-settings");
const { shownNumberParam } = await import("../components/property-param-field");
const { scaleInPercent } = await import("../components/scale-fields");

const [X, Y, SX, SY, TURN, OPACITY] = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate", "opacity"];
const keys = (path: string, ...values: [number, number][]) => (animations?: ElementAnimations) => values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
	animations: all, propertyPath: path, time: t(seconds), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear",
}), animations);
const box = (id: string, start: number, change: Partial<TimelineElement> = {}) => ({ ...rect(id, start, 8), name: id, ...change }) as TimelineElement;
const track = (...elements: TimelineElement[]) => ({ id: `t-${elements[0].id}`, name: "", type: elements[0].type, hidden: false, elements });
const tracksWith = (...clips: TimelineElement[]): SceneTracks => ({ ...fixture()[0].tracks, main: { ...fixture()[0].tracks.main, elements: [] }, overlay: clips.filter(({ type }) => type !== "audio").map((clip) => track(clip)), audio: clips.filter(({ type }) => type === "audio").map((clip) => track(clip)) }) as never;
const of = (element: TimelineElement, ...paths: string[]): RuledProperty => ({ element, paths: paths as never });
const own = (element: TimelineElement, path: string) => {
	const param = resolveAnimationTarget({ element, path })!.param as NumberParamDefinition;
	return path === SX ? { shown: scaleInPercent(param), suffix: "%" } : { shown: shownNumberParam(param), ...(param.unit === "percent" && { suffix: "%" }) };
};
const FLAT = { isModel: false, in3dScene: false };
const standing = () => FLAT;
const names = (element: TimelineElement, property: RuledProperty) => followables(element, property, FLAT).map(({ paths }) => paths.join(" "));
const at = (element: TimelineElement, path: string, seconds: number) => Number(propertyValueAt(element, path, t(seconds))?.toFixed(6));
const follow = (element: TimelineElement, path: string): PropertyFollow | undefined => getFollow({ animations: element.animations, propertyPath: path });

/** The property of `element` following `followed`, as a person picks it at `time`. */
function picked(element: TimelineElement, paths: string[], followed: TimelineElement, { time = 1, amount = 1, path }: { time?: number; amount?: number; path?: string } = {}) {
	const property = of(element, ...paths), list = followables(followed, property, FLAT);
	const there = path ? list.find((each) => each.paths[0] === path)! : usualOf(list, followed, property)!;
	return withFollowed({ tracks: tracksWith(element, followed), of: property, followed, property: there, time: t(time), amount });
}

test("the list has the numbers of a clip, those that move first and a size as one while its sides do the same", () => {
	const dot = box("dot", 0, { animations: keys(TURN, [0, 0], [4, 90])() });
	const title = { ...text("title", 0, 8), params: { content: "Hi" } } as TimelineElement;
	expect(names(dot, of(title, X)).slice(0, 3)).toEqual([TURN, X, Y]);
	expect(names(dot, of(title, X))).toContain(`${SX} ${SY}`);
	expect(names(dot, of(title, X))).toContain("params.cornerRadius");
	expect(names(audio("song", 0, 8), of(title, X))).toEqual(["volume"]);
	// Its sides go their own way: each is there, and both as one only for another size.
	const wide = box("wide", 0, { animations: keys(SX, [0, 1], [4, 2])() });
	expect(names(wide, of(title, X))[0]).toBe(SX);
	expect(names(wide, of(title, X))).not.toContain(`${SX} ${SY}`);
	expect(names(wide, of(title, SX, SY))).toContain(`${SX} ${SY}`);
	// An effect and a mask say what they are.
	const blurred = box("blurred", 0, {
		effects: [{ id: "e1", type: "blur", enabled: true, params: {} }],
		masks: [{ id: "m1", type: "ellipse", params: {} }, { id: "m2", type: "ellipse", params: {} }],
	} as never);
	const said = followables(blurred, of(title, X), FLAT).map((each) => followableName(each, (key) => key));
	expect(said).toContain("settings.blur · params.intensity");
	expect(said.filter((name) => / 2 · /.test(name)).length).toBeGreaterThan(0);
});

test("it takes the same setting first, of an effect by its kind, else the first that moves", () => {
	const title = { ...text("title", 0, 8), params: { content: "Hi" } } as TimelineElement;
	const dot = box("dot", 0, { animations: keys(TURN, [0, 0], [4, 90])() });
	const usual = (followed: TimelineElement, property: RuledProperty) => usualOf(followables(followed, property, FLAT), followed, property)?.paths;
	expect(usual(dot, of(title, Y))).toEqual([Y]);
	expect(usual(dot, of(title, SX, SY))).toEqual([SX, SY]);
	expect(usual(dot, of(title, SY))).toEqual([SX, SY]);
	expect(usual(dot, of(title, "fontSize"))).toEqual([TURN]);
	const blur = (id: string, effect: string) => box(id, 0, { effects: [{ id: effect, type: "blur", enabled: true, params: {} }] } as never);
	const [path] = names(blur("a", "e1"), of(title, X)).filter((each) => each.startsWith("effects."));
	expect(usual(blur("b", "e2"), of(blur("a", "e1"), path))).toEqual([path.replace("e1", "e2")]);
});

test("the clips to choose from show now, have a number and do not follow this one already", () => {
	const title = { ...text("title", 0, 8), params: { content: "Hi" } } as TimelineElement;
	const dot = box("dot", 0), late = box("late", 5), gone = box("gone", 0, { hidden: true } as never), song = audio("song", 0, 8) as TimelineElement;
	const behind = picked(box("behind", 0), [X], title);
	const tracks = tracksWith(title, dot, late, gone, behind, song);
	const ids = (path: string, seconds = 1) => clipsToFollow({ tracks, all: [of(title, path)], time: t(seconds), standing }).map(({ id }) => id);
	expect(ids(X)).toEqual(["dot", "song"]);
	// Another property of it makes no circle.
	expect(ids(Y)).toEqual(["dot", "behind", "song"]);
	expect(ids(X, 6)).toEqual(["dot", "late", "song"]);
	expect(wouldCircle(tracks, of(title, X), behind, followables(behind, of(title, X), FLAT).find(({ paths }) => paths[0] === X)!)).toBe(true);
});

test("a place, a turn and a size start from how they are; any other setting takes the same value", () => {
	const dot = box("dot", 0, { params: { [SX]: 1, [SY]: 1, [OPACITY]: 0.4 }, animations: keys(X, [0, 0], [4, 400])() });
	const logo = box("logo", 0, { params: { [X]: 50, [Y]: 30, [SX]: 0.1, [SY]: 0.2, [OPACITY]: 1 } });
	const placed = picked(logo, [X], dot);
	expect(follow(placed, X)).toEqual({ to: ["dot"], path: X, amount: 1, offset: -50, delay: 0 });
	expect([0, 1, 4].map((seconds) => at(placed, X, seconds))).toEqual([-50, 50, 350]);
	const sized = picked(logo, [SX, SY], dot);
	expect([follow(sized, SX)?.amount, follow(sized, SY)?.amount]).toEqual([0.1, 0.2]);
	expect([at(sized, SX, 1), at(sized, SY, 1)]).toEqual([0.1, 0.2]);
	expect(at(picked(logo, [OPACITY], dot), OPACITY, 1)).toBe(0.4);
	expect(patchOf(logo, placed)).toEqual({ animations: placed.animations });
});

test("with another property a little there is a little here, and it says how much", () => {
	const dot = box("dot", 0, { animations: keys(X, [0, 0], [4, 400])() });
	const wheel = box("wheel", 0, { params: { [TURN]: 15 } });
	const property = followables(dot, of(wheel, TURN), FLAT)[0];
	const amount = firstAmount({ of: of(wheel, TURN), own: own(wheel, TURN), followed: dot, property, frameHeight: 1080 });
	expect(amount).toBe(0.1);
	const turning = picked(wheel, [TURN], dot, { path: X, amount });
	expect([1, 2].map((seconds) => at(turning, TURN, seconds))).toEqual([15, 25]);
	const followed = followedBy({ tracks: tracksWith(turning, dot), of: of(turning, TURN), time: t(1), standing })!;
	expect(followed).toMatchObject({ name: "dot", same: false, property: { paths: [X] } });
	expect(amountField({ followed, of: of(turning, TURN), own: own(wheel, TURN) })).toMatchObject({ param: { displayMultiplier: 1 }, suffix: "°", says: { there: "1 px", here: "0.1°" } });
	// In the units of the fields: a percent of size for each pixel.
	const grown = firstAmount({ of: of(wheel, SX, SY), own: own(wheel, SX), followed: dot, property, frameHeight: 1080 });
	expect(grown).toBeCloseTo(0.002, 6);
	const growing = picked(wheel, [SX, SY], dot, { path: X, amount: grown });
	const says = amountField({ followed: followedBy({ tracks: tracksWith(growing, dot), of: of(growing, SX, SY), time: t(1), standing })!, of: of(growing, SX, SY), own: own(wheel, SX) });
	expect(says).toMatchObject({ suffix: "%", says: { there: "1 px", here: "0.2%" } });
	// Of the same setting it is a share.
	const same = picked(wheel, [X], dot);
	expect(amountField({ followed: followedBy({ tracks: tracksWith(same, dot), of: of(same, X), time: t(1), standing })!, of: of(same, X), own: own(same, X) })).toMatchObject({ param: { displayMultiplier: 100, default: 1 }, suffix: "%" });
});

test("how much changes how far it goes from where it is now, and later leaves the rest", () => {
	const dot = box("dot", 0, { animations: keys(X, [0, 0], [4, 400])() });
	const tag = picked(box("tag", 0, { params: { [X]: 50 } }), [X], dot);
	const tracks = tracksWith(tag, dot);
	const numbers = (fields: { amount?: number; delay?: number }, fromNow = true) => withFollowNumbers({ tracks, of: of(tag, X), time: t(2), fields, fromNow });
	expect([0, 2, 4].map((seconds) => at(tag, X, seconds))).toEqual([-50, 150, 350]);
	expect([0, 2, 4].map((seconds) => at(numbers({ amount: 2 }), X, seconds))).toEqual([-250, 150, 550]);
	expect([0, 2, 4].map((seconds) => at(numbers({ amount: -1 }), X, seconds))).toEqual([350, 150, -50]);
	expect([2, 4].map((seconds) => at(numbers({ amount: 2 }, false), X, seconds))).toEqual([350, 750]);
	const later = numbers({ delay: 1 });
	expect(follow(later, X)).toMatchObject({ delay: 1, offset: -50 });
	expect([1, 3].map((seconds) => at(later, X, seconds))).toEqual([-50, 150]);
	// Behind by a second, another amount still keeps it where it is seen now.
	const both = withFollowNumbers({ tracks: tracksWith(later, dot), of: of(later, X), time: t(3), fields: { amount: 0.5 }, fromNow: true });
	expect(at(both, X, 3)).toBe(150);
});

test("from how it is now can be turned off, and back on as it was", () => {
	const dot = box("dot", 0, { params: { [X]: 200, [SX]: 1, [SY]: 1 } });
	const logo = box("logo", 0, { params: { [X]: 50, [SX]: 0.1, [SY]: 0.1 } });
	for (const paths of [[X], [SX, SY]]) {
		const tag = picked(logo, paths, dot), [path] = paths;
		const step = (element: TimelineElement, on: boolean, before: ReturnType<typeof followLinks>) => withFromNow({ tracks: tracksWith(element, dot), of: of(element, ...paths), on, before });
		const links = followLinks({ tracks: tracksWith(tag, dot), of: of(tag, ...paths) });
		expect(isFromNow(of(tag, ...paths))).toBe(true);
		const off = step(tag, false, []);
		expect(at(off, path, 1)).toBe(at(dot, path, 1));
		expect(follow(step(off, true, links), path)).toEqual(follow(tag, path)!);
		// With nothing from before, it already is as it is now: no edit.
		expect(step(off, true, [])).toBe(off);
	}
	// Both at 0 when it started: the numbers do not tell, what was chosen does.
	const ball = box("ball", 0, { animations: keys(X, [0, 0], [4, 400])() });
	const turning = of(picked(box("wheel", 0), [TURN], ball, { path: X, amount: 0.1, time: 0 }), TURN);
	expect(isFromNow(turning)).toBe(false);
	const kept = keepFromNow(turning, true);
	expect(isFromNow(turning)).toBe(true);
	keepFromNow(of(withFollowNumbers({ tracks: tracksWith(turning.element, ball), of: turning, time: t(0), fields: { amount: 0.2 }, fromNow: true }), TURN), true, kept);
	expect(isFromNow(turning)).toBe(false);
});

test("a circle by way of the other direction is one too, and what would make one is not in the list", () => {
	const there = (element: TimelineElement, property: RuledProperty, path: string) => followables(element, property, FLAT).find(({ paths }) => paths[0] === path)!;
	const dot = box("dot", 0), other = box("other", 0);
	const alone = picked(box("tag", 0), [X], dot);
	const tag = withOtherFollowing({ tracks: tracksWith(alone, dot), of: of(alone, X), time: t(1), on: true, fromNow: true });
	// The other box takes its height from the tag, whose height would go along to it.
	const behind = picked(other, [Y], tag);
	const circle = (followed: TimelineElement, follower: TimelineElement) => wouldCircle(tracksWith(follower, dot, followed), of(follower, X), followed, there(followed, of(follower, X), X));
	expect(circle(behind, tag)).toBe(true);
	expect(circle(behind, alone)).toBe(false);
	expect(circle(other, tag)).toBe(false);
	// Place from height and height from place: across both.
	const turned = picked(picked(other, [X], tag, { path: Y }), [Y], tag, { path: X });
	expect(circle(turned, tag)).toBe(true);
	// The dot's own height follows the tag's place: the tag's place cannot take it, and goes on with the dot's place.
	const back = picked(dot, [Y], alone, { path: X });
	const { property, list } = followedBy({ tracks: tracksWith(alone, back), of: of(alone, X), time: t(1), standing })!;
	expect(property?.paths).toEqual([X]);
	expect(list.map(({ paths }) => paths[0])).toContain(X);
	expect(list.map(({ paths }) => paths[0])).not.toContain(Y);
});

test("another property of a clip that was split goes on with all its pieces", () => {
	const one = box("one", 0, { duration: t(4) }), two = box("two", 4, { duration: t(4) });
	const base = picked(box("tag", 0), [X], one);
	const tag = { ...base, animations: withFollow({ tracks: tracksWith(base, one, two), element: base, path: X as never, follow: { ...follow(base, X)!, to: ["one", "two"] } }) } as TimelineElement;
	const tracks = tracksWith(tag, one, two), { element, list } = followedBy({ tracks, of: of(tag, X), time: t(5), standing })!;
	expect(element.id).toBe("two");
	const property = list.find(({ paths }) => paths[0] === Y)!;
	expect(follow(withFollowed({ tracks, of: of(tag, X), followed: element, property, time: t(5), amount: 1 }), X)).toMatchObject({ to: ["one", "two"], path: Y });
});

test("the other direction follows the same clip in the same way, and goes along with each change", () => {
	const dot = box("dot", 0, { animations: keys(Y, [0, 0], [4, 40])(keys(X, [0, 0], [4, 400])()) });
	const tag = picked(box("tag", 0, { params: { [X]: 50, [Y]: 7 } }), [X], dot);
	const tracks = tracksWith(tag, dot), property = of(tag, X), time = t(1);
	expect(otherFollower({ tracks, of: property })).toMatchObject({ path: Y, followPath: Y, together: false });
	const both = withOtherFollowing({ tracks, of: property, time, on: true, fromNow: true });
	expect(at(both, Y, 1)).toBe(7);
	expect(follow(both, Y)).toEqual({ to: ["dot"], path: Y, amount: 1, offset: -3, delay: 0 });
	const now = { tracks: tracksWith(both, dot), of: of(both, X), time };
	expect(otherFollower(now)?.together).toBe(true);
	const later = withFollowNumbers({ ...now, fields: { delay: 0.5 }, fromNow: true });
	expect([follow(later, X)?.delay, follow(later, Y)?.delay]).toEqual([0.5, 0.5]);
	const alone = withOtherFollowing({ ...now, on: false, fromNow: true });
	expect(follow(alone, Y)).toBeUndefined();
	expect([alone.params[Y], alone.animations?.[Y]]).toEqual([7, undefined]);
	expect(follow(alone, X)).toEqual(follow(both, X)!);
	// Let go, both stay where they are seen, without keyframes.
	const free = letGo({ ...now, time: t(2) });
	expect([free.params[X], free.params[Y], free.animations?.[X], free.animations?.[Y]]).toEqual([150, 17, undefined, undefined]);
	expect(Object.keys(patchOf(both, free)).sort()).toEqual(["animations", "params"]);
	// Another clip instead: both again.
	const other = box("other", 0, { params: { [X]: 9, [Y]: 9 } });
	const moved = withFollowed({ ...now, tracks: tracksWith(both, dot, other), followed: other, property: usualOf(followables(other, now.of, FLAT), other, now.of)!, amount: 1 });
	expect([follow(moved, X)?.to, follow(moved, Y)?.to]).toEqual([["other"], ["other"]]);
});

test("what follows a wiggle has no rule of its own", async () => {
	const { ruleIn, otherDirection, withChosen } = await import("./rule-settings");
	const { shownMovement, takenBy } = await import("./while-shown");
	const { severalRules, sharedProperties } = await import("./several");
	const dot = box("dot", 0, { animations: setRule({ animations: undefined, propertyPath: Y, rule: { kind: "wiggle", amount: 10, perSecond: 2, seed: 1 } }) });
	const tag = picked(box("tag", 0), [Y], dot);
	expect(getRule({ animations: tag.animations, propertyPath: Y })?.kind).toBe("wiggle");
	expect(ruleIn(of(tag, Y))).toBeUndefined();
	expect(followIn(of(tag, Y))?.to).toEqual(["dot"]);
	expect(shownMovement(tag)).toBe("none");
	expect(takenBy(tag, "float")).toBe(Y);
	// A wiggle of the other direction leaves it alone.
	expect(otherDirection(of(tag, X))).toMatchObject({ follows: true, rule: undefined });
	const wiggling = withChosen(of(tag, X), { kind: "wiggle", amount: 5, perSecond: 2, seed: 3 });
	expect(getFollow({ animations: wiggling, propertyPath: Y })?.to).toEqual(["dot"]);
	const clips = [tag, box("free", 0)].map((element) => ({ trackId: "t", element }));
	const height = sharedProperties(clips, () => ({ has: () => true })).find(({ paths }) => paths[0] === Y)!;
	expect(severalRules(clips, height).kind).toBe("mixed");
});
