import { expect, test } from "bun:test";
import { buildColorAdjustPasses, colorAdjustEffectDefinition } from "./color-adjust";

test("a color adjustment at 0 has no pass, so it changes nothing", () => {
	expect(buildColorAdjustPasses({})).toEqual([]);
	expect(buildColorAdjustPasses({ brightness: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0 })).toEqual([]);
});

test("each slider sets its uniform from -1 to 1", () => {
	expect(buildColorAdjustPasses({ brightness: 50, saturation: -100, temperature: 250, tint: "-20" })).toEqual([{
		shader: "color-adjust",
		uniforms: { u_brightness: 0.5, u_contrast: 0, u_saturation: -1, u_temperature: 1, u_tint: -0.2 },
	}]);
});

test("every slider starts at 0 and runs from -100 to 100", () => {
	expect(colorAdjustEffectDefinition.params.map((param) => [param.key, param.type === "number" && [param.default, param.min, param.max]])).toEqual([
		["brightness", [0, -100, 100]],
		["contrast", [0, -100, 100]],
		["saturation", [0, -100, 100]],
		["temperature", [0, -100, 100]],
		["tint", [0, -100, 100]],
	]);
});
