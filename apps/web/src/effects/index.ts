import { generateUUID } from "@/utils/id";
import { buildDefaultParamValues } from "@/params/registry";
import { effectsRegistry } from "./registry";
import type { ParamValues } from "@/params";
import type { Effect, EffectDefinition, EffectPass } from "@/effects/types";
import type { ColorCube } from "@/effects/lut/cube";
import { VISUAL_ELEMENT_TYPES } from "@/timeline";

export { effectsRegistry } from "./registry";
export { registerDefaultEffects } from "./definitions";

export function resolveEffectPasses({
	definition,
	effectParams,
	width,
	height,
	time = 0,
	lut,
}: {
	definition: EffectDefinition;
	effectParams: ParamValues;
	width: number;
	height: number;
	/** Seconds since the clip or the adjustment layer started. */
	time?: number;
	/** The LUT the effect's `mediaId` setting names, once read. */
	lut?: ColorCube;
}): EffectPass[] {
	if (definition.renderer.buildPasses) {
		return definition.renderer.buildPasses({ effectParams, width, height, time, lut });
	}
	return definition.renderer.passes.map((pass) => ({
		shader: pass.shader,
		uniforms: pass.uniforms({ effectParams, width, height, time }),
	}));
}

export const EFFECT_TARGET_ELEMENT_TYPES = VISUAL_ELEMENT_TYPES;

/** The clips an effect of this type goes on. */
export const effectClipTypes = (effectType: string): readonly (typeof VISUAL_ELEMENT_TYPES)[number][] =>
	(effectsRegistry.has(effectType) ? effectsRegistry.get(effectType).clipTypes : undefined) ?? EFFECT_TARGET_ELEMENT_TYPES;

export const runsFirst = (effectType: string): boolean =>
	effectsRegistry.has(effectType) && effectsRegistry.get(effectType).runsFirst === true;

/** A clip's effects in the order they run: as listed, with those that run first (`runsFirst`) before the rest. The same list when it already is. */
export function inRunOrder<T extends Effect>(effects: readonly T[]): readonly T[] {
	const at = effects.findIndex((effect) => !runsFirst(effect.type));
	if (at < 0 || !effects.slice(at).some((effect) => runsFirst(effect.type))) return effects;
	return [...effects.filter((effect) => runsFirst(effect.type)), ...effects.filter((effect) => !runsFirst(effect.type))];
}

export function buildDefaultEffectInstance({
	effectType,
	id = generateUUID(),
	params: given,
}: {
	effectType: string;
	id?: string;
	/** Settings other than the defaults. */
	params?: ParamValues;
}): Effect {
	const definition = effectsRegistry.get(effectType);
	const params: ParamValues = { ...buildDefaultParamValues(definition.params), ...given };

	return {
		id,
		type: effectType,
		params,
		enabled: true,
	};
}
