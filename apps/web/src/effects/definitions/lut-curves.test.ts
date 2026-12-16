import { expect, test } from "bun:test";
import { buildDefaultEffectInstance, effectsRegistry, registerDefaultEffects, resolveEffectPasses } from "@/effects";
import { parseCube } from "@/effects/lut/cube";
import { sampleLut } from "@/effects/lut/sample";
import { buildCurvesPasses, curvesEffectDefinition } from "./curves";
import { buildLutPasses, lutEffectDefinition, lutTable } from "./lut";

const size = { width: 1920, height: 1080 };
const cube3d = parseCube(`LUT_3D_SIZE 2\nDOMAIN_MAX 1 1 2\n${"0.5 0.25 1\n".repeat(8)}`);
const cube1d = parseCube(`LUT_1D_SIZE 300\n${Array.from({ length: 300 }, (_, index) => `${index / 299} 0 1`).join("\n")}`);

test("both are effects anyone can add, and change nothing as they come", () => {
	registerDefaultEffects();
	for (const type of ["lut", "curves"]) {
		const effect = buildDefaultEffectInstance({ effectType: type });
		expect(resolveEffectPasses({ definition: effectsRegistry.get(type), effectParams: effect.params, ...size })).toEqual([]);
	}
});

test("a LUT is one pass at its strength; none without a LUT or at 0%", () => {
	const pass = (strength: number) => buildLutPasses({ effectParams: { mediaId: "look", strength }, lut: cube3d });
	expect(pass(60)).toEqual([{
		shader: "lut-3d",
		uniforms: { u_strength: 0.6, u_start_red: 0, u_start_green: 0, u_start_blue: 0, u_end_red: 1, u_end_green: 1, u_end_blue: 2 },
		table: lutTable(cube3d),
	}]);
	expect(pass(0)).toEqual([]);
	expect(buildLutPasses({ effectParams: { mediaId: "gone", strength: 100 } })).toEqual([]);
	expect(resolveEffectPasses({ definition: lutEffectDefinition, effectParams: { mediaId: "look", strength: 100 }, ...size, lut: cube3d })).toHaveLength(1);
});

test("the table of a LUT is made once, and a long 1D one is laid out in rows the GPU can hold", () => {
	expect(lutTable(cube3d)).toMatchObject({ width: 2, height: 2, depth: 2 });
	expect(lutTable(cube3d)).toBe(lutTable(cube3d));
	const rows = lutTable(cube1d);
	expect(rows).toMatchObject({ width: 256, height: 2, depth: 1 });
	expect(rows.values).toHaveLength(256 * 2 * 4);
	expect(rows.values[299 * 4]).toBe(1);
	expect(rows.id).not.toBe(lutTable(cube3d).id);
	expect(buildLutPasses({ effectParams: { strength: 100 }, lut: cube1d })[0]).toMatchObject({ shader: "lut-1d", uniforms: { u_steps: 300 } });
});

test("curves are one pass, whichever of them is bent", () => {
	const [pass, ...more] = buildCurvesPasses({ master: "0/0 0.5/0.6 1/1" });
	expect(more).toEqual([]);
	expect(pass).toMatchObject({ shader: "lut-1d", uniforms: { u_strength: 1, u_steps: 256 }, table: { width: 256, height: 1, depth: 1 } });
	expect(resolveEffectPasses({ definition: curvesEffectDefinition, effectParams: { master: "0/0 1/1", blue: "0/0.1 1/1" }, ...size })).toHaveLength(1);
});

test("the sample look on the LUT's card is a whole cube with colors a picture can have", () => {
	const { steps, values } = sampleLut();
	expect(values).toHaveLength(steps ** 3 * 4);
	expect(values.every((value) => value >= 0 && value <= 1)).toBe(true);
});
