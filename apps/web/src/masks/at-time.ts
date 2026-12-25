// A mask over time: its settings at a moment of the clip, and a change to them, written to the mask or,
// where a setting has keyframes, to those.
import { limitsOfParam } from "@/animation/limits";
import { buildMaskParamPath, parseMaskParamPath } from "@/animation/mask-param-channel";
import { upsertPathKeyframe } from "@/animation/keyframes";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import { hasKeyframesForPath } from "@/animation/keyframe-query";
import { atRest, getRule, keyTime } from "@/animation/rule-edits";
import type { ElementAnimations } from "@/animation/types";
import { getMaskDefinition, registerDefaultMasks } from "@/masks";
import { pathAboutCenter } from "@/masks/freeform/path";
import type { FreeformPathMaskParams, Mask, MaskType } from "@/masks/types";
import { coerceParamValue, getParamChannelLayout, type ParamDefinition, type ParamValue } from "@/params";
import type { ElementBounds } from "@/preview/element-bounds";
import type { MediaTime } from "@/wasm";

/** Finer than a person's typed steps, so that a key set by dragging is where the handle was let go. */
const FINE_STEPS = 1000;
/** Keys can turn a mask more than once round, either way. */
const MOST_TURNS = 10;

const keyParams = new Map<MaskType, ParamDefinition[]>();

/**
 * The settings of a mask that can have keyframes, with their range as they are stored: the definitions'
 * own are written for the fields, which show some of them in percent.
 */
export function maskKeyParams(type: MaskType): ParamDefinition[] {
	let params = keyParams.get(type);
	if (!params) {
		registerDefaultMasks();
		const { features, params: all } = getMaskDefinition(type);
		// Settings every box stores, though this shape is not drawn with them.
		const unused = new Set([...(features.sizeMode === "uniform" ? [] : ["scale"]), ...(features.sizeMode === "height-only" ? ["width"] : [])]);
		params = all.filter(({ key }) => !unused.has(key)).flatMap((param): ParamDefinition[] => {
			if (param.type === "color") return [param];
			if (param.type !== "number") return [];
			const { displayMultiplier: shown = 1, slider: _slider, min, max, step, ...rest } = param;
			const turns = param.key === "rotation";
			// A box can open from nothing, though one that stays has some size.
			const opens = param.key === "width" || param.key === "height";
			return [{
				...rest,
				min: turns ? -360 * MOST_TURNS : opens ? 0 : min / shown,
				...(max !== undefined && { max: turns ? 360 * MOST_TURNS : max / shown }),
				step: step / shown / FINE_STEPS,
			}];
		});
		keyParams.set(type, params);
	}
	return params;
}

/** The keyframed settings of one mask, by the setting's name. */
function keyedSettings(maskId: string, animations: ElementAnimations | undefined): string[] {
	return Object.keys(animations ?? {}).flatMap((propertyPath) => {
		const target = animations?.[propertyPath] && parseMaskParamPath({ propertyPath });
		return target && target.maskId === maskId ? [target.paramKey] : [];
	});
}

export const isMaskKeyed = (mask: Pick<Mask, "id">, animations: ElementAnimations | undefined): boolean => keyedSettings(mask.id, animations).length > 0;

/** The mask as it is at `localTime` of its clip. One without keyframes comes back as it is. */
export function maskAt<T extends Mask>(mask: T, animations: ElementAnimations | undefined, localTime: number): T {
	const keyed = keyedSettings(mask.id, animations);
	if (keyed.length === 0) return mask;
	const params: Record<string, unknown> = { ...mask.params };
	for (const paramKey of keyed) {
		const value = params[paramKey];
		if (typeof value !== "number" && typeof value !== "string") continue;
		params[paramKey] = resolveAnimationPathValueAtTime({
			animations, propertyPath: buildMaskParamPath({ maskId: mask.id, paramKey }), localTime: Math.max(0, localTime), fallbackValue: value,
			limits: limitsOfParam(maskKeyParams(mask.type).find(({ key }) => key === paramKey)),
		});
	}
	return { ...mask, params } as T;
}

/** The masks of a clip as they are at `localTime` of it; the same list where none has keyframes. */
export function masksAt(masks: Mask[] | undefined, animations: ElementAnimations | undefined, localTime: number): Mask[] | undefined {
	if (!masks?.some((mask) => isMaskKeyed(mask, animations))) return masks;
	return masks.map((mask) => maskAt(mask, animations, localTime));
}

/** A clip's keyframes without those of masks it does not have (any more). */
export function keysOfMasks(animations: ElementAnimations | undefined, masks: readonly Pick<Mask, "id">[]): ElementAnimations | undefined {
	if (!animations) return animations;
	const entries = Object.entries(animations);
	const kept = entries.filter(([propertyPath]) => {
		const target = parseMaskParamPath({ propertyPath });
		return !target || masks.some(({ id }) => id === target.maskId);
	});
	return kept.length === entries.length ? animations : Object.fromEntries(kept);
}

/** The angle nearest to `near` that looks the same: a drag past the top of a keyed turn goes on, not back round. */
const nearestTurn = (angle: number, near: number): number => angle + 360 * Math.round((near - angle) / 360);

/**
 * The update of a clip whose mask went from `from`, as it is at `localTime`, to `to`: a setting with
 * keyframes gets one there, the others change on the mask as it is stored. `bounds` is where the clip is
 * then: a freeform shape whose points changed keeps the middle its keyframes move. What a wiggle, a sway or
 * a spring adds at that moment stays out of what is written, or it would come on top once more.
 */
export function maskPatch({ masks, animations, maskId, from, to: wanted, localTime, bounds }: {
	masks: readonly Mask[]; animations: ElementAnimations | undefined; maskId: string; from: object; to: object; localTime: MediaTime; bounds: ElementBounds;
}): { masks?: Mask[]; animations?: ElementAnimations } {
	const stored = masks.find(({ id }) => id === maskId);
	if (!stored) return {};
	const pathOf = (paramKey: string) => buildMaskParamPath({ maskId, paramKey });
	// One that only moves by itself has no keyframe to change: its own value does.
	const keyed = new Set(keyedSettings(maskId, animations).filter((paramKey) =>
		hasKeyframesForPath({ animations, propertyPath: pathOf(paramKey) }) || !getRule({ animations, propertyPath: pathOf(paramKey) })));
	const [shown, resting] = [animations, atRest(animations)].map((each) => maskAt(stored, each, localTime).params as unknown as Record<string, unknown>);
	const withoutRule = (paramKey: string, value: unknown) => {
		const [moved, rest] = [shown[paramKey], resting[paramKey]];
		return typeof value === "number" && typeof moved === "number" && typeof rest === "number" ? value - (moved - rest) : value;
	};
	let to = wanted;
	if (stored.type === "freeform" && (keyed.has("centerX") || keyed.has("centerY"))) {
		const [was, is] = [from, wanted] as FreeformPathMaskParams[];
		if (is.path !== was.path) {
			const { centerX, centerY } = was;
			to = { ...is, centerX, centerY, path: pathAboutCenter({ points: is.path, from: is, to: { centerX, centerY }, rotation: is.rotation, scale: is.scale, bounds }) };
		}
	}
	const definitions = maskKeyParams(stored.type);
	const changed: Record<string, unknown> = {};
	let keys = animations;
	for (const [paramKey, value] of Object.entries(to)) {
		const before = (from as Record<string, unknown>)[paramKey];
		if (value === before || (typeof value === "number" && typeof before === "number" && Math.abs(value - before) < 1e-9)) continue;
		const param = keyed.has(paramKey) ? definitions.find(({ key }) => key === paramKey) : undefined;
		if (!param) {
			changed[paramKey] = withoutRule(paramKey, value);
			continue;
		}
		const propertyPath = pathOf(paramKey);
		keys = upsertPathKeyframe({
			animations: keys, propertyPath, time: keyTime({ animations: keys, propertyPath, time: localTime }),
			value: withoutRule(paramKey, paramKey === "rotation" && typeof value === "number" && typeof before === "number" ? nearestTurn(value, before) : value) as ParamValue,
			channelLayout: getParamChannelLayout({ param }), coerceValue: ({ value }) => coerceParamValue({ param, value }),
		});
	}
	return {
		...(Object.keys(changed).length > 0 && { masks: masks.map((mask) => (mask === stored ? { ...mask, params: { ...mask.params, ...changed } } as Mask : mask)) }),
		...(keys !== animations && { animations: keys }),
	};
}
