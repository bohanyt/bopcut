import { expect, test } from "bun:test";
import { resolveEffectPasses } from "@/effects";
import { buildGlowPasses } from "./glow";
import { buildGrainPasses, grainEffectDefinition } from "./grain";
import { buildSharpenPasses, sharpenEffectDefinition } from "./sharpen";

const fullHd = { width: 1920, height: 1080 };

test("sharpen and grain at intensity 0 have no pass, so they change nothing", () => {
	expect(buildSharpenPasses({ effectParams: { intensity: 0, radius: 1 }, ...fullHd })).toEqual([]);
	expect(buildGrainPasses({ effectParams: { intensity: 0 }, ...fullHd, time: 1 })).toEqual([]);
});

test("sharpen: intensity 100 adds the detail twice, and the radius follows the frame's short side", () => {
	expect(buildSharpenPasses({ effectParams: { intensity: 100, radius: 1.5 }, ...fullHd })).toEqual([{ shader: "sharpen", uniforms: { u_amount: 2, u_sigma: 1.5 } }]);
	// A vertical 4K frame: twice the pixels across the short side, twice the radius.
	expect(buildSharpenPasses({ effectParams: { intensity: 25, radius: 1.5 }, width: 2160, height: 3840 })[0]?.uniforms).toEqual({ u_amount: 0.5, u_sigma: 3 });
});

test("grain changes 24 times a second and is the same for the same moment", () => {
	const at = (time: number) => buildGrainPasses({ effectParams: { intensity: 40, size: 2 }, ...fullHd, time })[0]?.uniforms;
	expect(at(0)).toEqual({ u_amount: 0.4, u_size: 2, u_seed: 0, u_color: 0 });
	expect(at(1 / 48)?.u_seed).toBe(0);
	expect(at(1 / 24 + 0.001)?.u_seed).toBe(1);
	expect(at(2.5)).toEqual(at(2.5));
	expect(buildGrainPasses({ effectParams: { intensity: 40, colored: true }, ...fullHd, time: 0 })[0]?.uniforms.u_color).toBe(1);
});

test("the effect's time reaches its passes", () => {
	const passes = resolveEffectPasses({ definition: grainEffectDefinition, effectParams: { intensity: 50 }, ...fullHd, time: 10 });
	expect(passes[0]?.uniforms.u_seed).toBe(240);
	expect(resolveEffectPasses({ definition: sharpenEffectDefinition, effectParams: { intensity: 50, radius: 1 }, ...fullHd })).toHaveLength(1);
});

test("glow keeps the bright parts, blurs them by the radius and lights the image with them", () => {
	expect(buildGlowPasses({ effectParams: { intensity: 0 }, ...fullHd })).toEqual([]);
	const passes = buildGlowPasses({ effectParams: { intensity: 50, radius: 15, threshold: 60 }, ...fullHd });
	expect(passes[0]).toEqual({ shader: "glow-threshold", uniforms: { u_threshold: 0.6 } });
	expect(passes.at(-1)).toEqual({ shader: "glow-composite", uniforms: { u_amount: 1 } });
	const blurs = passes.slice(1, -1);
	expect(blurs.map((pass) => pass.shader)).toEqual(["gaussian-blur", "gaussian-blur"]);
	expect(blurs.map((pass) => pass.uniforms.u_sigma)).toEqual([15, 15]);
	// A vertical 4K frame: twice the pixels across the short side, twice the radius.
	const vertical4k = buildGlowPasses({ effectParams: { intensity: 100, radius: 15, threshold: 0 }, width: 2160, height: 3840 });
	expect(vertical4k[1]?.uniforms.u_sigma).toBe(30);
	expect(vertical4k.at(-1)?.uniforms.u_amount).toBe(2);
	expect(vertical4k[0]?.uniforms.u_threshold).toBe(0);
});
