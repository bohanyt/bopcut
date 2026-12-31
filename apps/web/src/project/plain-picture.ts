/** Pixels looked at along each side: enough for a word in the middle of the frame. */
const SIDE = 48;

/** Whether a picture has one color all over, give or take what compression does: it shows nothing. */
export function isPlainPicture(picture: CanvasImageSource): boolean {
	const small = document.createElement("canvas");
	small.width = SIDE;
	small.height = SIDE;
	const context = small.getContext("2d", { willReadFrequently: true });
	if (!context) return false;
	context.drawImage(picture, 0, 0, SIDE, SIDE);
	return isOneColor(context.getImageData(0, 0, SIDE, SIDE).data);
}

export function isOneColor(pixels: Uint8ClampedArray): boolean {
	for (let i = 4; i < pixels.length; i++) if (Math.abs(pixels[i] - pixels[i % 4]) > 6) return false;
	return true;
}
