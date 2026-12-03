import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";

export const GRAIN_SHADER = "grain";

/** Grain size is in pixels of a frame whose short side is 1080, so a 4K export looks like the preview. */
const REFERENCE_SHORT_SIDE = 1080;
/** New grain 24 times a second, as on film; the same frame always gets the same grain. */
const GRAIN_FRAMES_PER_SECOND = 24;

function readNumber({ effectParams, key, fallback }: { effectParams: ParamValues; key: string; fallback: number }): number {
	const raw = effectParams[key];
	const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw));
	return Number.isFinite(value) ? value : fallback;
}

/** One pass of `grain.wgsl`, or none at intensity 0. `time` is seconds since the clip or layer started. */
export function buildGrainPasses({ effectParams, width, height, time }: { effectParams: ParamValues; width: number; height: number; time: number }): EffectPass[] {
	const intensity = Math.min(100, readNumber({ effectParams, key: "intensity", fallback: 0 }));
	if (!(intensity > 0)) return [];
	const size = Math.max(0.5, Math.min(10, readNumber({ effectParams, key: "size", fallback: 1.5 })));
	return [{
		shader: GRAIN_SHADER,
		uniforms: {
			u_amount: intensity / 100,
			u_size: size * (Math.min(width, height) / REFERENCE_SHORT_SIDE),
			u_seed: Math.floor(Math.max(0, time) * GRAIN_FRAMES_PER_SECOND) % 65536,
			u_color: effectParams.colored === true ? 1 : 0,
		},
	}];
}

export const grainEffectDefinition: EffectDefinition = {
	type: "grain",
	name: "Grain",
	nameKey: "settings.grain",
	keywords: ["grain", "film", "noise", "vintage", "texture", "analog", "butiran"],
	params: [
		{ key: "intensity", labelKey: "params.intensity", type: "number", default: 30, min: 0, max: 100, step: 1, slider: {} },
		{ key: "size", labelKey: "params.grainSize", type: "number", default: 1.5, min: 0.5, max: 10, step: 0.1, slider: { max: 5 } },
		{ key: "colored", labelKey: "params.colorGrain", type: "boolean", default: false, keyframable: false },
	],
	renderer: {
		passes: [{
			shader: GRAIN_SHADER,
			uniforms: ({ effectParams, width, height, time }) => buildGrainPasses({ effectParams, width, height, time })[0]?.uniforms ?? { u_amount: 0, u_size: 1, u_seed: 0, u_color: 0 },
		}],
		buildPasses: ({ effectParams, width, height, time }) => buildGrainPasses({ effectParams, width, height, time }),
	},
};
