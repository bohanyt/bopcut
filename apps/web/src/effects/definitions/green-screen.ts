import { converter, parse } from "culori";
import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";

export const GREEN_SCREEN_EFFECT = "green-screen";
export const GREEN_SCREEN_SHADER = "green-screen";

/** The paint and cloth most screens have, as the quick choices. */
export const SCREEN_GREEN = "#00b140";
export const SCREEN_BLUE = "#0047bb";

const toRgb = converter("rgb");

function share(value: unknown, fallback: number): number {
	const number = typeof value === "number" ? value : Number.parseFloat(String(value));
	return (Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : fallback) / 100;
}

/** One pass of `green_screen.wgsl`: takes the key color out of the clip, or shows what stays of it in black and white. */
export function buildGreenScreenPasses({ effectParams }: { effectParams: ParamValues }): EffectPass[] {
	const key = toRgb(parse(String(effectParams.color ?? SCREEN_GREEN)) ?? parse(SCREEN_GREEN));
	const channel = (value: number | undefined) => Math.max(0, Math.min(1, value ?? 0));
	return [{
		shader: GREEN_SCREEN_SHADER,
		uniforms: {
			u_key_red: channel(key?.r),
			u_key_green: channel(key?.g),
			u_key_blue: channel(key?.b),
			u_similarity: share(effectParams.similarity, 45),
			u_softness: share(effectParams.softness, 60),
			u_spill: share(effectParams.spill, 100),
			u_show_mask: effectParams.showMask === true ? 1 : 0,
		},
	}];
}

export const greenScreenEffectDefinition: EffectDefinition = {
	type: GREEN_SCREEN_EFFECT,
	name: "Green screen",
	nameKey: "settings.greenScreen",
	keywords: ["green screen", "blue screen", "chroma key", "key", "keying", "background", "remove", "transparent", "layar hijau", "latar", "hapus"],
	clipTypes: ["video", "image"],
	runsFirst: true,
	params: [
		{ key: "color", labelKey: "params.keyColor", type: "color", default: SCREEN_GREEN, keyframable: false },
		{ key: "similarity", labelKey: "params.similarity", type: "number", default: 45, min: 0, max: 100, step: 1, slider: {} },
		{ key: "softness", labelKey: "params.edgeSoftness", type: "number", default: 60, min: 0, max: 100, step: 1, slider: {} },
		{ key: "spill", labelKey: "params.spillRemoval", type: "number", default: 100, min: 0, max: 100, step: 1, slider: {} },
		{ key: "showMask", labelKey: "params.showMask", type: "boolean", default: false, keyframable: false },
	],
	renderer: {
		passes: [{ shader: GREEN_SCREEN_SHADER, uniforms: ({ effectParams }) => buildGreenScreenPasses({ effectParams })[0].uniforms }],
		buildPasses: ({ effectParams }) => buildGreenScreenPasses({ effectParams }),
	},
};
