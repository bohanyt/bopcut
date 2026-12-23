import { effectsRegistry } from "../registry";
import { blurEffectDefinition } from "./blur";
import { colorAdjustEffectDefinition } from "./color-adjust";
import { curvesEffectDefinition } from "./curves";
import { glowEffectDefinition } from "./glow";
import { grainEffectDefinition } from "./grain";
import { greenScreenEffectDefinition } from "./green-screen";
import { blackWhiteEffectDefinition, mirrorEffectDefinition, oldFilmEffectDefinition, pixelateEffectDefinition, rgbSplitEffectDefinition, vignetteEffectDefinition, zoomEffectDefinition } from "./looks";
import { lutEffectDefinition } from "./lut";
import { outlineEffectDefinition } from "./outline";
import { sharpenEffectDefinition } from "./sharpen";

const defaultEffects = [
	blurEffectDefinition,
	colorAdjustEffectDefinition,
	curvesEffectDefinition,
	lutEffectDefinition,
	sharpenEffectDefinition,
	grainEffectDefinition,
	glowEffectDefinition,
	zoomEffectDefinition,
	vignetteEffectDefinition,
	blackWhiteEffectDefinition,
	oldFilmEffectDefinition,
	rgbSplitEffectDefinition,
	pixelateEffectDefinition,
	mirrorEffectDefinition,
	greenScreenEffectDefinition,
	outlineEffectDefinition,
];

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
