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
/** With how much larger than at the pick what is around it is, and how far it has turned (radians, clockwise in the picture). */
export type TrackedPoint = PicturePoint & Pick<FinePoint, "lost" | "score" | "scale" | "turn">;

// The middle of the first pixel is half a pixel in.
const inPixels = ({ x, y }: PicturePoint, { width, height }: GrayFrame) => ({ x: x * width - 0.5, y: y * height - 0.5 });
const inShares = ({ x, y }: PicturePoint, { width, height }: GrayFrame) => ({ x: (x + 0.5) / width, y: (y + 0.5) / height });
const tracked = (found: FinePoint, frame: GrayFrame): TrackedPoint => ({ ...inShares(found, frame), lost: found.lost, score: found.score, scale: found.scale, turn: found.turn });

/**
 * The point that was `known` at one moment, at another one where it was pointed at: a click lands beside it. The place
 * pointed at when nothing near that looks like it. `scale` and `turn`: against how it was when it was known.
 */
export async function pointedAt({ source, known, at, point, signal }: {
	source: GraySource; known: { at: number; point: PicturePoint }; at: number; point: PicturePoint; signal?: AbortSignal;
}): Promise<PicturePoint & Pick<FinePoint, "scale" | "turn">> {
	const asPointed = { ...point, scale: 1, turn: 0 };
	const frames = new Map<number, GrayFrame>();
	for await (const frame of source.frames([known.at, at].sort((one, other) => one - other), signal)) frames.set(frame.time, frame);
	const [then, now] = [frames.get(known.at), frames.get(at)];
	if (!then || !now) return asPointed;
	const found = new FineTracker(then, inPixels(known.point, then)).nextNear(now, inPixels(point, now));
	return found ? tracked(found, now) : asPointed;
}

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
	for await (const frame of source.frames([at, ...after], signal)) {
		signal?.throwIfAborted();
		if (forward) ahead.push(tracked(forward.next(frame), frame));
		else {
			first = frame;
			forward = new FineTracker(frame, inPixels(point, frame));
			if (!forward.canFollow) return "no-detail";
		}
		step();
	}
	if (!first) return "no-media";

	const backward = new FineTracker(first, inPixels(point, first));
	const behind: TrackedPoint[] = [];
	for (let to = before.length; to > 0; to -= AT_ONCE) {
		const frames: GrayFrame[] = [];
		for await (const frame of source.frames(before.slice(Math.max(0, to - AT_ONCE), to), signal)) {
			signal?.throwIfAborted();
			frames.push(frame);
		}
		for (const frame of frames.reverse()) {
			behind.push(tracked(backward.next(frame), frame));
			step();
		}
	}
	return { before: behind.reverse(), after: ahead };
}
