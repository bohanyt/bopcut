// Follows a point both ways from the moment it was picked, through a stretch of a video (see fine-track).
import { FineTracker, type FinePoint } from "./fine-track";
import type { GrayFrame } from "./point-track";

/** A video to read small grey frames from, any number of times. */
export interface GraySource {
	/** The frames at these times (seconds of the source, in order); a flat one where there is no picture. */
	frames(times: readonly number[], signal?: AbortSignal): AsyncIterable<GrayFrame>;
	close(): void;
}

/** Backwards, so many frames are read at once: a video is decoded forwards only. */
const AT_ONCE = 48;

/** A place in the picture, as shares of it from its top left. */
export type PicturePoint = { x: number; y: number };
export type TrackedPoint = PicturePoint & Pick<FinePoint, "lost" | "score">;

/**
 * Where the point that is at `point` of the picture at the time `at` is at each time of `before` and `after`
 * (seconds of the source, all in order). "no-detail": there is nothing there to know it by.
 */
export async function trackThrough({ source, before, at, after, point, signal, onProgress }: {
	source: GraySource; before: readonly number[]; at: number; after: readonly number[]; point: PicturePoint;
	signal?: AbortSignal; onProgress?: (done: number, total: number) => void;
}): Promise<{ before: TrackedPoint[]; after: TrackedPoint[] } | "no-detail" | "no-media"> {
	const total = before.length + after.length + 1;
	let done = 0;
	const step = () => onProgress?.(++done, total);

	let first: GrayFrame | undefined;
	let forward: FineTracker | undefined;
	const ahead: TrackedPoint[] = [];
	// The middle of the first pixel is half a pixel in.
	const inPixels = ({ width, height }: GrayFrame) => ({ x: point.x * width - 0.5, y: point.y * height - 0.5 });
	const inShares = ({ x, y, lost, score }: FinePoint, { width, height }: GrayFrame): TrackedPoint => ({ x: (x + 0.5) / width, y: (y + 0.5) / height, lost, score });
	for await (const frame of source.frames([at, ...after], signal)) {
		signal?.throwIfAborted();
		if (forward) ahead.push(inShares(forward.next(frame), frame));
		else {
			first = frame;
			forward = new FineTracker(frame, inPixels(frame));
			if (!forward.canFollow) return "no-detail";
		}
		step();
	}
	if (!first) return "no-media";

	const backward = new FineTracker(first, inPixels(first));
	const behind: TrackedPoint[] = [];
	for (let to = before.length; to > 0; to -= AT_ONCE) {
		const frames: GrayFrame[] = [];
		for await (const frame of source.frames(before.slice(Math.max(0, to - AT_ONCE), to), signal)) {
			signal?.throwIfAborted();
			frames.push(frame);
		}
		for (const frame of frames.reverse()) {
			behind.push(inShares(backward.next(frame), frame));
			step();
		}
	}
	return { before: behind.reverse(), after: ahead };
}
