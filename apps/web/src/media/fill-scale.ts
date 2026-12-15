/**
 * The scale (1 = the whole clip fits the frame) at which a picture of this size covers the whole frame,
 * cropping what sticks out; null without the picture's size.
 */
export function fillScale({ media, canvas }: {
	media?: { width?: number; height?: number } | null;
	canvas?: { width: number; height: number } | null;
}): number | null {
	if (!media?.width || !media.height || !canvas?.width || !canvas.height) return null;
	const across = canvas.width / media.width;
	const down = canvas.height / media.height;
	return Math.max(across, down) / Math.min(across, down);
}
