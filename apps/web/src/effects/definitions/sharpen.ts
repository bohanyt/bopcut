import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";

export const SHARPEN_SHADER = "sharpen";

/** Radius is in pixels of a frame whose short side is 1080, so a 4K export looks like the preview. */
const REFERENCE_SHORT_SIDE = 1080;
/** At intensity 100 the detail is added twice more (an unsharp mask of 200%). */
const MAX_AMOUNT = 2;

function readNumber({ effectParams, key, fallback }: { effectParams: ParamValues; key: string; fallback: number }): number {
	const raw = effectParams[key];
	const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw));
	return Number.isFinite(value) ? value : fallback;
}

/** One pass of `sharpen.wgsl`, or none at intensity 0. */
export function buildSharpenPasses({ effectParams, width, height }: { effectParams: ParamValues; width: number; height: number }): EffectPass[] {
	const intensity = Math.min(100, readNumber({ effectParams, key: "intensity", fallback: 0 }));
	const radius = Math.min(10, readNumber({ effectParams, key: "radius", fallback: 1 }));
	if (!(intensity > 0) || !(radius > 0)) return [];
	return [{
		shader: SHARPEN_SHADER,
		uniforms: {
			u_amount: (intensity / 100) * MAX_AMOUNT,
			u_sigma: radius * (Math.min(width, height) / REFERENCE_SHORT_SIDE),
		},
	}];
}

export const sharpenEffectDefinition: EffectDefinition = {
	type: "sharpen",
	name: "Sharpen",
	nameKey: "settings.sharpen",
	keywords: ["sharpen", "sharp", "clarity", "detail", "crisp", "8k", "4k", "hd", "tajam"],
	params: [
		{ key: "intensity", labelKey: "params.intensity", type: "number", default: 50, min: 0, max: 100, step: 1, slider: {} },
		{ key: "radius", labelKey: "params.radius", type: "number", default: 1, min: 0.5, max: 5, step: 0.1, slider: {} },
	],
	renderer: {
		passes: [{
			shader: SHARPEN_SHADER,
			uniforms: ({ effectParams, width, height }) => buildSharpenPasses({ effectParams, width, height })[0]?.uniforms ?? { u_amount: 0, u_sigma: 1 },
		}],
		buildPasses: ({ effectParams, width, height }) => buildSharpenPasses({ effectParams, width, height }),
	},
};
