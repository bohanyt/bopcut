import type { EffectDefinition, EffectPass } from "@/effects/types";
import type { ParamValues } from "@/params";

export const RGB_SPLIT_EFFECT = "rgb-split";
export const PIXELATE_EFFECT = "pixelate";
export const ZOOM_EFFECT = "zoom";

/** Sizes are in pixels of a frame whose short side is 1080, so a 4K export looks like the preview. */
const REFERENCE_SHORT_SIDE = 1080;
/** Old film changes this many times a second, as it was shot; the same frame always looks the same. */
const FILM_FRAMES_PER_SECOND = 18;
const MIRROR_SIDES = ["left", "right", "top", "bottom", "quarter"] as const;

type Frame = { effectParams: ParamValues; width: number; height: number; time?: number };

const texelsPerPixel = ({ width, height }: Pick<Frame, "width" | "height">) => Math.min(width, height) / REFERENCE_SHORT_SIDE;

function within(value: unknown, fallback: number, min: number, max: number): number {
	const number = typeof value === "number" ? value : Number.parseFloat(String(value));
	return Math.max(min, Math.min(max, Number.isFinite(number) ? number : fallback));
}

/** One pass of `vignette.wgsl`: `size` 0 darkens only the corners, 100 leaves only the middle. None at intensity 0. */
export function buildVignettePasses({ effectParams }: Frame): EffectPass[] {
	const amount = within(effectParams.intensity, 60, 0, 100) / 100;
	if (!amount) return [];
	return [{ shader: "vignette", uniforms: { u_amount: amount, u_start: 1 - 0.9 * (within(effectParams.size, 50, 0, 100) / 100) } }];
}

/** One pass of `rgb_split.wgsl`: red moves `distance` along `angle`, blue as far the other way. None at distance 0. */
export function buildRgbSplitPasses({ effectParams, width, height }: Frame): EffectPass[] {
	const distance = within(effectParams.distance, 10, 0, 200) * texelsPerPixel({ width, height });
	if (!distance) return [];
	const angle = (within(effectParams.angle, 0, -360, 360) * Math.PI) / 180;
	return [{ shader: "rgb-split", uniforms: { u_across: distance * Math.cos(angle), u_down: distance * Math.sin(angle) } }];
}

/** One pass of `pixelate.wgsl`. None while a block is no larger than a pixel. */
export function buildPixelatePasses({ effectParams, width, height }: Frame): EffectPass[] {
	const size = within(effectParams.size, 24, 1, 400) * texelsPerPixel({ width, height });
	return size > 1 ? [{ shader: "pixelate", uniforms: { u_size: size } }] : [];
}

/** One pass of `mirror.wgsl`. */
export function buildMirrorPasses({ effectParams }: Frame): EffectPass[] {
	const side = Math.max(0, MIRROR_SIDES.findIndex((value) => value === effectParams.side));
	return [{ shader: "mirror", uniforms: { u_side: side, u_position: within(effectParams.position, 50, 0, 100) / 100 } }];
}

/**
 * One pass of `zoom.wgsl`: `amount` is the size in percent, reached `ease` seconds after the clip or layer starts, slow at
 * both ends of the way. The point at `centerX` and `centerY` stays where it is. None at 100.
 */
export function buildZoomPasses({ effectParams, time = 0 }: Frame): EffectPass[] {
	const ease = within(effectParams.ease, 0.2, 0, 60), way = ease ? Math.max(0, Math.min(1, time / ease)) : 1;
	const times = 1 + (within(effectParams.amount, 120, 100, 400) / 100 - 1) * way * way * (3 - 2 * way);
	if (times <= 1) return [];
	return [{ shader: "zoom", uniforms: { u_times: times, u_across: within(effectParams.centerX, 50, 0, 100) / 100, u_down: within(effectParams.centerY, 50, 0, 100) / 100 } }];
}

/** One pass of `old_film.wgsl`, or none with both settings at 0. `time` is seconds since the clip or layer started. */
export function buildOldFilmPasses({ effectParams, width, height, time = 0 }: Frame): EffectPass[] {
	const faded = within(effectParams.intensity, 80, 0, 100) / 100;
	const wear = within(effectParams.wear, 50, 0, 100) / 100;
	if (!faded && !wear) return [];
	return [{ shader: "old-film", uniforms: { u_faded: faded, u_wear: wear, u_seed: Math.floor(Math.max(0, time) * FILM_FRAMES_PER_SECOND) % 65536, u_unit: texelsPerPixel({ width, height }) } }];
}

/** Black and white is the color adjustment without its color. None at intensity 0 with no contrast. */
export function buildBlackWhitePasses({ effectParams }: Frame): EffectPass[] {
	const amount = within(effectParams.intensity, 100, 0, 100) / 100, contrast = within(effectParams.contrast, 0, -100, 100) / 100;
	if (!amount && !contrast) return [];
	return [{ shader: "color-adjust", uniforms: { u_brightness: 0, u_contrast: contrast, u_saturation: -amount, u_temperature: 0, u_tint: 0 } }];
}

/** At rest these have no pass at all, so each is always built by `buildPasses`. */
const drawnBy = (buildPasses: (frame: Frame) => EffectPass[]): EffectDefinition["renderer"] => ({ passes: [], buildPasses });
const PERCENT = { type: "number", min: 0, max: 100, step: 1, slider: {} } as const;

export const vignetteEffectDefinition: EffectDefinition = {
	type: "vignette",
	name: "Vignette",
	nameKey: "settings.vignette",
	keywords: ["vignette", "dark corners", "edges", "focus", "cinematic", "pinggir gelap", "sudut gelap", "sinematik"],
	params: [
		{ key: "intensity", labelKey: "params.intensity", default: 60, ...PERCENT },
		{ key: "size", labelKey: "params.vignetteSize", default: 50, ...PERCENT },
	],
	renderer: drawnBy(buildVignettePasses),
};

export const rgbSplitEffectDefinition: EffectDefinition = {
	type: RGB_SPLIT_EFFECT,
	name: "RGB split",
	nameKey: "settings.rgbSplit",
	keywords: ["rgb split", "chromatic aberration", "glitch", "shift", "3d glasses", "vhs", "pisah warna", "geser warna"],
	params: [
		{ key: "distance", labelKey: "params.splitDistance", type: "number", default: 10, min: 0, max: 200, step: 1, slider: { max: 60 } },
		{ key: "angle", labelKey: "params.splitAngle", type: "number", default: 0, min: -360, max: 360, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	],
	renderer: drawnBy(buildRgbSplitPasses),
};

export const pixelateEffectDefinition: EffectDefinition = {
	type: PIXELATE_EFFECT,
	name: "Pixelate",
	nameKey: "settings.pixelate",
	keywords: ["pixelate", "pixel", "mosaic", "censor", "blocks", "8-bit", "retro", "mosaik", "sensor", "kotak"],
	params: [
		{ key: "size", labelKey: "params.blockSize", type: "number", default: 24, min: 1, max: 400, step: 1, slider: { max: 120 } },
	],
	renderer: drawnBy(buildPixelatePasses),
};

export const mirrorEffectDefinition: EffectDefinition = {
	type: "mirror",
	name: "Mirror",
	nameKey: "settings.mirror",
	keywords: ["mirror", "reflect", "symmetry", "kaleidoscope", "cermin", "pantul", "simetri"],
	params: [
		{
			key: "side", labelKey: "params.mirrorSide", type: "select", default: "left",
			options: [
				{ value: "left", labelKey: "params.left" },
				{ value: "right", labelKey: "params.right" },
				{ value: "top", labelKey: "params.top" },
				{ value: "bottom", labelKey: "params.bottom" },
				{ value: "quarter", labelKey: "params.mirrorQuarter" },
			],
		},
		{ key: "position", labelKey: "params.mirrorPosition", default: 50, ...PERCENT },
	],
	renderer: drawnBy(buildMirrorPasses),
};

export const zoomEffectDefinition: EffectDefinition = {
	type: ZOOM_EFFECT,
	name: "Zoom",
	nameKey: "settings.zoomEffect",
	keywords: ["zoom", "punch in", "push in", "zoom in", "close-up", "emphasis", "camera", "perbesar", "dekatkan", "tekankan", "kamera"],
	params: [
		{ key: "amount", labelKey: "params.zoomAmount", type: "number", default: 120, min: 100, max: 400, step: 1, slider: { max: 200 } },
		{ key: "ease", labelKey: "params.zoomEase", type: "number", default: 0.2, min: 0, max: 60, step: 0.05, slider: { max: 3 } },
		{ key: "centerX", labelKey: "params.zoomCenterX", default: 50, ...PERCENT },
		{ key: "centerY", labelKey: "params.zoomCenterY", default: 50, ...PERCENT },
	],
	renderer: drawnBy(buildZoomPasses),
};

export const oldFilmEffectDefinition: EffectDefinition = {
	type: "old-film",
	name: "Old film",
	nameKey: "settings.oldFilm",
	keywords: ["old film", "vintage", "retro", "sepia", "scratches", "dust", "memory", "8mm", "film lama", "film lawas", "jadul", "kenangan"],
	params: [
		{ key: "intensity", labelKey: "params.fadedColors", default: 80, ...PERCENT },
		{ key: "wear", labelKey: "params.filmWear", default: 50, ...PERCENT },
	],
	renderer: drawnBy(buildOldFilmPasses),
};

export const blackWhiteEffectDefinition: EffectDefinition = {
	type: "black-white",
	name: "Black and white",
	nameKey: "settings.blackWhite",
	keywords: ["black and white", "monochrome", "grayscale", "noir", "hitam putih", "hitam-putih", "monokrom"],
	params: [
		{ key: "intensity", labelKey: "params.intensity", default: 100, ...PERCENT },
		{ key: "contrast", labelKey: "params.contrast", type: "number", default: 10, min: -100, max: 100, step: 1, slider: { detent: 0 } },
	],
	renderer: drawnBy(buildBlackWhitePasses),
};
