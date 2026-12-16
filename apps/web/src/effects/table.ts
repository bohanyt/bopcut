/**
 * A table of colors an effect pass looks colors up in (a LUT's, or the one curves are baked into). The
 * renderer sends it to the GPU once and names it by `id`, so tables with other colors need another id.
 */
export interface EffectTable {
	id: string;
	/** Red steps fastest, then green, then blue. A list of steps per channel is laid out in rows. */
	width: number;
	height: number;
	depth: number;
	/** Red, green, blue and an unused fourth number for each color. */
	values: Float32Array;
}

export const LUT_3D_SHADER = "lut-3d";
export const LUT_1D_SHADER = "lut-1d";
