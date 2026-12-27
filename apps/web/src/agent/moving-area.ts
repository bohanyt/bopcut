// An area that moves with what is under it: a logo that slides, a face or a name plate to hide. The place is
// followed through the video from the moment the area was drawn (reframe/track-through, as Follow a point), and
// FFmpeg gets the way it goes as expressions of the time.
import { simplifyTrack, type TrackSample } from "@/reframe/point-track";
import { fileGray } from "@/reframe/read-frames-server";
import { type GraySource, trackThrough } from "@/reframe/track-through";
import { type RemoveArea, type RemoveFill } from "@/editing/remove-area-fill";
import { removeFilter } from "./remove-filter";

/** The longest range an area is followed through: every frame of it is looked at. */
export const MAX_FOLLOW_SECONDS = 10 * 60;
/** So many places a second are looked for. */
const PLACES_A_SECOND = 30;
/** The straight pieces of the way stay within this many pixels of it, more when it would take too many of them. */
const CLOSE = 0.5;
/** The most turns of the way in one FFmpeg expression: a command line has an end. */
const MOST_TURNS = 100;
/** Followed from the area's middle, or when that is plain, from one of these places in it (shares of its size). */
const PLACES = [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7], [0.5, 0.2], [0.5, 0.8], [0.15, 0.5], [0.85, 0.5]];
/** Pixels more on each side: the corner goes to even pixels, and the way is made of straight pieces. */
const SPARE = 3;
/** What is lost with the area this close to the edge of the picture (a share of the area) has left it. */
const AT_EDGE = 0.1;

type Size = { width: number; height: number };
/** What is around the point is looked at too, this far (a share of the longer side): nearer to the edge it is not sure any more. */
const SEEN_AROUND = 0.04;
/** delogo fills from the pixels around the area, so it stays off the picture's edges. */
const DELOGO_MARGIN = 2;
/** So many places tell how fast it goes as it leaves the picture. */
const PACE = 5;

export type Span = { from: number; to: number };
/** Where the area's top left corner is at `time` seconds into the range. */
type Corner = { time: number; x: number; y: number };
export type MovingArea = {
	/** The area at its largest: it stays this size, wherever it is. */
	width: number; height: number;
	/** The picture it is in; the area may be partly out of it. */
	picture: Size;
	way: Corner[];
	/** While it is out of the picture, in seconds into the range: nothing is covered then. */
	away: Span[];
	/** While part of it is out of the picture: delogo has nothing to fill it from on that side. */
	over: Span[];
	/** Seconds in which it was not found: the cover stayed where it was last. */
	lost: number;
};

/**
 * Marks as lost the places by the edge of the picture, from the one it was picked at (first) on: what it is known by
 * is partly out of the picture there, and a place back inside that looks a little like it is taken for it.
 */
function loseAtEdge(places: { x: number; y: number; lost: boolean }[], { width, height }: Size): void {
	const around = SEEN_AROUND * Math.max(width, height);
	const atEdge = ({ x, y }: { x: number; y: number }) => Math.min(x, 1 - x) * width < around || Math.min(y, 1 - y) * height < around;
	if (atEdge(places[0])) return;
	let step = { x: 0, y: 0 }, last = places[0];
	for (const place of places.slice(1)) {
		if (place.lost) continue;
		const next = { x: (place.x - last.x) * width, y: (place.y - last.y) * height };
		// By the edge, all at once the other way: that is not it.
		const back = last.lost && Math.hypot(next.x, next.y) > around / 4 && next.x * step.x + next.y * step.y < 0;
		if (back || atEdge(place)) place.lost = true;
		if (!back) [step, last] = [next, place];
	}
}

/** Where it is at another time if it goes on as over the last places. */
function pace(corners: readonly Corner[]): (time: number) => { x: number; y: number } {
	const last = corners.at(-1)!, first = corners.at(-PACE) ?? corners[0], span = last.time - first.time || 1;
	return (time) => ({ x: last.x + ((last.x - first.x) / span) * (time - last.time), y: last.y + ((last.y - first.y) / span) * (time - last.time) });
}

const even = (value: number) => 2 * Math.ceil(value / 2);

/**
 * Follows `area` (pixels of the `picture`), drawn at `at` seconds of the source, through `start` to `end`.
 * Null when there is nothing in it to follow it by.
 */
export async function followArea({ file, picture, area, at, start, end, ffmpeg, signal, source = fileGray({ file, media: picture, ffmpeg }) }: {
	file: string; picture: Size; area: RemoveArea; at: number; start: number; end: number; ffmpeg?: string[]; signal: AbortSignal; source?: GraySource;
}): Promise<MovingArea | null> {
	const count = Math.max(1, Math.round((end - start) * PLACES_A_SECOND));
	const times = Array.from({ length: count }, (_, index) => start + index / PLACES_A_SECOND);
	const before = times.filter((time) => time < at - 1e-6), after = times.filter((time) => time > at + 1e-6);
	try {
		for (const [across, down] of PLACES) {
			const point = { x: (area.x + area.width * across) / picture.width, y: (area.y + area.height * down) / picture.height };
			if (!(point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1)) continue;
			const seen = await trackThrough({ source, before, at, after, point, signal });
			if (seen === "no-detail") continue;
			if (seen === "no-media") return null;
			// By the edge of the picture part of what it is known by is gone: from there on it goes as it went.
			loseAtEdge([{ ...point, lost: false }, ...seen.after], picture);
			loseAtEdge([{ ...point, lost: false }, ...seen.before.toReversed()], picture);
			const found = [...seen.before.map((place, index) => ({ ...place, time: before[index] })), { ...point, scale: 1, lost: false, time: at }, ...seen.after.map((place, index) => ({ ...place, time: after[index] }))];
			const largest = found.reduce((most, { scale, lost }) => (lost ? most : Math.max(most, scale)), 1);
			const width = Math.min(even(area.width * largest) + 2 * SPARE, picture.width - 2 * DELOGO_MARGIN), height = Math.min(even(area.height * largest) + 2 * SPARE, picture.height - 2 * DELOGO_MARGIN);
			// The whole area around the point that was followed, as large as it is there, in the middle of the cover.
			const corners = found.map(({ x, y, scale, lost, time }) => {
				const middle = { x: x * picture.width + area.width * scale * (0.5 - across), y: y * picture.height + area.height * scale * (0.5 - down) };
				return { time: time - start, x: middle.x - width / 2, y: middle.y - height / 2, lost };
			});
			const reaches = ({ x, y }: { x: number; y: number }) => x < width * AT_EDGE || y < height * AT_EDGE || x + width > picture.width - width * AT_EDGE || y + height > picture.height - height * AT_EDGE;
			const away: Span[] = [];
			let lost = 0;
			for (let from = 0; from < corners.length; from++) {
				if (!corners[from].lost) continue;
				let to = from;
				while (to + 1 < corners.length && corners[to + 1].lost) to++;
				const until = corners[to + 1]?.time ?? end - start;
				const [left, back] = [corners[from - 1], corners[to + 1]];
				if ([left, back].some((corner) => corner && !reaches(corner)) || (!left && !back)) lost += until - corners[from].time;
				else {
					// Lost at the edge of the picture: it goes on out of it as fast as it went (and comes in as fast as it
					// comes), and is away once all of it is out.
					const goes = left && pace(corners.slice(0, from)), comes = back && pace(corners.slice(to + 1, to + 1 + PACE).reverse());
					let out: Span | null = null;
					for (let index = from; index <= to; index++) {
						const { time } = corners[index];
						const at = [goes?.(time), comes?.(time)].find((corner) => corner && corner.x > -width && corner.y > -height && corner.x < picture.width && corner.y < picture.height);
						Object.assign(corners[index], at);
						if (at) out = null;
						else if (out) out.to = corners[index + 1]?.time ?? end - start;
						else away.push((out = { from: time, to: corners[index + 1]?.time ?? end - start }));
					}
				}
				from = to;
			}
			const isOver = ({ x, y }: { x: number; y: number }) => x < DELOGO_MARGIN || y < DELOGO_MARGIN || x > picture.width - DELOGO_MARGIN - width || y > picture.height - DELOGO_MARGIN - height;
			const over: Span[] = [];
			for (const [index, corner] of corners.entries()) {
				if (!isOver(corner)) continue;
				const to = corners[index + 1]?.time ?? end - start;
				if (index > 0 && isOver(corners[index - 1])) over.at(-1)!.to = to;
				else over.push({ from: corner.time, to });
			}
			const whole = corners.map((corner): TrackSample => ({ ...corner, score: 1 }));
			let way = simplifyTrack(whole, CLOSE);
			for (let close = CLOSE * 2; way.length > MOST_TURNS; close *= 2) way = simplifyTrack(whole, close);
			return { width, height, picture, way: way.map(({ time, x, y }) => ({ time, x, y })), away, over, lost: Math.round(lost * 10) / 10 };
		}
		return null;
	} finally {
		source.close();
	}
}

const short = (value: number) => String(Math.round(value * 1000) / 1000);

/** One side of the way as an FFmpeg expression of `t`, on even pixels from `least` to `most`: the pieces are halved, so it is quick to work out. */
export function wayExpression(way: readonly Corner[], side: "x" | "y", least: number, most: number): string {
	const piece = (from: number, to: number): string => {
		if (to - from > 1) {
			const middle = (from + to) >> 1;
			return `if(lt(t,${short(way[middle].time)}),${piece(from, middle)},${piece(middle, to)})`;
		}
		const a = way[from], b = way[to], speed = b ? (b[side] - a[side]) / Math.max(1e-3, b.time - a.time) : 0;
		return Math.abs(speed) < 5e-4 ? short(a[side]) : `${short(a[side])}+${short(speed)}*(t-${short(a.time)})`;
	};
	// Not before its first place and not past its last one.
	const last = way.at(-1)!;
	const all = way.length === 1 ? short(last[side]) : `if(lt(t,${short(last.time)}),${piece(0, way.length - 1)},${short(last[side])})`;
	return `clip(2*round((${all})/2),${least},${most})`;
}

const during = (spans: readonly Span[]) => spans.map(({ from, to }) => `gte(t,${short(from)})*lt(t,${short(to)})`).join("+");
/**
 * The FFmpeg filters that cover it: with `fill` wherever it goes, and not while it is out of the picture. Where part
 * of it is out, delogo would draw stripes from what is left of it, so it is blurred there.
 */
export function movingFilter({ width, height, picture, way, away, over }: MovingArea, fill: Exclude<RemoveFill, "background">): string {
	const cover = (each: Exclude<RemoveFill, "background">, enable: string) => {
		const margin = each === "delogo" ? DELOGO_MARGIN : 0;
		return removeFilter({ width, height, enable, x: wayExpression(way, "x", margin, picture.width - margin - width), y: wayExpression(way, "y", margin, picture.height - margin - height) }, each);
	};
	const without = (spans: readonly Span[]) => (spans.length ? `not(${during(spans)})` : "");
	if (fill !== "delogo" || !over.length) return cover(fill, without(away));
	const part = `(${during(over)})${away.length ? `*${without(away)}` : ""}`;
	return `${cover("delogo", without(over))},${cover("blur", part)}`;
}
