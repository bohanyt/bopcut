// A guard against exports that come out black where the timeline shows a picture: a graphics device
// that stops drawing midway (seen on laptops with two GPUs) leaves the encoder with empty frames, and
// the export would still report success. A tiny copy of the rendered frame is checked about twice a
// second. After a long run of pure black while a video, image or text should show, the exporter draws
// a frame that came out lit before (or plain white) again: black again means the device stopped
// drawing and the export stops; lit means the device still draws, so the black is taken as meant (a
// dark lead-in, a fade to black, black text on black) and the export goes on. A device that still
// draws that frame but no longer decodes one video is not told apart from black footage.

/** A sampled frame is black when no pixel of its small copy is brighter than this, per channel (0–255). */
export const BLACK_LEVEL = 6;
/** How long black must last where a picture should show before the device is checked (seconds). */
export const BLACK_RUN_SECONDS = 3;
/** The longest wait between checks during one long stretch of black footage (seconds). */
export const BLACK_RUN_MAX_SECONDS = 30;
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
 * `reset` starts over once the device was seen to still draw, and waits twice as long for the next run
 * (at most `maxSeconds`), so long black footage is checked a few times, not every few seconds. A lit
 * frame brings the wait back to `minSeconds`.
 */
export function watchBlackRuns(minSeconds = BLACK_RUN_SECONDS, maxSeconds = BLACK_RUN_MAX_SECONDS) {
	let from: number | null = null;
	let wait = minSeconds;
	const watch = (seconds: number, black: boolean, pictureExpected: boolean): { from: number; to: number } | null => {
		if (!black || !pictureExpected) {
			from = null;
			if (!black) wait = minSeconds;
			return null;
		}
		from ??= seconds;
		return seconds - from >= wait ? { from, to: seconds } : null;
	};
	return Object.assign(watch, {
		reset: () => {
			from = null;
			wait = Math.min(wait * 2, maxSeconds);
		},
	});
}

export class UnexpectedBlackFrames extends Error {
	constructor(readonly from: number) {
		super(`The export came out black from ${from.toFixed(2)} s, where the timeline shows a picture, and a test frame drawn then came out black too: the graphics device stopped drawing. Export again; on a laptop with two GPUs, use the dedicated one.`);
		this.name = "UnexpectedBlackFrames";
	}
}

/** The frames to check: about two a second, and the first one. */
export const sampleEvery = (fps: number) => Math.max(1, Math.round(fps / 2));
