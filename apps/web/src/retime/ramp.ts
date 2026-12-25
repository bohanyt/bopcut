// Making and changing a speed ramp: its points, the ready-made ramps and "Slow down here" (pure).
import type { RetimeConfig, SpeedEasing, SpeedPoint } from "@/timeline/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";
import { hasSpeedRamp, playablePoints, speedCurve } from "./curve";
import { clampRetimeRate, MAX_RETIME_RATE, MIN_RETIME_RATE } from "./rate";

export const SPEED_EASINGS: readonly SpeedEasing[] = ["smooth", "linear", "hold"];
export const MAX_SPEED_POINTS = 64;
/** The closest two points may be, in ticks of the media. */
export const MIN_POINT_GAP = TICKS_PER_SECOND / 100;

const ticks = (time: number) => Math.round(time) as MediaTime;

/**
 * A speed as it is stored: speeds within what a clip can play, the points in time order with one per
 * moment (the last given), and no ramp with fewer than two points.
 */
export function normalizeRetime(retime: RetimeConfig): RetimeConfig {
	const { points, muteRamp, ...rest } = retime;
	const base = { ...rest, rate: clampRetimeRate({ rate: retime.rate }) };
	const byTime = new Map<number, SpeedPoint>();
	for (const { time, rate, easing } of playablePoints(points ?? [])) {
		byTime.set(ticks(time), { time: ticks(time), rate: clampRetimeRate({ rate }), ...(easing && SPEED_EASINGS.includes(easing) && { easing }) });
	}
	if (byTime.size < 2) return base;
	return { ...base, points: [...byTime.values()].slice(0, MAX_SPEED_POINTS), ...(muteRamp && { muteRamp: true }) };
}

/** Whether two clips play at the same speed everywhere, with the same pitch and silence. */
export function sameRetime(a: RetimeConfig | undefined, b: RetimeConfig | undefined): boolean {
	return sameSpeed(a, b) && !!a?.maintainPitch === !!b?.maintainPitch && (!a?.points?.length || !!a.muteRamp === !!b?.muteRamp);
}

/** Whether two clips show the same moments at the same times, whatever they do with the sound. */
export function sameSpeed(a: RetimeConfig | undefined, b: RetimeConfig | undefined): boolean {
	if (a === b) return true;
	const from = a?.points ?? [];
	const to = b?.points ?? [];
	return (a?.rate ?? 1) === (b?.rate ?? 1) && from.length === to.length
		&& from.every((point, index) => point.time === to[index].time && point.rate === to[index].rate && (point.easing ?? "smooth") === (to[index].easing ?? "smooth"));
}

/** The same ramp on media whose moments are `offset` ticks later than before (a file cut from the old one, or another one). */
export function shiftRetime<T extends RetimeConfig | undefined>(retime: T, offset: number): T {
	if (!hasSpeedRamp(retime) || offset === 0) return retime;
	return { ...retime, points: retime.points.map((point) => ({ ...point, time: ticks(point.time + offset) })) };
}

/**
 * The same ramp on media that plays backwards: a moment `time` of the old media is `mirror - time` of the new
 * one, so each picture keeps its speed. A speed that jumped at a point (easing "hold") jumps there still, within
 * MIN_POINT_GAP.
 */
export function reverseRetime<T extends RetimeConfig | undefined>(retime: T, mirror: number): T {
	if (!hasSpeedRamp(retime)) return retime;
	const old = playablePoints(retime.points);
	const points: SpeedPoint[] = [];
	for (let index = old.length - 1; index >= 0; index--) {
		const { time, rate } = old[index];
		const before = old[index - 1];
		const at = mirror - time;
		if (before?.easing === "hold" && before.rate !== rate) {
			// Until here at this point's speed, then at once at the one held before it.
			const gap = Math.min(MIN_POINT_GAP, (time - before.time) / 2);
			points.push({ time: ticks(at), rate, easing: "linear" }, { time: ticks(at + gap), rate: before.rate, easing: "hold" });
		} else {
			points.push({ time: ticks(at), rate, ...(before?.easing && { easing: before.easing }) });
		}
	}
	return { ...retime, points };
}

/** What of its media a clip plays: from its trim start, for its length. */
export interface RampClip {
	trimStart: number;
	duration: number;
	retime?: RetimeConfig;
}

/** The speed of the clip at a moment of its media. */
export function rateAtSource({ clip: { trimStart, retime }, time }: { clip: RampClip; time: number }): number {
	const curve = speedCurve({ retime, trimStart });
	return curve.constant ?? curve.rateAt(curve.clipAt(time - trimStart));
}

/** The first and the last moment of the media that the clip plays. */
export function playedSource({ trimStart, duration, retime }: RampClip): { from: number; to: number } {
	return { from: trimStart, to: trimStart + speedCurve({ retime, trimStart }).sourceAt(duration) };
}

const withPoints = (retime: RetimeConfig | undefined, points: SpeedPoint[]): RetimeConfig => normalizeRetime({ rate: 1, ...retime, points });

/** The clip's points; for one without a ramp, its start and its end at its speed. */
function pointsOf(clip: RampClip): SpeedPoint[] {
	if (hasSpeedRamp(clip.retime)) return clip.retime.points;
	const { from, to } = playedSource(clip);
	const rate = clampRetimeRate({ rate: clip.retime?.rate ?? 1 });
	return [{ time: ticks(from), rate }, { time: ticks(to), rate }];
}

/**
 * A new point at a moment of the media, at the speed the clip has there (or `rate`), moved off the points
 * it would sit on. A clip without a ramp gets one, with a point at its start and one at its end.
 */
export function addSpeedPoint({ clip, time, rate = rateAtSource({ clip, time }) }: { clip: RampClip; time: number; rate?: number }): { retime: RetimeConfig; index: number } | null {
	const points = pointsOf(clip);
	if (points.length >= MAX_SPEED_POINTS) return null;
	const after = points.findIndex((point) => point.time > time);
	const index = after === -1 ? points.length : after;
	const low = index > 0 ? points[index - 1].time + MIN_POINT_GAP : -Infinity;
	const high = index < points.length ? points[index].time - MIN_POINT_GAP : Infinity;
	if (low > high) return null;
	const easing = points[index - 1]?.easing;
	const point: SpeedPoint = { time: ticks(Math.min(high, Math.max(low, time))), rate: clampRetimeRate({ rate }), ...(easing && { easing }) };
	return { retime: withPoints(clip.retime, points.toSpliced(index, 0, point)), index };
}

/** The ramp with one point changed. It stays between its neighbours. */
export function changeSpeedPoint({ retime, index, change }: { retime: RetimeConfig; index: number; change: Partial<SpeedPoint> }): RetimeConfig {
	const points = retime.points ?? [];
	const point = points[index];
	if (!point) return retime;
	const low = index > 0 ? points[index - 1].time + MIN_POINT_GAP : -Infinity;
	const high = index + 1 < points.length ? points[index + 1].time - MIN_POINT_GAP : Infinity;
	const time = change.time === undefined || low > high ? point.time : ticks(Math.min(high, Math.max(low, change.time)));
	return withPoints(retime, points.with(index, { ...point, ...change, time }));
}

/** The ramp without one point; without its last two, the clip's one speed. */
export function removeSpeedPoint({ retime, index }: { retime: RetimeConfig; index: number }): RetimeConfig {
	return withPoints(retime, (retime.points ?? []).toSpliced(index, 1));
}

/** The clip without its ramp: back to its one speed. */
export function withoutRamp(retime: RetimeConfig): RetimeConfig {
	return normalizeRetime({ ...retime, points: undefined });
}

/** How slow a slow part is, beside the speed around it, and how long it and the way there last (seconds of the clip). */
const SLOW = 0.3;
const SLOW_SECONDS = 1;
const EASE_SECONDS = 0.4;
const FAST = 4;
const times = (rate: number, factor: number) => Math.min(MAX_RETIME_RATE, Math.max(MIN_RETIME_RATE, rate * factor));

/**
 * A slow part around a moment of the media ("Slow down here"): it eases in, plays at under a third of the
 * speed for a second and eases out to the speed the clip had. Points it covers go; the rest of a ramp stays.
 */
export function slowDownAt({ clip, time }: { clip: RampClip; time: number }): RetimeConfig {
	const slow = times(rateAtSource({ clip, time }), SLOW);
	const played = playedSource(clip);
	// The whole slow part fits the clip: near an edge it moves inwards, on a short clip it gets shorter.
	const half = Math.min((SLOW_SECONDS * TICKS_PER_SECOND * slow) / 2, (played.to - played.from) / 4);
	const middle = Math.min(played.to - half, Math.max(played.from + half, time));
	const edge = (side: -1 | 1) => {
		const near = middle + side * half;
		const rate = rateAtSource({ clip, time: near });
		const far = near + side * EASE_SECONDS * TICKS_PER_SECOND * ((rate + slow) / 2);
		return { near, far, rate: rateAtSource({ clip, time: far }) };
	};
	const before = edge(-1);
	const after = edge(1);
	const kept = hasSpeedRamp(clip.retime) ? clip.retime.points.filter(({ time: at }) => at < before.far || at > after.far) : [];
	return withPoints(clip.retime, [
		...kept,
		{ time: ticks(before.far), rate: before.rate }, { time: ticks(before.near), rate: slow },
		{ time: ticks(after.near), rate: slow }, { time: ticks(after.far), rate: after.rate },
	]);
}

export const RAMP_PRESETS = ["slowIn", "slowOut", "fastMiddle", "slowMoment"] as const;
export type RampPreset = (typeof RAMP_PRESETS)[number];

/**
 * A ready-made ramp from the clip's one speed, in place of the ramp it has: into slow motion or out of it
 * at `time` (a moment of the media; its middle when the clip does not play it), faster in the middle, or a
 * slow part around `time`.
 */
export function rampPreset({ clip, preset, time }: { clip: RampClip; preset: RampPreset; time?: number }): RetimeConfig {
	const { from, to } = playedSource(clip);
	const flat = { ...clip, retime: clip.retime && withoutRamp(clip.retime), duration: to - from };
	const base = clampRetimeRate({ rate: clip.retime?.rate ?? 1 });
	const middle = (from + to) / 2;
	const moment = time !== undefined && time > from && time < to ? time : middle;
	if (preset === "slowMoment") return slowDownAt({ clip: { ...flat, duration: (to - from) / base }, time: moment });
	if (preset === "fastMiddle") {
		const at = (share: number) => ticks(from + (to - from) * share);
		const fast = times(base, FAST);
		return withPoints(flat.retime, [{ time: at(0.2), rate: base }, { time: at(0.4), rate: fast }, { time: at(0.6), rate: fast }, { time: at(0.8), rate: base }]);
	}
	const slow = times(base, SLOW);
	const ease = Math.min(EASE_SECONDS * 2 * TICKS_PER_SECOND * ((base + slow) / 2), (to - from) / 2);
	const start = Math.min(to - ease, Math.max(from, moment - ease / 2));
	const [first, last] = preset === "slowIn" ? [base, slow] : [slow, base];
	return withPoints(flat.retime, [{ time: ticks(start), rate: first }, { time: ticks(start + ease), rate: last }]);
}

/** How long a muted ramp takes to go silent and to come back, in seconds: no click. */
const MUTE_FADE_SECONDS = 0.01;

/**
 * The gain of a clip that is silent on its ramp, by seconds from its start, with the moments it bends at;
 * null for a clip that is heard throughout.
 */
export function mutedRampGain(clip: RampClip): { gainAt: (seconds: number) => number; bends: number[] } | null {
	const length = clip.duration / TICKS_PER_SECOND;
	const silent = mutedStretches(clip).map(({ from, to }) => ({ from: from / TICKS_PER_SECOND, to: to / TICKS_PER_SECOND }));
	if (!silent.length) return null;
	const inside = (seconds: number, { from, to }: { from: number; to: number }) =>
		Math.min(from <= 0 ? Infinity : seconds - from, to >= length ? Infinity : to - seconds);
	return {
		gainAt: (seconds) => {
			const stretch = silent.find(({ from, to }) => seconds >= from && seconds <= to);
			return stretch ? Math.max(0, 1 - Math.max(0, inside(seconds, stretch)) / MUTE_FADE_SECONDS) : 1;
		},
		bends: silent.flatMap(({ from, to }) => [from, from + MUTE_FADE_SECONDS, to - MUTE_FADE_SECONDS, to]),
	};
}

/** The stretches of the clip that a muted ramp silences, in clip time: where it plays at another speed than its own. */
export function mutedStretches({ trimStart, duration, retime }: RampClip): { from: number; to: number }[] {
	if (!hasSpeedRamp(retime) || !retime.muteRamp) return [];
	const curve = speedCurve({ retime, trimStart });
	const own = clampRetimeRate({ rate: retime.rate });
	const differs = (rate: number) => Math.abs(rate - own) > own * 1e-3;
	const { points } = retime;
	const silent: { from: number; to: number }[] = [];
	const add = (from: number, to: number) => {
		const start = Math.max(0, from);
		const end = Math.min(duration, to);
		if (end <= start) return;
		const last = silent.at(-1);
		if (last && start <= last.to + 1e-9) last.to = end;
		else silent.push({ from: start, to: end });
	};
	const clipAt = (point: SpeedPoint) => curve.clipAt(point.time - trimStart);
	if (differs(points[0].rate)) add(0, clipAt(points[0]));
	for (let index = 0; index + 1 < points.length; index++) {
		const { rate, easing } = points[index];
		if (differs(rate) || (easing !== "hold" && differs(points[index + 1].rate))) add(clipAt(points[index]), clipAt(points[index + 1]));
	}
	if (differs(points[points.length - 1].rate)) add(clipAt(points[points.length - 1]), duration);
	return silent;
}
