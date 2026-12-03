import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";

export const COLOR_ADJUST_SHADER = "color-adjust";

/** The sliders, -100 to 100 with 0 changing nothing, and the shader uniform each one sets (-1 to 1). */
const ADJUSTMENTS = [
	{ key: "brightness", labelKey: "params.brightness", uniform: "u_brightness" },
	{ key: "contrast", labelKey: "params.contrast", uniform: "u_contrast" },
	{ key: "saturation", labelKey: "params.saturation", uniform: "u_saturation" },
	{ key: "temperature", labelKey: "params.temperature", uniform: "u_temperature" },
	{ key: "tint", labelKey: "params.tint", uniform: "u_tint" },
] as const;

function amount(effectParams: ParamValues, key: string): number {
	const raw = effectParams[key];
	const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw));
	return Number.isFinite(value) ? Math.max(-1, Math.min(1, value / 100)) : 0;
}

/** One pass of `color_adjust.wgsl`, or none while every slider is at 0. */
export function buildColorAdjustPasses(effectParams: ParamValues): EffectPass[] {
	const uniforms = Object.fromEntries(ADJUSTMENTS.map(({ key, uniform }) => [uniform, amount(effectParams, key)]));
	if (Object.values(uniforms).every((value) => value === 0)) return [];
	return [{ shader: COLOR_ADJUST_SHADER, uniforms }];
}

export const colorAdjustEffectDefinition: EffectDefinition = {
	type: "color-adjust",
	name: "Color adjust",
	nameKey: "settings.colorAdjust",
	keywords: ["color", "colour", "adjust", "grade", "brightness", "contrast", "saturation", "temperature", "warm", "cool", "tint", "warna"],
	params: ADJUSTMENTS.map(({ key, labelKey }) => ({
		key,
		labelKey,
		type: "number" as const,
		default: 0,
		min: -100,
		max: 100,
		step: 1,
		slider: { detent: 0 },
	})),
	renderer: {
		passes: [{
			shader: COLOR_ADJUST_SHADER,
			uniforms: ({ effectParams }) => Object.fromEntries(ADJUSTMENTS.map(({ key, uniform }) => [uniform, amount(effectParams, key)])),
		}],
		buildPasses: ({ effectParams }) => buildColorAdjustPasses(effectParams),
	},
};
