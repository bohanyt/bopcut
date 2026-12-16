// A clip's speed over its media: one speed, or a ramp through speed points (pure).
//
// A point sits on a moment of the media, not of the clip, so trims, splits and copies keep the ramp on
// the same pictures without changing it. Between two points the speed changes over the clip's own time;
// the part of the media played is the area under that curve.
import type { RetimeConfig, SpeedEasing, SpeedPoint } from "@/timeline/types";
import { clampRetimeRate } from "./rate";

export const DEFAULT_SPEED_EASING: SpeedEasing = "smooth";

/** The area under each easing from 0 to `u` (both 0 to 1). */
const AREA: Record<SpeedEasing, (u: number) => number> = {
	hold: () => 0,
	linear: (u) => (u * u) / 2,
	smooth: (u) => u * u * u * (1 - u / 2),
};
const EASE: Record<SpeedEasing, (u: number) => number> = {
	hold: () => 0,
	linear: (u) => u,
	smooth: (u) => u * u * (3 - 2 * u),
};

/** The stretch between two points. */
interface Stretch {
	/** Where it starts in the media, and how much of it it plays. */
	source: number;
	span: number;
	/** Where it starts on the ramp's own clock (0 at the first point), and how long it lasts there. */
	clip: number;
	length: number;
	from: number;
	/** The speed it gains on its way. */
	gain: number;
	easing: SpeedEasing;
}

interface Ramp { stretches: Stretch[]; first: number; last: number; firstRate: number; lastRate: number; length: number; maxRate: number; minRate: number }

/** The ramps of the points seen so far: a frame, a pixel of a waveform and a block of sound each ask again. */
const ramps = new WeakMap<readonly SpeedPoint[], Ramp | null>();

/** The points that can be played, in time order: one without a moment or a speed is left out. */
export function playablePoints(points: readonly SpeedPoint[]): SpeedPoint[] {
	return points.filter((point) => Number.isFinite(point?.time) && Number.isFinite(point.rate) && point.rate > 0).sort((a, b) => a.time - b.time);
}

/** Null when none of the points can be played. */
function rampOf(stored: readonly SpeedPoint[]): Ramp | null {
	const known = ramps.get(stored);
	if (known !== undefined) return known;
	const points = playablePoints(stored);
	if (!points.length) {
		ramps.set(stored, null);
		return null;
	}
	const rates = points.map(({ rate }) => clampRetimeRate({ rate }));
	const stretches: Stretch[] = [];
	let clip = 0;
	for (let index = 0; index + 1 < points.length; index++) {
		const span = points[index + 1].time - points[index].time;
		if (!(span > 0)) continue;
		const easing = points[index].easing ?? DEFAULT_SPEED_EASING;
		const from = rates[index];
		const gain = easing === "hold" ? 0 : rates[index + 1] - from;
		const length = span / (from + gain * AREA[easing](1));
		stretches.push({ source: points[index].time, span, clip, length, from, gain, easing });
		clip += length;
	}
	const ramp = {
		stretches, first: points[0].time, last: points[points.length - 1].time, firstRate: rates[0], lastRate: rates[rates.length - 1],
		length: clip, maxRate: Math.max(...rates), minRate: Math.min(...rates),
	};
	ramps.set(stored, ramp);
	return ramp;
}

/** The last stretch that starts at or before `value`. */
function stretchAt(stretches: Stretch[], key: "source" | "clip", value: number): Stretch {
	let low = 0;
	let high = stretches.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if (stretches[middle][key] <= value) low = middle;
		else high = middle - 1;
	}
	return stretches[low];
}

/** How far into a stretch (0 to 1 of its length) `share` of its length times its speed has been played. */
function solve({ from, gain, easing }: Stretch, share: number): number {
	if (gain === 0) return share / from;
	const area = AREA[easing];
	const ease = EASE[easing];
	let low = 0;
	let high = 1;
	let u = share / (from + gain * area(1));
	for (let step = 0; step < 60; step++) {
		const miss = from * u + gain * area(u) - share;
		if (Math.abs(miss) < 1e-13) break;
		if (miss > 0) high = u;
		else low = u;
		// Newton's step, or halfway when it leaves what is known to hold the answer.
		const next = u - miss / (from + gain * ease(u));
		u = next > low && next < high ? next : (low + high) / 2;
	}
	return u;
}

/** The media time at `time` on the ramp's clock. */
function sourceOnRamp(ramp: Ramp, time: number): number {
	if (time <= 0) return ramp.first + time * ramp.firstRate;
	if (time >= ramp.length) return ramp.last + (time - ramp.length) * ramp.lastRate;
	const stretch = stretchAt(ramp.stretches, "clip", time);
	const u = (time - stretch.clip) / stretch.length;
	return stretch.source + stretch.length * (stretch.from * u + stretch.gain * AREA[stretch.easing](u));
}

/** The time on the ramp's clock at which the media time `source` plays. */
function clockOnRamp(ramp: Ramp, source: number): number {
	if (source <= ramp.first) return (source - ramp.first) / ramp.firstRate;
	if (source >= ramp.last) return ramp.length + (source - ramp.last) / ramp.lastRate;
	const stretch = stretchAt(ramp.stretches, "source", source);
	return stretch.clip + stretch.length * solve(stretch, (source - stretch.source) / stretch.length);
}

function rateOnRamp(ramp: Ramp, time: number): number {
	if (time <= 0) return ramp.firstRate;
	if (time >= ramp.length) return ramp.lastRate;
	const stretch = stretchAt(ramp.stretches, "clip", time);
	return stretch.from + stretch.gain * EASE[stretch.easing]((time - stretch.clip) / stretch.length);
}

/** Whether the clip's speed is a ramp, not one speed. */
export function hasSpeedRamp(retime: RetimeConfig | undefined): retime is RetimeConfig & { points: SpeedPoint[] } {
	return !!retime?.points?.length;
}

/**
 * How a clip plays its media. Times are from the clip's start, and source times from its trim start; both
 * may lie before them or past its end, where the speed goes on as the ramp has it.
 */
export interface SpeedCurve {
	sourceAt: (clipTime: number) => number;
	clipAt: (sourceTime: number) => number;
	rateAt: (clipTime: number) => number;
	/** The fastest and the slowest it gets anywhere on its media. */
	maxRate: number;
	minRate: number;
	/** The one speed of a clip without a ramp. */
	constant?: number;
}

/** Whether a clip plays at anything but normal speed. */
export function isRetimed(retime: RetimeConfig | undefined): boolean {
	return hasSpeedRamp(retime) || clampRetimeRate({ rate: retime?.rate ?? 1 }) !== 1;
}

/** How a clip plays its media (see speedCurve), in ticks or, with `unit` TICKS_PER_SECOND, in seconds. */
export function clipSpeed(clip: { trimStart: number; retime?: RetimeConfig }, unit = 1): SpeedCurve {
	return speedCurve({ retime: clip.retime, trimStart: clip.trimStart / unit, unit });
}

/** The moment of its media (ticks) at which a clip ends. */
export function clipSourceEnd(clip: { trimStart: number; duration: number; retime?: RetimeConfig }): number {
	return clip.trimStart + clipSpeed(clip).sourceAt(clip.duration);
}

export function speedCurve({ retime, trimStart, unit = 1 }: {
	retime?: RetimeConfig;
	/** Where in the media the curve starts. */
	trimStart: number;
	/** How many ticks one unit of its times has (TICKS_PER_SECOND for seconds). */
	unit?: number;
}): SpeedCurve {
	const ramp = hasSpeedRamp(retime) ? rampOf(retime.points) : null;
	if (!ramp) {
		const rate = clampRetimeRate({ rate: retime?.rate ?? 1 });
		return { sourceAt: (clipTime) => clipTime * rate, clipAt: (sourceTime) => sourceTime / rate, rateAt: () => rate, maxRate: rate, minRate: rate, constant: rate };
	}
	const from = trimStart * unit;
	const start = clockOnRamp(ramp, from);
	return {
		sourceAt: (clipTime) => (sourceOnRamp(ramp, start + clipTime * unit) - from) / unit,
		clipAt: (sourceTime) => (clockOnRamp(ramp, from + sourceTime * unit) - start) / unit,
		rateAt: (clipTime) => rateOnRamp(ramp, start + clipTime * unit),
		maxRate: ramp.maxRate,
		minRate: ramp.minRate,
	};
}
