// A property that follows one of another clip (pure): the keys and the rule it gets from that one. Which clip that
// is, and when it is worked out again, is in timeline/property-follow.ts.
import type { ChannelData, CurveHandle, ElementAnimations, PropertyFollow, PropertyRule, ScalarAnimationChannel, ScalarAnimationKey } from "@/animation/types";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { isLeafChannelData } from "./channel-data";
import { isScalarChannel, normalizeScalarChannel } from "./interpolation";
import { splitAnimationsAtTime } from "./keyframes";
import type { ValueLimits } from "./limits";
import { standsAlone, swayRound, swingSign } from "./rules";

/** How far earlier or later than the clip it follows a property can be, in seconds. */
export const MOST_DELAY = 10;
/** As many keyframes as the editor can hold. */
const MOST_KEYS = 50_000;
/** The one keyframe of a property that follows one which stands still. */
const STILL = "still";

const ticks = (time: number) => mediaTime({ ticks: Math.round(time) });
/** No "-0" among the numbers. */
const plain = (value: number) => value + 0;

type Channels = readonly (readonly [path: string, channel: ScalarAnimationChannel & { follow: PropertyFollow }])[];
const NONE: Channels = [];
const following = new WeakMap<ElementAnimations, Channels>();

/** The properties that follow another clip, with their channels. */
export function followingChannels(animations: ElementAnimations | undefined): Channels {
	if (!animations) return NONE;
	let found = following.get(animations);
	if (!found) {
		const all = Object.entries(animations).flatMap(([path, data]): [string, ScalarAnimationChannel & { follow: PropertyFollow }][] =>
			(isLeafChannelData(data) && isScalarChannel(data) && data.follow ? [[path, { ...data, follow: data.follow }]] : []));
		following.set(animations, (found = all.length > 0 ? all : NONE));
	}
	return found;
}

const asMade = new WeakMap<ElementAnimations, ElementAnimations>();

/**
 * The animations as they were made: of a property that follows another only what it follows, as its keyframes are
 * changed on the clip it follows. For what tells whether someone changed a clip.
 */
export function madeAnimations(animations: ElementAnimations): ElementAnimations;
export function madeAnimations(animations: ElementAnimations | undefined): ElementAnimations | undefined;
export function madeAnimations(animations: ElementAnimations | undefined): ElementAnimations | undefined {
	const links = followingChannels(animations);
	if (!animations || links.length === 0) return animations;
	let made = asMade.get(animations);
	// Split, the clip followed has more ids: that is no change of this one.
	if (!made) asMade.set(animations, (made = withLinksAlone(animations, ({ to }) => to.slice(0, 1))));
	return made;
}

/** The animations with only what they follow on a property that follows another: the rest can be worked out again. */
export const withLinksAlone = (animations: ElementAnimations, to: (follow: PropertyFollow) => string[] = (follow) => follow.to): ElementAnimations =>
	({ ...animations, ...Object.fromEntries(followingChannels(animations).map(([path, { follow }]): [string, ChannelData] => [path, { keys: [], follow: { ...follow, to: to(follow) } }])) });

/** What is followed: a property of one clip, with its keys at that clip's own times. */
export interface Followed {
	/** Its keys and its rule; nothing where it stands still. */
	channel: ScalarAnimationChannel | undefined;
	/** The property's own value. */
	value: number;
	limits: ValueLimits | undefined;
	/** Ticks from the start of the clip that follows to the start of this one. */
	start: number;
}

/** The keys and the rule of a property that follows `source`. `limits`: how far it goes itself. */
export function followedChannel({ source: { channel, value, limits: there, start }, follow: { amount, offset, delay }, limits }: {
	source: Followed; follow: Pick<PropertyFollow, "amount" | "offset" | "delay">; limits: ValueLimits | undefined;
}): ScalarAnimationChannel {
	const later = start + Math.round(delay * TICKS_PER_SECOND);
	const mapped = (number: number) => plain(number * amount + offset);
	const handle = (curve: CurveHandle): CurveHandle => ({ dt: curve.dt, dv: plain(curve.dv * amount) });
	const own = channel && normalizeScalarChannel({ channel });
	const keys = own?.keys.slice(0, MOST_KEYS).map(({ leftHandle, rightHandle, ...key }): ScalarAnimationKey => ({
		...key, time: ticks(key.time + later), value: mapped(key.value), ...(leftHandle && { leftHandle: handle(leftHandle) }), ...(rightHandle && { rightHandle: handle(rightHandle) }),
	})) ?? [];
	if (keys.length === 0) keys.push({ id: STILL, time: ticks(0), value: mapped(value), segmentToNext: "linear", tangentMode: "flat" });
	const rule = own?.rule && followedRule(own.rule, amount * swingSign(own.keys[0]?.value ?? value, there) * swingSign(keys[0].value, limits), later);
	return { keys, ...(rule && { rule }), ...(own?.extrapolation && { extrapolation: own.extrapolation }) };
}

/** A loop and a spring go by the keys. A wiggle and a sway go `by` times as far, and are as far along as there. */
function followedRule(rule: PropertyRule, by: number, later: number): PropertyRule {
	if (!standsAlone(rule)) return rule;
	const { shift = 0, ...same } = rule;
	// The other way round: a sway half a round later, so that its amount stays above 0.
	const turned = by < 0 && same.kind === "sway";
	const moved = Math.round(shift - later + (turned ? swayRound(same) / 2 : 0));
	return { ...same, amount: plain(same.amount * (turned ? -by : by)), ...(moved !== 0 && { shift: moved }) };
}

const sameHandle = (one: CurveHandle | undefined, other: CurveHandle | undefined) => one === other || (one?.dt === other?.dt && one?.dv === other?.dv);
const sameKey = (one: ScalarAnimationKey, other: ScalarAnimationKey, ids: boolean) =>
	(!ids || one.id === other.id) && one.time === other.time && one.value === other.value && one.segmentToNext === other.segmentToNext &&
	one.tangentMode === other.tangentMode && sameHandle(one.leftHandle, other.leftHandle) && sameHandle(one.rightHandle, other.rightHandle);
const sameFields = (one: object | undefined, other: object | undefined) => {
	const [entries, others] = [Object.entries(one ?? {}), new Map(Object.entries(other ?? {}))];
	return entries.length === others.size && entries.every(([key, value]) => others.get(key) === value);
};

/** Whether two channels play the same; with the same keyframe ids too, unless `ids` is false. */
export const samePlay = (one: ScalarAnimationChannel, other: ScalarAnimationChannel, ids = true): boolean =>
	one.keys.length === other.keys.length && one.keys.every((key, index) => sameKey(key, other.keys[index], ids)) &&
	sameFields(one.rule, other.rule) && sameFields(one.extrapolation, other.extrapolation);

const PATH = "value";
const partOf = (channel: ScalarAnimationChannel, time: number, side: "leftAnimations" | "rightAnimations"): ScalarAnimationChannel => {
	const cut = splitAnimationsAtTime({ animations: { [PATH]: channel }, splitTime: ticks(time), boundaryIdPrefix: "cut" })[side]?.[PATH];
	return cut && isLeafChannelData(cut) && isScalarChannel(cut) ? cut : { keys: [] };
};

/**
 * One after another what the pieces of a clip that was split do, as keys: `from` is where on the follower each
 * begins to count, in order. None of them has a rule.
 */
export function joinedChannels(pieces: readonly { from: number; channel: ScalarAnimationChannel }[]): ScalarAnimationChannel {
	const keys: ScalarAnimationKey[] = [];
	for (const [index, { from, channel }] of pieces.entries()) {
		const until = pieces[index + 1]?.from;
		let part = normalizeScalarChannel({ channel }).keys;
		const held = (key: ScalarAnimationKey, time: number): ScalarAnimationKey => ({ id: "cut", time: ticks(time), value: key.value, segmentToNext: "linear", tangentMode: "flat" });
		if (index > 0) {
			const { [0]: first, length, [length - 1]: last } = part;
			// It begins before its first keyframe, after its last one, or on the way between two.
			part = from < first.time ? [held(first, from), ...part] : from > last.time ? [held(last, from)] : shifted(partOf({ keys: part }, from, "rightAnimations").keys, from);
		}
		if (until !== undefined) {
			const { [0]: first, length, [length - 1]: last } = part;
			part = until > last.time ? [...part, held(last, until)] : until < first.time ? [held(first, until)] : partOf({ keys: part }, until, "leftAnimations").keys;
		}
		const before = keys[keys.length - 1];
		if (before && before.time === part[0].time && Math.abs(before.value - part[0].value) < 1e-9) {
			// It goes on without a jump: one keyframe, that arrives as the one before and leaves as this one.
			keys[keys.length - 1] = { ...part[0], id: before.id === "cut" ? part[0].id : before.id, ...(before.leftHandle && { leftHandle: before.leftHandle }) };
			part = part.slice(1);
		}
		keys.push(...part);
	}
	const taken = new Set<string>();
	return { keys: keys.slice(0, MOST_KEYS).map((key) => {
		// Where a keyframe is made here, its name is from its place: worked out again, it is the same.
		let id = key.id.startsWith("cut") ? `cut:${key.time}` : key.id;
		while (taken.has(id)) id = `${id}+`;
		taken.add(id);
		return id === key.id ? key : { ...key, id };
	}) };
}

const shifted = (keys: readonly ScalarAnimationKey[], by: number): ScalarAnimationKey[] => keys.map((key) => ({ ...key, time: ticks(key.time + by) }));
