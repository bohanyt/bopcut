import { describe, expect, test } from "bun:test";
import { BACKGROUND_BLUR_INTENSITY_PRESETS, blurPreviewDimensions } from "./blur";
import { resolveEffectPasses } from "@/effects";
import { blurEffectDefinition } from "@/effects/definitions/blur";

const sigmas = (passes: ReturnType<typeof resolveEffectPasses>) => passes.map((pass) => (pass.uniforms as { u_sigma: number }).u_sigma);

describe("blur preset thumbnails", () => {
	const size = 160;
	const dimensions = blurPreviewDimensions(size);

	test("are planned for a 16:9 frame at the thumbnail's width", () => {
		expect(dimensions).toEqual({ width: 160, height: 90 });
	});

	test("every preset takes two passes, the same in both directions, as the real blur shrunk down", () => {
		for (const { value } of BACKGROUND_BLUR_INTENSITY_PRESETS) {
			const passes = resolveEffectPasses({ definition: blurEffectDefinition, effectParams: { intensity: value }, ...dimensions });
			expect(passes).toHaveLength(2);
			const [x, y] = sigmas(passes);
			expect(x).toBeCloseTo(y, 1);
			// 1920×1080 output scaled to 160 px wide: the sigma scales with it.
			const full = resolveEffectPasses({ definition: blurEffectDefinition, effectParams: { intensity: value }, width: 1920, height: 1080 });
			// Each iteration's sigma is the total over √iterations, so the horizontal passes add up to the total.
			const fullSigma = Math.hypot(...sigmas(full).filter((_, i) => i % 2 === 0));
			expect(x).toBeCloseTo((fullSigma * size) / 1920, 1);
		}
	});

	test("the heavy preset planned for 1920×1080 would have taken 14 passes", () => {
		const passes = resolveEffectPasses({ definition: blurEffectDefinition, effectParams: { intensity: 500 }, width: 1920, height: 1080 });
		expect(passes).toHaveLength(14);
	});
});
