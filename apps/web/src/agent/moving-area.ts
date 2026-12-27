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
/** The most turns of the way, and the most spans of one kind: Windows takes 32,767 characters in a command line, and the way is in it six times. */
const MOST_TURNS = 80;
const MOST_SPANS = 20;
/** Followed from the area's middle, or when that is plain, from one of these places in it (shares of its size). */
const PLACES = [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7], [0.5, 0.2], [0.5, 0.8], [0.15, 0.5], [0.85, 0.5]];
/** Pixels more on each side: the corner goes to even pixels, and the way is made of straight pieces. */
const SPARE = 3;
/** What is lost with the area this close to the edge of the picture (a share of the area) has left it. */
const AT_EDGE = 0.1;

type Size = { width: number; height: number };
/** The point this near to the edge of the picture (a share of the longer side) is about to leave it, or just came in. */
const NEAR_EDGE = 0.04;
/** A place this far off (a share of the longer side) is another place, not the same one found a little beside it. */
const ELSEWHERE = 0.01;
/** delogo fills from the pixels around the area, so it stays off the picture's edges. */
const DELOGO_MARGIN = 2;
/** So many places tell how fast it goes as it leaves the picture. */
const PACE = 5;

/** What lasts until the range ends has no end: its last frame can be a little after it. */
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
	/** Seconds in which it was not found and did not leave the picture either: the cover may be in the wrong place then. */
	lost: number;
};

/**
 * Marks as lost what is not it, from the place it was picked at (first) on: as it leaves the picture, something that
 * looks a little like it further inside can be taken for it, from one look to the next, and that stands still. What
 * really comes back in was not found for a while, or moves.
 */
function loseLookalikes(places: { x: number; y: number; lost: boolean }[], { width, height }: Size): void {
	const longest = Math.max(width, height);
	const apart = (one: { x: number; y: number }, other: { x: number; y: number }) => ({ x: (other.x - one.x) * width, y: (other.y - one.y) * height });
	const isElsewhere = (one: { x: number; y: number }, other: { x: number; y: number }) => Math.hypot(...Object.values(apart(one, other))) > ELSEWHERE * longest;
	let step = { x: 0, y: 0 }, last = places[0], isNext = true;
	for (let index = 1; index < places.length; index++) {
		const place = places[index];
		if (place.lost) { isNext = false; continue; }
		const next = apart(last, place);
		if (isNext && nearEdge(last, { width, height }) && isElsewhere(last, place) && next.x * step.x + next.y * step.y < 0) {
			let end = index;
			while (end + 1 < places.length && !places[end + 1].lost) end++;
			const run = places.slice(index, end + 1);
			if (run.every((other) => !isElsewhere(place, other))) {
				for (const other of run) other.lost = true;
				index = end;
				continue;
			}
		}
		[step, last, isNext] = [next, place, true];
	}
}

const nearEdge = ({ x, y }: { x: number; y: number }, { width, height }: Size) =>
	Math.min(Math.min(x, 1 - x) * width, Math.min(y, 1 - y) * height) < NEAR_EDGE * Math.max(width, height);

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
export async function followArea({ file, picture, area, fill, at, start, begins = start, end, ffmpeg, signal, source = fileGray({ file, media: picture, ffmpeg }) }: {
	file: string; picture: Size; area: RemoveArea; fill: RemoveFill; at: number; start: number; /** The file's first picture, when that is after `start`. */ begins?: number; end: number; ffmpeg?: string[]; signal: AbortSignal; source?: GraySource;
}): Promise<MovingArea | null> {
	const margin = fill === "delogo" ? DELOGO_MARGIN : 0, seconds = end - start;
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
			loseLookalikes([{ ...point, lost: false }, ...seen.after], picture);
			loseLookalikes([{ ...point, lost: false }, ...seen.before.toReversed()], picture);
			const found = [...seen.before.map((place, index) => ({ ...place, time: before[index] })), { ...point, scale: 1, lost: false, time: at }, ...seen.after.map((place, index) => ({ ...place, time: after[index] }))];
			const largest = found.reduce((most, { scale, lost }) => (lost ? most : Math.max(most, scale)), 1);
			const widest = picture.width - 2 * margin, highest = picture.height - 2 * margin;
			let width = Math.min(even(area.width * largest) + 2 * SPARE, widest), height = Math.min(even(area.height * largest) + 2 * SPARE, highest);
			// The whole area around the point that was followed, as large as it is there, in the middle of the cover.
			const corners = found.map(({ x, y, scale, lost, time }) => {
				const middle = { x: x * picture.width + area.width * scale * (0.5 - across), y: y * picture.height + area.height * scale * (0.5 - down) };
				return { time: time - start, x: middle.x - width / 2, y: middle.y - height / 2, lost, out: false };
			});
			const atEdge = (index: number) => {
				const { x, y } = corners[index];
				return nearEdge(found[index], picture) || x < width * AT_EDGE || y < height * AT_EDGE || x + width > picture.width - width * AT_EDGE || y + height > picture.height - height * AT_EDGE;
			};
			let lost = 0;
			for (let from = 0; from < corners.length; from++) {
				if (!corners[from].lost) continue;
				let to = from;
				while (to + 1 < corners.length && corners[to + 1].lost) to++;
				// Before the file's first picture there is nothing to find.
				const missed = Math.max(0, (corners[to + 1]?.time ?? seconds) - Math.max(corners[from].time, begins - start));
				const left = from > 0 ? corners[from - 1] : undefined, back = corners.at(to + 1 < corners.length ? to + 1 : corners.length);
				const leaves = !!left && atEdge(from - 1), comes = !!back && atEdge(to + 1);
				if (!(left ? leaves : comes)) {
					// Lost inside the picture: the cover stays where it was last.
					lost += missed;
					const { x, y } = (left ?? back)!;
					for (let index = from; index <= to; index++) Object.assign(corners[index], { x, y });
				} else {
					// Lost at the edge of the picture: it goes on out of it as fast as it went (and comes in as fast as it
					// comes), and is out once all of it is. Meanwhile the cover waits where it was last.
					if (back && !comes) lost += missed;
					const goingOut = left && pace(corners.slice(0, from)), comingIn = back && pace(corners.slice(to + 1, to + 1 + PACE).reverse());
					let waits = left ?? back!;
					for (let index = from; index <= to; index++) {
						const { time } = corners[index];
						const at = [goingOut?.(time), comingIn?.(time)].find((corner) => corner && corner.x > -width && corner.y > -height && corner.x < picture.width && corner.y < picture.height);
						Object.assign(corners[index], at ?? { x: waits.x, y: waits.y }, { out: !at });
						waits = corners[index];
					}
				}
				from = to;
			}
			const whole = corners.map((corner): TrackSample => ({ ...corner, score: 1 }));
			let close = CLOSE, way = simplifyTrack(whole, close);
			while (way.length > MOST_TURNS) way = simplifyTrack(whole, (close *= 2));
			// With a coarser way the cover is as much larger, so what it covers stays under it.
			const more = { x: Math.min(widest, width + even(2 * (close - CLOSE))) - width, y: Math.min(highest, height + even(2 * (close - CLOSE))) - height };
			[width, height] = [width + more.x, height + more.y];
			const placed = corners.map((corner) => ({ ...corner, x: corner.x - more.x / 2, y: corner.y - more.y / 2 }));
			const spansOf = (holds: (corner: (typeof placed)[number]) => boolean) => {
				const spans: Span[] = [];
				for (const [index, corner] of placed.entries()) {
					if (!holds(corner)) continue;
					const to = placed[index + 1]?.time ?? Number.POSITIVE_INFINITY;
					if (index > 0 && holds(placed[index - 1])) spans.at(-1)!.to = to;
					else spans.push({ from: corner.time, to });
				}
				return spans;
			};
			// Too many times out: covered in the shortest of them, where nothing is, rather than not covered once too often.
			const away = spansOf(({ out }) => out).sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, MOST_SPANS).sort((a, b) => a.from - b.from);
			const over = joined(spansOf(({ x, y, out }) => out || x < margin || y < margin || x > picture.width - margin - width || y > picture.height - margin - height));
			return {
				width, height, picture, away, over, lost: Math.round(lost * 10) / 10,
				way: way.map(({ time, x, y }) => ({ time, x: x - more.x / 2, y: y - more.y / 2 })),
			};
		}
		return null;
	} finally {
		source.close();
	}
}

/** Spans near each other as one, until there are few enough. */
function joined(spans: Span[]): Span[] {
	let all = spans;
	for (let gap = 0.25; all.length > MOST_SPANS || gap === 0.25; gap *= 2) {
		all = all.reduce<Span[]>((before, span) => {
			const last = before.at(-1);
			if (last && span.from - last.to < gap) last.to = span.to;
			else before.push({ ...span });
			return before;
		}, []);
	}
	return all;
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

const during = (spans: readonly Span[]) =>
	spans.map(({ from, to }) => (to === Number.POSITIVE_INFINITY ? `gte(t,${short(from)})` : `gte(t,${short(from)})*lt(t,${short(to)})`)).join("+");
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
