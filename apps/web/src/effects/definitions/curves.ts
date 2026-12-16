import type { EffectDefinition, EffectPass } from "@/effects/types";
import { curvesTable, STRAIGHT_CURVE } from "@/effects/curves/curve";
import { LUT_1D_SHADER } from "@/effects/table";
import type { ParamValues } from "@/params";

export const CURVES_EFFECT = "curves";

/** The curves: one for red, green and blue together, and one for each. */
export const CURVE_PARAMS = [
	{ key: "master", labelKey: "params.curveMaster" },
	{ key: "red", labelKey: "params.curveRed" },
	{ key: "green", labelKey: "params.curveGreen" },
	{ key: "blue", labelKey: "params.curveBlue" },
] as const;

/** One pass through the table the four curves make; none while they are all straight. */
export function buildCurvesPasses(effectParams: ParamValues): EffectPass[] {
	const table = curvesTable({ master: effectParams.master, red: effectParams.red, green: effectParams.green, blue: effectParams.blue });
	if (!table) return [];
	return [{
		shader: LUT_1D_SHADER,
		uniforms: {
			u_strength: 1, u_start_red: 0, u_start_green: 0, u_start_blue: 0, u_end_red: 1, u_end_green: 1, u_end_blue: 1,
			u_steps: table.width,
		},
		table,
	}];
}

export const curvesEffectDefinition: EffectDefinition = {
	type: CURVES_EFFECT,
	name: "Curves",
	nameKey: "settings.curves",
	keywords: ["curves", "curve", "tone", "contrast", "color", "colour", "grade", "rgb", "kurva", "warna"],
	params: CURVE_PARAMS.map(({ key, labelKey }) => ({ key, labelKey, type: "curve" as const, default: STRAIGHT_CURVE, keyframable: false as const })),
	renderer: { passes: [], buildPasses: ({ effectParams }) => buildCurvesPasses(effectParams) },
};
