// A guard against exports that come out black where the timeline shows a picture: a graphics device
// that stops drawing midway (seen on laptops with two GPUs) leaves the encoder with empty frames, and
// the export would still report success. A tiny copy of the rendered frame is checked about twice a
// second. After a long run of pure black while a video, image or text should show, the exporter draws
// a frame that came out lit before (or plain white) again: black again means the device stopped
// drawing and the export stops; lit means the black is in the footage (a dark lead-in, a fade to
// black, black text on black) and the export goes on.

/** A sampled frame is black when no pixel of its small copy is brighter than this, per channel (0–255). */
export const BLACK_LEVEL = 6;
/** How long black must last where a picture should show before the export stops (seconds). */
export const BLACK_RUN_SECONDS = 3;
/** The size of the frame's copy that is checked: tiny, so reading it back costs little. */
export const SAMPLE_WIDTH = 16;
export const SAMPLE_HEIGHT = 9;

export function isBlackFrame(pixels: ArrayLike<number>): boolean {
	for (let index = 0; index + 2 < pixels.length; index += 4) {
		if (pixels[index] > BLACK_LEVEL || pixels[index + 1] > BLACK_LEVEL || pixels[index + 2] > BLACK_LEVEL) return false;
	}
	return pixels.length >= 4;
}

/**
 * Follows the sampled frames in order. Returns the run (in seconds) once black frames where a picture
 * should show have lasted `minSeconds`; a lit frame, or a moment where nothing should show, ends a run.
 * `reset` starts over, once the device was seen to still draw.
 */
export function watchBlackRuns(minSeconds = BLACK_RUN_SECONDS) {
	let from: number | null = null;
	const watch = (seconds: number, black: boolean, pictureExpected: boolean): { from: number; to: number } | null => {
		if (!black || !pictureExpected) {
			from = null;
			return null;
		}
		from ??= seconds;
		return seconds - from >= minSeconds ? { from, to: seconds } : null;
	};
	return Object.assign(watch, { reset: () => { from = null; } });
}

export class UnexpectedBlackFrames extends Error {
	constructor(readonly from: number) {
		super(`The export came out black from ${from.toFixed(2)} s, where the timeline shows a picture, and a frame that drew before came out black when drawn again: the graphics device stopped drawing. Export again; on a laptop with two GPUs, use the dedicated one.`);
		this.name = "UnexpectedBlackFrames";
	}
}

/** The frames to check: about two a second, and the first one. */
export const sampleEvery = (fps: number) => Math.max(1, Math.round(fps / 2));
