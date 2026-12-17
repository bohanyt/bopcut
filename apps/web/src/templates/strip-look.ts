// How the pictures of a template lie in its strip, and how they play on its card (pure; without what draws them).

/** How many moments of a template its strip has, side by side. */
export const STRIP_FRAMES = 16;
/** Behind the design: dark and light letters can both be read on it. */
export const STRIP_BACKGROUND = "#7C8088";
/** The start and the end get this many each: that is where a design moves. The middle gets the others. */
const MOVING = 6;
/** The middle plays for at most this long per picture: a design that rests for ten seconds does not take ten on its card. */
const REST_SECONDS = 0.25;

/** In seconds. */
export type StripTiming = { duration: number; in: number; out: number };

/** How many pictures the start, the middle and the end get. */
function counts({ in: start, out: end }: StripTiming): [number, number, number] {
	const [first, last] = [start > 0 ? MOVING : 0, end > 0 ? MOVING : 0];
	return [first, STRIP_FRAMES - first - last, last];
}

/** The stretch of time each picture stands for. */
function stretches(timing: StripTiming): { from: number; to: number; middle: boolean }[] {
	const { duration, in: start, out: end } = timing;
	const fit = Math.min(1, duration / (start + end || 1));
	const bounds = [0, start * fit, duration - end * fit, duration];
	return counts(timing).flatMap((count, part) => Array.from({ length: count }, (_, index) => {
		const step = (bounds[part + 1] - bounds[part]) / count;
		return { from: bounds[part] + index * step, to: bounds[part] + (index + 1) * step, middle: part === 1 };
	}));
}

/** The moments to draw, in seconds. */
export const stripMoments = (timing: StripTiming): number[] => stretches(timing).map(({ from, to }) => (from + to) / 2);

/** The picture a card shows while it rests: one from the middle of the design. */
export function stillPicture(timing: StripTiming): number {
	const [first, middle] = counts(timing);
	return first + Math.floor(middle / 2);
}

/** How it plays: how long in all, and when each picture comes, as a share of that. The start and the end are as fast as they are in the video. */
export function stripPlay(timing: StripTiming): { seconds: number; starts: number[] } {
	const lengths = stretches(timing).map(({ from, to, middle }) => (middle ? Math.min(REST_SECONDS, to - from) : to - from));
	const seconds = lengths.reduce((sum, length) => sum + length, 0);
	let at = 0;
	return { seconds, starts: lengths.map((length) => { const start = at / seconds; at += length; return Math.min(1, start); }) };
}
