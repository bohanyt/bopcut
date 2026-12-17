// What a property does by itself: its keys loop, it wiggles or sways, or it springs past where they stop. A rule is
// stored on the property's channel, next to the keys, so all that carries keyframes (a copy, a split, a
// preset) carries it. The keys stay as they are; only what is read from them changes.
import type { ScalarAnimationKey, PropertyRule, SpringRule, SwayRule, WiggleRule } from "@/animation/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { type ValueLimits, withinLimits } from "./limits";

/** The value of the keys alone at a moment of the clip (ticks). */
type Keyed = (time: number) => number;

/**
 * Whether the rule moves a property that has no keys: by its `amount`, from the clip's start on. A loop or a
 * spring has nothing to do without them.
 */
export const standsAlone = (rule: PropertyRule | undefined): rule is WiggleRule | SwayRule => rule?.kind === "wiggle" || rule?.kind === "sway";

/** Which way a wiggle or a sway goes: a size below 0 is mirrored, and larger is further from 0 there, so both sides of a mirrored picture grow at once. */
export const swingSign = (rest: number, limits: ValueLimits | undefined): 1 | -1 => (limits?.minMagnitude !== undefined && rest < 0 ? -1 : 1);

/**
 * The value at `time` (ticks, clip-relative) of `keys` (in order) with their rule. What it adds never takes the
 * property past its `limits`: a wiggling size does not turn the picture over.
 */
export function ruledValueAt({ rule, keys, time, keyed, limits }: { rule: PropertyRule; keys: readonly ScalarAnimationKey[]; time: number; keyed: Keyed; limits?: ValueLimits }): number {
	if (rule.kind === "loop") return keyed(loopedTime({ keys, time, mirror: rule.mode === "mirror" }));
	const rest = keyed(time);
	const value = rest + addedAt(rule, keys, time) * (standsAlone(rule) ? swingSign(rest, limits) : 1);
	return limits ? withinLimits(value, rest, limits) : value;
}

/** What the rule adds to the value of the keys. */
function addedAt(rule: Exclude<PropertyRule, { kind: "loop" }>, keys: readonly ScalarAnimationKey[], time: number): number {
	switch (rule.kind) {
		case "wiggle":
			return wiggleAt(rule, time);
		case "sway":
			return rule.amount * Math.sin((2 * Math.PI * (time + (rule.shift ?? 0))) / swayRound(rule));
		case "spring":
			return springAt(rule, keys, time);
		default:
			// A rule of a later version: the keys alone.
			return 0;
	}
}

/** Ticks of one round of a sway. */
export const swayRound = ({ seconds }: SwayRule): number => seconds * TICKS_PER_SECOND;

// --- loop ---

/**
 * The moment of the keys that a loop shows at `time`; before the first key it waits, as without a loop. Where
 * one round ends and the next begins the last key is what shows, so a key is always seen where it is.
 */
export function loopedTime({ keys, time, mirror }: { keys: readonly ScalarAnimationKey[]; time: number; mirror: boolean }): number {
	const first = keys[0]?.time ?? 0;
	const length = (keys[keys.length - 1]?.time ?? 0) - first;
	if (length <= 0 || time <= first + length) return time;
	const since = time - first;
	if (!mirror) return first + (since % length || length);
	const along = since % (2 * length);
	return first + (along <= length ? along : 2 * length - along);
}

// --- wiggle ---

/** The random point `index` of a seed, from -1 to 1. */
function pointOf(seed: number, index: number): number {
	let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(index + 0x3c6ef372, 0xc2b2ae35);
	h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
	h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
	return (((h ^ (h >>> 15)) >>> 0) / 0xffffffff) * 2 - 1;
}

/** Ticks between two random points. */
export const wiggleStep = ({ perSecond }: WiggleRule): number => TICKS_PER_SECOND / perSecond;

/** How far off the value is at `time`: a smooth line (Catmull-Rom) through the random points. */
function wiggleAt(rule: WiggleRule, time: number): number {
	const along = (time + (rule.shift ?? 0)) / wiggleStep(rule);
	const index = Math.floor(along);
	const t = along - index;
	const [before, from, to, after] = [-1, 0, 1, 2].map((by) => pointOf(rule.seed, index + by));
	const [leaves, arrives] = [(to - before) / 2, (after - from) / 2];
	const point = from + t * (leaves + t * (3 * (to - from) - 2 * leaves - arrives + t * (2 * (from - to) + leaves + arrives)));
	return point * rule.amount;
}

// --- spring ---

/** Swings until it rests, and how far each goes of the one before. */
const SWINGS = 4;
const NEXT_SWING = 0.45;
const FADE = -Math.log(NEXT_SWING);
/** How far the first swing would go without this, so that it goes exactly as far as asked. */
const FIRST_PEAK = (() => {
	const at = Math.atan(Math.PI / FADE);
	return Math.sin(at) * Math.exp((-FADE * at) / Math.PI);
})();

/** Ticks the spring needs to rest. */
export const springLength = ({ settle }: SpringRule): number => settle * TICKS_PER_SECOND;

/** The swing after an arrival, `along` from 0 to 1 of the time it needs: 1 at its first peak, 0 at both ends. */
function swingAt(along: number): number {
	const swings = along * SWINGS;
	return (Math.sin(Math.PI * swings) * Math.exp(-FADE * swings)) / FIRST_PEAK;
}

/** How far the value came when it stops at key `index`; 0 where it does not stop, but goes on the same way. */
export function arrivalAt(keys: readonly ScalarAnimationKey[], index: number): number {
	const key = keys[index];
	const previous = keys[index - 1];
	if (!key || !previous) return 0;
	const last = key.value - previous.value;
	const next = keys[index + 1];
	if (last === 0 || (next && key.segmentToNext !== "step" && (next.value - key.value) * last > 0)) return 0;
	// From where it set off: keys on the way there do not stop it.
	let from = index - 1;
	while (from > 0 && keys[from].segmentToNext !== "step" && keys[from - 1].segmentToNext !== "step" && (keys[from].value - keys[from - 1].value) * last > 0) from--;
	return key.value - keys[from].value;
}

function springAt(rule: SpringRule, keys: readonly ScalarAnimationKey[], time: number): number {
	const length = springLength(rule);
	let off = 0;
	for (let index = keys.length - 1; index > 0; index--) {
		const since = time - keys[index].time;
		if (since < 0) continue;
		if (since >= length) break;
		off += arrivalAt(keys, index) * swingAt(since / length);
	}
	return off * rule.past;
}
