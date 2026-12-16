/**
 * Lottie animations as clips: what can be told of a file without the player (lottie-player.ts), which
 * frame a clip shows at a time, and how large a frame is drawn.
 */

/** Read whole into memory, so files are kept to a size a browser tab handles easily. */
export const LOTTIE_MAX_BYTES = 64 * 1024 * 1024;

export const LOTTIE_NOT_LOTTIE = "This file is not a Lottie animation";
export const LOTTIE_UNREADABLE = "The Lottie animation could not be read";
export const LOTTIE_TOO_LARGE = "The Lottie animation is larger than 64 MB";

/** A dotLottie file (a zip with one or more animations) rather than Lottie JSON. */
export const isDotLottieFile = (file: { name: string }): boolean => /\.lottie$/i.test(file.name);

export interface LottieHeader {
	width: number;
	height: number;
	frameRate: number;
	/** Frames from the in point to the out point. */
	frames: number;
}

const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * The size and length every Lottie JSON states: `w` and `h` in pixels, `fr` frames per second, `ip` and
 * `op` the first frame and the one after the last, and its `layers`. Any other JSON throws
 * LOTTIE_NOT_LOTTIE, so a stray .json file is refused with a reason instead of failing in the player.
 */
export function readLottieHeader(text: string): LottieHeader {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error(LOTTIE_NOT_LOTTIE);
	}
	if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(LOTTIE_NOT_LOTTIE);
	const { w, h, fr, ip, op, layers } = data as Record<string, unknown>;
	if (!positive(w) || !positive(h) || !positive(fr) || typeof ip !== "number" || typeof op !== "number" ||
		!Number.isFinite(ip) || !Number.isFinite(op) || op <= ip || !Array.isArray(layers)) {
		throw new Error(LOTTIE_NOT_LOTTIE);
	}
	return { width: w, height: h, frameRate: fr, frames: op - ip };
}

/**
 * The frame shown `seconds` into a clip, counted from the animation's first frame. A clip longer than
 * the animation plays it again from the start, as many times as it fits. Fractions are kept: the player
 * draws between two frames, so a 30 fps animation stays smooth on a 60 fps timeline.
 */
export function lottieFrameAt({ seconds, frames, duration }: { seconds: number; frames: number; duration: number }): number {
	if (!(frames > 0) || !(duration > 0) || !Number.isFinite(seconds)) return 0;
	const into = ((seconds % duration) + duration) % duration;
	// The last frame is frames - 1: the out point itself is the start of the next loop.
	return Math.min(frames - 1, (into / duration) * frames);
}

/** Frames drawn in a tab are kept below this on their longest side, whatever the device allows. */
export const LOTTIE_MAX_RENDER_SIZE = 4096;

/**
 * The pixels a frame is drawn at: the animation fitted in the canvas (as every picture is placed), at the
 * preview's scale, and larger where the clip is scaled up, so the vector shapes stay sharp. The longest
 * side stays within `maxSize`, and the animation's shape is kept.
 */
export function lottieRenderSize({ width, height, canvasWidth, canvasHeight, renderScale, scale, maxSize = LOTTIE_MAX_RENDER_SIZE }: {
	width: number;
	height: number;
	canvasWidth: number;
	canvasHeight: number;
	renderScale: number;
	/** The clip's largest scale now, from its transform and keyframes. */
	scale: number;
	maxSize?: number;
}): { width: number; height: number } {
	const sourceWidth = positive(width) ? width : 1;
	const sourceHeight = positive(height) ? height : 1;
	const fit = Math.min(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
	const enlarge = Math.max(1, positive(scale) ? scale : 1);
	let pixels = fit * (positive(renderScale) ? renderScale : 1) * enlarge;
	const longest = Math.max(sourceWidth, sourceHeight) * pixels;
	if (longest > maxSize) pixels *= maxSize / longest;
	if (!Number.isFinite(pixels) || pixels <= 0) pixels = 1;
	return {
		width: Math.max(1, Math.round(sourceWidth * pixels)),
		height: Math.max(1, Math.round(sourceHeight * pixels)),
	};
}
