import { effectsRegistry } from "../registry";
import { blurEffectDefinition } from "./blur";
import { colorAdjustEffectDefinition } from "./color-adjust";
import { grainEffectDefinition } from "./grain";
import { sharpenEffectDefinition } from "./sharpen";

const defaultEffects = [blurEffectDefinition, colorAdjustEffectDefinition, sharpenEffectDefinition, grainEffectDefinition];

export function registerDefaultEffects(): void {
	for (const definition of defaultEffects) {
		if (effectsRegistry.has(definition.type)) {
			continue;
		}
		effectsRegistry.register({
			key: definition.type,
			definition,
		});
	}
}
