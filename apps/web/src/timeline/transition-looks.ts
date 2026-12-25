// A crossfade or slide goes on showing the clip before the cut, so it wears that clip's effects (a LUT,
// a color adjustment, a blur) and masks. Changing those on the clip afterwards changes them on it too.
import { buildEffectParamPath, parseEffectParamPath } from "@/animation/effect-param-channel";
import { buildMaskParamPath, parseMaskParamPath } from "@/animation/mask-param-channel";
import type { ElementAnimations } from "@/animation/types";
import { effectsAt } from "@/effects/at-time";
import type { Effect } from "@/effects/types";
import { masksAt } from "@/masks/at-time";
import type { Mask } from "@/masks/types";
import type { TimelineElement } from "@/timeline";

type Looks = Pick<TimelineElement, "animations"> & { effects?: Effect[]; masks?: Mask[] };
/** An effect or a mask. */
type Look = { id: string; params: object };
type Fields = Record<string, unknown>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const looksOf = (element: TimelineElement) => element as Looks;

/** The clip's effects and masks as they are at `at` of it. */
function looksAt(element: TimelineElement, at: number): { effects: Effect[]; masks: Mask[] } {
	const { effects = [], masks = [], animations } = looksOf(element);
	return { effects: effectsAt(effects, animations, at), masks: masksAt(masks, animations, at) ?? [] };
}

const untouched = (before: TimelineElement, clip: TimelineElement) =>
	looksOf(before).effects === looksOf(clip).effects && looksOf(before).masks === looksOf(clip).masks
	&& before.animations === clip.animations && before.duration === clip.duration;

/** Whether the clip's effects or masks at its end differ from those of `before` (the same clip before an edit). */
export function looksChanged({ before, clip, at }: { before: TimelineElement; clip: TimelineElement; at: (element: TimelineElement) => number }): boolean {
	return !untouched(before, clip) && !same(looksAt(before, at(before)), looksAt(clip, at(clip)));
}

/** `own` with the fields that differ between `was` and `now`, except those `own` has another value for (`free` says a field has none of its own). */
function changed(own: object, was: object, now: object, free: (key: string) => boolean): Fields {
	const next: Fields = { ...own };
	for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
		const [from, to] = [(was as Fields)[key], (now as Fields)[key]];
		if (same(from, to) || !(free(key) || same(next[key], from))) continue;
		if (to === undefined) delete next[key];
		else next[key] = to;
	}
	return next;
}

/**
 * The part's list after the clip's went from `was` to `now`: what the clip got or lost the part does too,
 * in the clip's order, and a setting that changed changes unless the part has its own. What only the part
 * has (the blur of a blur transition) stays, after the clip's.
 */
function followed<T extends Look>({ own, was, now, keyed }: { own: T[]; was: T[]; now: T[]; keyed: (id: string, key: string) => boolean }): T[] {
	if (same(was, now)) return own;
	const next = now.flatMap((look): T[] => {
		const mine = own.find(({ id }) => id === look.id);
		const before = was.find(({ id }) => id === look.id);
		// Taken off the part by hand: it stays off.
		if (!mine) return before ? [] : [look];
		if (!before) return [mine];
		const { params, ...rest } = mine;
		const { params: paramsWas, ...restWas } = before;
		const { params: paramsNow, ...restNow } = look;
		return [{ ...changed(rest, restWas, restNow, () => false), params: changed(params, paramsWas, paramsNow, (key) => keyed(look.id, key)) } as unknown as T];
	});
	const clips = new Set([...was, ...now].map(({ id }) => id));
	return [...next, ...own.filter(({ id }) => !clips.has(id))];
}

/**
 * The effects and masks `part` gets as the clip it goes on showing went from `before` to `clip`, with its
 * keyframes without those of effects and masks that went. A list the same edit changed on the part itself
 * (`partBefore` is the part before it) stays as the edit set it. Empty when nothing changes.
 */
export function looksFollowed({ part, partBefore, before, clip, animations, at }: {
	part: TimelineElement; partBefore: TimelineElement; before: TimelineElement; clip: TimelineElement;
	/** The part's keyframes, as far as the edit has them. */
	animations: ElementAnimations | undefined;
	/** The moment of a clip that counts as its end. */
	at: (element: TimelineElement) => number;
}): Looks {
	if (!looksChanged({ before, clip, at })) return {};
	const [was, now, own] = [looksAt(before, at(before)), looksAt(clip, at(clip)), looksOf(part)];
	// The part holds what a keyframed setting was on the clip's last frame, not a value of its own.
	const keyed = (path: string) => before.animations?.[path] !== undefined;
	const next: Looks = {};
	if (same(own.effects, looksOf(partBefore).effects)) {
		const effects = followed({ own: own.effects ?? [], was: was.effects, now: now.effects, keyed: (effectId, paramKey) => keyed(buildEffectParamPath({ effectId, paramKey })) });
		if (!same(effects, own.effects ?? [])) next.effects = effects;
	}
	if (same(own.masks, looksOf(partBefore).masks)) {
		const masks = followed({ own: own.masks ?? [], was: was.masks, now: now.masks, keyed: (maskId, paramKey) => keyed(buildMaskParamPath({ maskId, paramKey })) });
		if (!same(masks, own.masks ?? [])) next.masks = masks;
	}
	const gone = (list: Look[] | undefined, left: Look[] | undefined) => new Set(left ? (list ?? []).filter(({ id }) => !left.some((look) => look.id === id)).map(({ id }) => id) : []);
	const [effectsGone, masksGone] = [gone(own.effects, next.effects), gone(own.masks, next.masks)];
	if (animations && (effectsGone.size > 0 || masksGone.size > 0)) {
		const kept = Object.entries(animations).filter(([propertyPath]) =>
			!effectsGone.has(parseEffectParamPath({ propertyPath })?.effectId ?? "") && !masksGone.has(parseMaskParamPath({ propertyPath })?.maskId ?? ""));
		if (kept.length < Object.keys(animations).length) next.animations = Object.fromEntries(kept);
	}
	return next;
}
