// How the Speed tab draws a speed ramp and moves its points: across, the part of the media the clip plays
// (a point stays put while its speed changes); up, the speed on a log scale, so each doubling is as high.
import { clipSpeed } from "@/retime/curve";
import { MAX_RETIME_RATE, MIN_RETIME_RATE } from "@/retime/rate";
import type { RampClip } from "@/retime/ramp";
import type { SpeedPoint } from "@/timeline/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";
import { snapRate } from "./speed-input";

/** The slowest speed the graph shows; typing still goes below it, and such a point sits on the bottom edge. */
export const RAMP_MIN_RATE = 0.1;
/** The speeds with a line and a label. */
export const RAMP_GRID = [4, 2, 1, 0.5, 0.25] as const;
/** The graph's drawing box is this wide, stretched to the panel. */
export const RAMP_WIDTH = 1000;
const SAMPLES = 120;
const OCTAVES = Math.log(MAX_RETIME_RATE / RAMP_MIN_RATE);
/** How close, in pixels, a dragged point settles on 1x, the clip's ends and the playhead. */
const SNAP_PX = 5;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The moments of the media at the graph's left and right edge. */
export interface RampView { from: number; to: number }
const spanOf = ({ from, to }: RampView) => Math.max(1, to - from);

/** Down the graph, 0 (the fastest) to 1 (the slowest it shows). */
export function rateToY(rate: number): number {
	return clamp(Math.log(MAX_RETIME_RATE / rate) / OCTAVES, 0, 1);
}

/** Across the graph, 0 to 1. */
export function timeToX(view: RampView, time: number): number {
	return clamp((time - view.from) / spanOf(view), 0, 1);
}

export function xToTime(view: RampView, x: number): number {
	return view.from + clamp(x, 0, 1) * spanOf(view);
}

/** A point with its place among all the points of its ramp. */
export interface PlacedPoint { index: number; point: SpeedPoint }

/**
 * The points on the part of the media the clip plays. A split or a trim leaves points outside it. A clip's
 * end lies on a frame, so a point less than a frame past it counts.
 */
export function playedPoints(points: readonly SpeedPoint[], played: RampView): PlacedPoint[] {
	return points.flatMap((point, index) => {
		const frame = (TICKS_PER_SECOND / 24) * point.rate;
		return point.time >= played.from - frame && point.time <= played.to + frame ? [{ index, point }] : [];
	});
}

/** The points the graph shows: those the clip plays and, zoomed in, only the ones within the view. */
export function pointsInView(points: readonly SpeedPoint[], played: RampView, view: RampView): PlacedPoint[] {
	return playedPoints(points, played).filter(({ point }) =>
		(point.time >= view.from || view.from === played.from) && (point.time <= view.to || view.to === played.to));
}

/** The least of the media the graph zooms in to. */
const MIN_SPAN = TICKS_PER_SECOND / 4;

/** A view of `span` around a moment, moved inwards to stay in the part the clip plays; null for all of it. */
function viewAround({ center, span, played }: { center: number; span: number; played: RampView }): RampView | null {
	const wanted = Math.max(MIN_SPAN, span);
	if (wanted >= spanOf(played)) return null;
	const from = clamp(center - wanted / 2, played.from, played.to - wanted);
	return { from, to: from + wanted };
}

/**
 * Where the graph opens: on the part that changes speed when that is short beside the clip (a second of
 * slow motion in a minute would be one dot), else null for the whole clip.
 */
export function rampFocus(points: readonly SpeedPoint[], played: RampView): RampView | null {
	const changing = playedPoints(points, played).filter(({ index, point }) =>
		[points[index - 1], points[index + 1]].some((next) => next && next.rate !== point.rate));
	if (!changing.length) return null;
	const [first, last] = [changing[0].point.time, changing[changing.length - 1].point.time];
	const span = (last - first) * 2;
	return span >= spanOf(played) / 2 ? null : viewAround({ center: (first + last) / 2, span, played });
}

/** The view `factor` times closer (below 1: farther) around a moment of the media; null for the whole clip. */
export function zoomView({ view, played, center, factor }: { view: RampView; played: RampView; center: number; factor: number }): RampView | null {
	return viewAround({ center, span: spanOf(view) / factor, played });
}

/** A zoomed view on the clip as it is now (its end moves a little with each speed); all of it when a trim took most of the view away. */
export function viewOn(zoom: RampView | null, played: RampView): RampView {
	if (!zoom) return played;
	const view = { from: Math.max(zoom.from, played.from), to: Math.min(zoom.to, played.to) };
	return view.to - view.from < spanOf(zoom) / 2 ? played : view;
}

/** Whether the view can get closer still. */
export const canZoomIn = (view: RampView) => spanOf(view) > MIN_SPAN;

/** The speed of a clip across the view, as an SVG path `height` high. */
export function rampPath({ clip, view, height }: { clip: RampClip; view: RampView; height: number }): string {
	const curve = clipSpeed(clip);
	const times = Array.from({ length: SAMPLES + 1 }, (_, step) => xToTime(view, step / SAMPLES));
	// Both sides of each point too: a held speed ends in a step, not a slope.
	for (const { time } of clip.retime?.points ?? []) {
		for (const side of [time - 2, time + 2]) if (side > view.from && side < view.to) times.push(side);
	}
	return times.sort((a, b) => a - b).map((time, step) => {
		const rate = curve.rateAt(curve.clipAt(time - clip.trimStart));
		return `${step === 0 ? "M" : "L"}${(timeToX(view, time) * RAMP_WIDTH).toFixed(1)} ${(rateToY(rate) * height).toFixed(1)}`;
	}).join(" ");
}

/** The moment of the media under the playhead (`time` on the timeline), or null when it is not on the clip. */
export function playheadSource(clip: RampClip & { startTime: number }, time: number): number | null {
	const at = time - clip.startTime;
	return at < 0 || at > clip.duration ? null : clip.trimStart + clipSpeed(clip).sourceAt(at);
}

/** How far into the clip (seconds) a moment of its media plays. */
export function secondsIntoClip(clip: RampClip, time: number): number {
	return Math.max(0, clipSpeed(clip).clipAt(time - clip.trimStart) / TICKS_PER_SECOND);
}

/** The point already at a moment of the media (within 1/30 s), so a second one is not put on top of it. */
export function pointAt(points: readonly SpeedPoint[], time: number): number | null {
	const index = points.findIndex((point) => Math.abs(point.time - time) <= TICKS_PER_SECOND / 30);
	return index === -1 ? null : index;
}

/**
 * A point dragged `dx`, `dy` pixels on a graph `width` by `height` from where it was. It settles on 1x, the
 * clip's ends and `playhead` when near them; `fine` (Shift) moves it a fifth as far, without settling.
 */
export function dragPoint({ start, dx, dy, width, height, view, playhead = null, fine }: {
	start: SpeedPoint;
	dx: number;
	dy: number;
	width: number;
	height: number;
	view: RampView;
	playhead?: number | null;
	fine: boolean;
}): { time: MediaTime; rate: number } {
	const scale = fine ? 0.2 : 1;
	const perPixel = spanOf(view) / Math.max(1, width);
	let time = clamp(start.time + dx * scale * perPixel, Math.min(view.from, start.time), Math.max(view.to, start.time));
	// A typed speed below the graph stays until the point is dragged up.
	let rate = clamp(start.rate * Math.exp((-dy * scale * OCTAVES) / Math.max(1, height)), Math.min(RAMP_MIN_RATE, start.rate), MAX_RETIME_RATE);
	if (!fine) {
		const near = [view.from, view.to, ...(playhead === null ? [] : [playhead])].find((stop) => Math.abs(stop - time) <= SNAP_PX * perPixel);
		time = near ?? time;
		if (Math.abs(rateToY(rate) - rateToY(1)) * height <= SNAP_PX) rate = 1;
	}
	return { time: Math.round(time) as MediaTime, rate: snapRate({ value: rate }) };
}

/**
 * A point after a key on it: left and right move it a hundredth of the graph (at least 1/30 s), up and down
 * change its speed by 0.05x, or 0.25x with Shift. Null for other keys; Shift+left and right stay the editor's.
 */
export function nudgePoint({ point, key, shift, view }: { point: SpeedPoint; key: string; shift: boolean; view: RampView }): Partial<SpeedPoint> | null {
	if ((key === "ArrowLeft" || key === "ArrowRight") && !shift) {
		const step = Math.max(TICKS_PER_SECOND / 30, spanOf(view) / 100);
		const time = point.time + (key === "ArrowLeft" ? -step : step);
		return { time: Math.round(clamp(time, Math.min(view.from, point.time), Math.max(view.to, point.time))) as MediaTime };
	}
	if (key === "ArrowUp" || key === "ArrowDown") {
		const step = shift ? 0.25 : 0.05;
		const rate = point.rate + (key === "ArrowUp" ? step : -step);
		return { rate: snapRate({ value: Math.max(MIN_RETIME_RATE, rate) }) };
	}
	return null;
}
