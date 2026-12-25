import { atRest, resolveAnimationPathValueAtTime } from "@/animation";
import { capped, limitsOfParam } from "@/animation/limits";
import { mapKeyValues } from "@/animation/map-key-values";
import type { ElementAnimations } from "@/animation/types";
import type { ParamDefinition } from "@/params";
import { shiftAllKeys } from "@/preview/transform-gesture";

/**
 * A number with keyframes, changed while the playhead is outside its clip: a keyframe there would not show and
 * its plain value never does, so every key moves until the field reads `value`, each within the setting's range.
 * `animations` are those before the change: a drag passes the same ones each step, so a key held at the end of
 * the range comes back when the drag does.
 */
export function keysMovedTo({ animations, propertyPath, param, localTime, value }: {
	animations: ElementAnimations | undefined;
	propertyPath: string;
	param: ParamDefinition;
	localTime: number;
	value: number;
}): ElementAnimations | undefined {
	const from = Number(resolveAnimationPathValueAtTime({ animations: atRest(animations), propertyPath, localTime, fallbackValue: 0 }));
	if (!Number.isFinite(value) || !Number.isFinite(from)) return animations;
	if (propertyPath.startsWith("transform.scale")) return shiftAllKeys({ animations, propertyPath, from, to: value });
	const limits = limitsOfParam(param) ?? {};
	return mapKeyValues({ animations, propertyPath, map: (key) => capped(key + (value - from), limits) });
}
