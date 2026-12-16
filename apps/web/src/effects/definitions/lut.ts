import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ColorCube } from "@/effects/lut/cube";
import { type EffectTable, LUT_1D_SHADER, LUT_3D_SHADER } from "@/effects/table";
import type { ParamValues } from "@/params";

export const LUT_EFFECT = "lut";

/** The longest row a 3D texture can have on every device. */
const ROW = 256;
const tables = new WeakMap<ColorCube, EffectTable>();
let nextTable = 1;

/** The LUT's colors as the GPU takes them, made once for each LUT that was read. */
export function lutTable(cube: ColorCube): EffectTable {
	let table = tables.get(cube);
	if (!table) {
		const id = `lut:${nextTable++}`;
		const { kind, steps, values } = cube;
		if (kind === "3d") table = { id, width: steps, height: steps, depth: steps, values };
		else {
			const width = Math.min(steps, ROW), height = Math.ceil(steps / width);
			const rows = new Float32Array(width * height * 4);
			rows.set(values);
			table = { id, width, height, depth: 1, values: rows };
		}
		tables.set(cube, table);
	}
	return table;
}

/** One pass that looks every color up in the LUT; none while no LUT is chosen or its strength is 0. */
export function buildLutPasses({ effectParams, lut }: { effectParams: ParamValues; lut?: ColorCube }): EffectPass[] {
	const strength = Math.max(0, Math.min(1, Number(effectParams.strength) / 100));
	if (!lut || !(strength > 0)) return [];
	return [{
		shader: lut.kind === "3d" ? LUT_3D_SHADER : LUT_1D_SHADER,
		uniforms: {
			u_strength: strength,
			u_start_red: lut.start[0], u_start_green: lut.start[1], u_start_blue: lut.start[2],
			u_end_red: lut.end[0], u_end_green: lut.end[1], u_end_blue: lut.end[2],
			...(lut.kind === "1d" && { u_steps: lut.steps }),
		},
		table: lutTable(lut),
	}];
}

export const lutEffectDefinition: EffectDefinition = {
	type: LUT_EFFECT,
	name: "LUT",
	nameKey: "settings.lut",
	keywords: ["lut", "cube", "look", "grade", "color", "colour", "film", "log", "warna"],
	params: [
		{ key: "mediaId", labelKey: "params.lut", type: "lut", default: "", keyframable: false },
		{ key: "strength", labelKey: "params.strength", type: "number", default: 100, min: 0, max: 100, step: 1, unit: "percent", slider: {} },
	],
	renderer: { passes: [], buildPasses: buildLutPasses },
};
