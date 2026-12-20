/**
 * A frame without its background. The compositor's canvas has no transparency, so the frame is drawn over
 * black and over white: how much of the white comes through a pixel is how see-through it is, and its colour
 * is what stays over black. Both are RGBA pixels of the same size; the result is written into `overBlack`.
 */
export function takeOffBackground(overBlack: Uint8ClampedArray, overWhite: Uint8ClampedArray): void {
	for (let i = 0; i < overBlack.length; i += 4) {
		const through = (overWhite[i] - overBlack[i] + (overWhite[i + 1] - overBlack[i + 1]) + (overWhite[i + 2] - overBlack[i + 2])) / 3;
		// Rounding can leave a difference of one on a pixel that hides all of it.
		const alpha = through < 1 ? 255 : Math.round(255 - through);
		if (alpha > 0 && alpha < 255) {
			for (let channel = i; channel < i + 3; channel++) overBlack[channel] = (overBlack[channel] * 255) / alpha;
		}
		overBlack[i + 3] = alpha;
	}
}
