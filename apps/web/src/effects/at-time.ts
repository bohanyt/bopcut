// A clip's effects as they are at a moment of it.
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import type { ElementAnimations } from "@/animation/types";
import type { Effect } from "./types";
import { effectsRegistry } from "./registry";

/** A clip's effects with their settings as they are at `localTime` of it. */
export const effectsAt = <T extends Effect>(effects: readonly T[], animations: ElementAnimations | undefined, localTime: number): T[] =>
	effects.map((effect) => ({
		...effect,
		params: resolveEffectParamsAtTime({ effectId: effect.id, params: effect.params, definitions: effectsRegistry.has(effect.type) ? effectsRegistry.get(effect.type).params : [], animations, localTime }),
	}));
