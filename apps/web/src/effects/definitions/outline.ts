import { converter, parse } from "culori";
import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";

export const OUTLINE_EFFECT = "outline";
export const OUTLINE_SPREAD_SHADER = "outline-spread";
export const OUTLINE_COMPOSITE_SHADER = "outline-composite";

const WHITE = "#ffffff";
/** Width is in pixels of a clip shown with a short side of 1080 (text: of such a frame), so the line grows with the clip and a 4K export looks like the preview. */
const REFERENCE_SHORT_SIDE = 1080;
const MAX_WIDTH = 60;

const toRgb = converter("rgb");

function within(value: unknown, fallback: number, max: number): number {
	const number = typeof value === "number" ? value : Number.parseFloat(String(value));
	return Math.max(0, Math.min(max, Number.isFinite(number) ? number : fallback));
}

/**
 * An outline around the clip's shape: how far each pixel is from it, along the rows and then the columns
 * (`outline_spread.wgsl`), then the clip over a solid shape that reaches that far (`outline_composite.wgsl`).
 * None at width 0.
 */
export function buildOutlinePasses({ effectParams, width, height }: { effectParams: ParamValues; width: number; height: number }): EffectPass[] {
	const across = within(effectParams.width, 12, MAX_WIDTH) * (Math.min(width, height) / REFERENCE_SHORT_SIDE);
	if (!(across > 0)) return [];
	const color = toRgb(parse(String(effectParams.color ?? WHITE)) ?? parse(WHITE));
	const channel = (value: number | undefined) => Math.max(0, Math.min(1, value ?? 0));
	// One texel more than the width: the last one is covered in part.
	const reach = Math.ceil(across) + 1;
	return [
		{ shader: OUTLINE_SPREAD_SHADER, uniforms: { u_columns: 0, u_reach: reach } },
		{ shader: OUTLINE_SPREAD_SHADER, uniforms: { u_columns: 1, u_reach: reach } },
		{
			shader: OUTLINE_COMPOSITE_SHADER,
			uniforms: {
				u_red: channel(color?.r),
				u_green: channel(color?.g),
				u_blue: channel(color?.b),
				u_width: across,
				u_fade: within(effectParams.softness, 0, 100) / 100,
				// The clip's own opacity, once its layer is drawn (services/renderer/compositor/outline-opacity.ts).
				u_opacity: 1,
			},
		},
	];
}

export const outlineEffectDefinition: EffectDefinition = {
	type: OUTLINE_EFFECT,
	name: "Outline",
	nameKey: "settings.outline",
	keywords: ["outline", "stroke", "border", "edge", "sticker", "cutout", "cut out", "thumbnail", "garis tepi", "pinggir", "bingkai", "stiker"],
	clipTypes: ["video", "image", "text", "sticker", "graphic"],
	hintKey: "outline.hint",
	params: [
		{ key: "width", labelKey: "common.width", type: "number", default: 12, min: 0, max: MAX_WIDTH, step: 1, slider: {} },
		{ key: "color", labelKey: "common.color", type: "color", default: WHITE },
		{ key: "softness", labelKey: "params.edgeSoftness", type: "number", default: 0, min: 0, max: 100, step: 1, slider: {} },
	],
	renderer: {
		// How far to look depends on the width, so the outline is always built by `buildPasses`.
		passes: [],
		buildPasses: ({ effectParams, width, height }) => buildOutlinePasses({ effectParams, width, height }),
	},
};
