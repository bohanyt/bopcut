export const BACKGROUND_BLUR_INTENSITY_PRESETS = [
	{ labelKey: "settings.blurLight", value: 100 },
	{ labelKey: "settings.blurMedium", value: 200 },
	{ labelKey: "settings.blurHeavy", value: 500 },
] as const;

export const DEFAULT_BACKGROUND_BLUR_INTENSITY = 10;

/**
 * The size a blur preset thumbnail plans its blur for: a 16:9 frame shown at the thumbnail's width.
 * The blur then looks like the real background shrunk to the thumbnail, the same in both directions,
 * and takes two GPU passes. Planning it for 1920×1080 drew up to 14 passes on a 160 px canvas.
 */
export function blurPreviewDimensions(size: number): { width: number; height: number } {
	return { width: size, height: Math.round((size * 1080) / 1920) };
}
