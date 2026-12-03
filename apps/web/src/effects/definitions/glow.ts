import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";
import { buildGaussianBlurPasses } from "./blur";

export const GLOW_THRESHOLD_SHADER = "glow-threshold";
export const GLOW_COMPOSITE_SHADER = "glow-composite";

/** Radius is in pixels of a frame whose short side is 1080, so a 4K export looks like the preview. */
const REFERENCE_SHORT_SIDE = 1080;
/** At intensity 100 the blurred bright parts light the image twice over. */
const MAX_AMOUNT = 2;

function readNumber({ effectParams, key, fallback }: { effectParams: ParamValues; key: string; fallback: number }): number {
	const raw = effectParams[key];
	const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw));
	return Number.isFinite(value) ? value : fallback;
}

/**
 * A glow: keeps the parts brighter than the threshold (`glow_threshold.wgsl`), blurs them by the
 * radius, and lights the clip with them as a screen blend (`glow_composite.wgsl`). None at intensity 0.
 */
export function buildGlowPasses({ effectParams, width, height }: { effectParams: ParamValues; width: number; height: number }): EffectPass[] {
	const intensity = Math.min(100, readNumber({ effectParams, key: "intensity", fallback: 0 }));
	if (!(intensity > 0)) return [];
	const radius = Math.max(1, Math.min(100, readNumber({ effectParams, key: "radius", fallback: 15 })));
	const threshold = Math.max(0, Math.min(100, readNumber({ effectParams, key: "threshold", fallback: 60 })));
	const sigma = radius * (Math.min(width, height) / REFERENCE_SHORT_SIDE);
	return [
		{ shader: GLOW_THRESHOLD_SHADER, uniforms: { u_threshold: threshold / 100 } },
		...buildGaussianBlurPasses({ sigmaX: sigma, sigmaY: sigma }),
		{ shader: GLOW_COMPOSITE_SHADER, uniforms: { u_amount: (intensity / 100) * MAX_AMOUNT } },
	];
}

export const glowEffectDefinition: EffectDefinition = {
	type: "glow",
	name: "Glow",
	nameKey: "settings.glow",
	keywords: ["glow", "bloom", "light", "shine", "dreamy", "neon", "halo", "cahaya", "bersinar"],
	params: [
		{ key: "intensity", labelKey: "params.intensity", type: "number", default: 50, min: 0, max: 100, step: 1, slider: {} },
		{ key: "radius", labelKey: "params.radius", type: "number", default: 15, min: 1, max: 100, step: 1, slider: { max: 50 } },
		{ key: "threshold", labelKey: "params.glowThreshold", type: "number", default: 60, min: 0, max: 100, step: 1, slider: {} },
	],
	renderer: {
		// The blur's passes depend on the radius, so the glow is always built by `buildPasses`.
		passes: [],
		buildPasses: ({ effectParams, width, height }) => buildGlowPasses({ effectParams, width, height }),
	},
};
