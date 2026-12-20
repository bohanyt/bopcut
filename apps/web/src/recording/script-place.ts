type Size = { width: number; height: number };

/** The part of the area the Script panel takes when it opens (percent), and on a phone, where its buttons fill more of it. */
export const SCRIPT_SHARE = 40;
export const PHONE_SCRIPT_SHARE = 60;
/** Narrower than this (pixels), large lines of a script break at almost every word. */
const MIN_BESIDE_WIDTH = 240;

/**
 * Where the Script panel opens in the preview's area: beside the preview when that leaves the picture
 * larger than above it does, as it does for a portrait video, and the lines have the width to be read.
 */
export function scriptGoesBeside({ area, canvas, scriptShare }: { area: Size; canvas: Size; scriptShare: number }): boolean {
	const script = scriptShare / 100;
	if (area.width * script < MIN_BESIDE_WIDTH) return false;
	const pictureHeight = (width: number, height: number) => Math.min(height, (width * canvas.height) / canvas.width);
	return pictureHeight(area.width * (1 - script), area.height) > pictureHeight(area.width, area.height * (1 - script));
}
