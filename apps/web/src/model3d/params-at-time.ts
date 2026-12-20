import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";
import { model3dParams, type ElementParamDefinition } from "@/params/registry";
import { modelPartParam } from "./parts";

/** A model clip's params at a moment of it: its 3D settings (or those of `definitions`), its parts and the hands that hold one (`part.<node>.<channel>`, `hold.<hand>.<channel>`), keyframes applied. */
export function modelParamsAt({ params, animations, localTime, definitions = model3dParams }: {
	params: ParamValues; animations?: ElementAnimations; localTime: number; definitions?: readonly ElementParamDefinition[];
}): ParamValues {
	const out: ParamValues = { ...params };
	for (const definition of definitions) {
		out[definition.key] = resolveAnimationPathValueAtTime({ animations, propertyPath: definition.key, localTime, fallbackValue: out[definition.key] ?? definition.default });
	}
	// Parts moved on their own, set on the clip or only keyframed.
	for (const key of new Set([...Object.keys(out), ...Object.keys(animations ?? {})])) {
		const definition = modelPartParam(key);
		if (!definition || definition.keyframable === false) continue;
		out[key] = resolveAnimationPathValueAtTime({ animations, propertyPath: key, localTime, fallbackValue: out[key] ?? definition.default });
	}
	return out;
}
