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

/**
 * One size for both scales after a change to `size`: each is multiplied by the same factor, so a
 * mirrored side stays mirrored and a stretched clip keeps its stretch.
 */
export function resizeUniformly({ x, y, size }: { x: number; y: number; size: number }): { x: number; y: number } {
	const current = Math.max(Math.abs(x), Math.abs(y));
	if (current === 0) return { x: Math.sign(x || 1) * size, y: Math.sign(y || 1) * size };
	const factor = size / current;
	return { x: x * factor, y: y * factor };
}
