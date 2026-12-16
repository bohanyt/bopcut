import { expect, test } from "bun:test";
import {
	addSpeedPoint, changeSpeedPoint, clipSpeed, mutedRampGain, mutedStretches, normalizeRetime, playedSource, rampPreset, rateAtSource,
	removeSpeedPoint, sameRetime, sameSpeed, shiftRetime, slowDownAt, withoutRamp, type RampClip,
} from "@/retime";
import type { RetimeConfig } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";

const s = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const clip = (retime?: RetimeConfig): RampClip => ({ trimStart: s(10), duration: s(20) / (retime?.rate ?? 1), retime });
const points = (retime: RetimeConfig) => (retime.points ?? []).map(({ time, rate }) => [Math.round(time / TICKS_PER_SECOND * 100) / 100, rate]);

test("a stored ramp is in order, within playable speeds, and needs two points", () => {
	expect(normalizeRetime({ rate: 9, points: [{ time: s(4), rate: 99 }, { time: s(1), rate: 0.001, easing: "hold" }, { time: s(4), rate: 2 }], muteRamp: true }))
		.toEqual({ rate: 5, points: [{ time: s(1), rate: 0.01, easing: "hold" }, { time: s(4), rate: 2 }], muteRamp: true });
	expect(normalizeRetime({ rate: 2, maintainPitch: true, points: [{ time: s(1), rate: 3 }], muteRamp: true })).toEqual({ rate: 2, maintainPitch: true });
	expect(withoutRamp(rampPreset({ clip: clip({ rate: 2 }), preset: "slowIn" }))).toEqual({ rate: 2 });
});

test("two speeds are the same when they play the same", () => {
	const ramp: RetimeConfig = { rate: 1, points: [{ time: s(1), rate: 1 }, { time: s(2), rate: 2 }] };
	expect(sameRetime(undefined, { rate: 1, maintainPitch: false })).toBe(true);
	expect(sameRetime(ramp, structuredClone(ramp))).toBe(true);
	expect(sameRetime(ramp, { rate: 1 })).toBe(false);
	expect(sameRetime(ramp, { ...ramp, points: [ramp.points![0], { ...ramp.points![1], rate: 3 }] })).toBe(false);
	expect(sameRetime(ramp, { ...ramp, muteRamp: true })).toBe(false);
	// What they show is the same when only the sound differs.
	expect(sameSpeed(ramp, { ...ramp, muteRamp: true, maintainPitch: true })).toBe(true);
	expect(sameSpeed(ramp, { rate: 1 })).toBe(false);
	expect(shiftRetime(ramp, s(3))).toMatchObject({ points: [{ time: s(4) }, { time: s(5) }] });
});

test("Slow down here eases into a slow second around the moment and back to the speed the clip had", () => {
	const slowed = slowDownAt({ clip: clip({ rate: 2 }), time: s(20) });
	expect(points(slowed)).toEqual([[19.18, 2], [19.7, 0.6], [20.3, 0.6], [20.82, 2]]);
	const speed = clipSpeed({ trimStart: s(10), retime: slowed }, TICKS_PER_SECOND);
	expect(speed.clipAt(20.3 - 10) - speed.clipAt(19.7 - 10)).toBeCloseTo(1, 6);
	// On a ramp it keeps the points outside the slow part, and the speeds around it.
	const twice = slowDownAt({ clip: { ...clip(slowed), duration: s(30) }, time: s(25) });
	expect(points(twice).slice(0, 4)).toEqual(points(slowed));
	expect(points(twice).slice(4)).toEqual([[24.18, 2], [24.7, 0.6], [25.3, 0.6], [25.82, 2]]);
	// Near an edge the slow part moves inside the clip.
	const edge = slowDownAt({ clip: clip(), time: s(10) });
	expect(points(edge)[1]).toEqual([10, 0.3]);
	// On a clip shorter than the slow part it takes half of it.
	const short = slowDownAt({ clip: { trimStart: 0, duration: s(0.2) }, time: s(0.1) });
	expect(points(short).slice(1, 3)).toEqual([[0.05, 0.3], [0.15, 0.3]]);
});

test("the ready-made ramps run from the clip's own speed", () => {
	expect(points(rampPreset({ clip: clip(), preset: "slowIn", time: s(16) }))).toEqual([[15.74, 1], [16.26, 0.3]]);
	expect(points(rampPreset({ clip: clip(), preset: "slowOut" }))).toEqual([[19.74, 0.3], [20.26, 1]]);
	expect(points(rampPreset({ clip: clip(), preset: "fastMiddle" }))).toEqual([[14, 1], [18, 4], [22, 4], [26, 1]]);
	expect(points(rampPreset({ clip: clip({ rate: 2 }), preset: "fastMiddle" }))[1]).toEqual([18, 5]);
	// In place of a ramp, over the same media.
	const ramped = rampPreset({ clip: clip(), preset: "fastMiddle" });
	const now: RampClip = { trimStart: s(10), retime: ramped, duration: clipSpeed({ trimStart: s(10), retime: ramped }).clipAt(s(20)) };
	expect(playedSource(now).to).toBeCloseTo(s(30), 3);
	expect(rampPreset({ clip: now, preset: "slowMoment", time: s(20) })).toEqual(slowDownAt({ clip: clip({ rate: 1 }), time: s(20) }));
});

test("points are added on the curve, stay between their neighbours and can all be taken off", () => {
	const first = addSpeedPoint({ clip: clip(), time: s(15) })!;
	expect(points(first.retime)).toEqual([[10, 1], [15, 1], [30, 1]]);
	expect(first.index).toBe(1);
	const fast = changeSpeedPoint({ retime: first.retime, index: 1, change: { rate: 3, time: s(40) } });
	expect(points(fast)).toEqual([[10, 1], [29.99, 3], [30, 1]]);
	expect(rateAtSource({ clip: { ...clip(fast) }, time: s(29.99) })).toBeCloseTo(3, 4);
	expect(addSpeedPoint({ clip: clip(fast), time: s(29.995) })).toBeNull();
	const two = removeSpeedPoint({ retime: fast, index: 0 });
	expect(points(two)).toHaveLength(2);
	expect(removeSpeedPoint({ retime: two, index: 0 })).toEqual({ rate: 1 });
});

test("a muted ramp is silent only where the speed is not the clip's own, without a click", () => {
	const retime: RetimeConfig = { ...slowDownAt({ clip: clip(), time: s(20) }), muteRamp: true };
	const speed = clipSpeed({ trimStart: s(10), retime });
	const whole: RampClip = { trimStart: s(10), duration: speed.clipAt(s(20)), retime };
	const [silent, ...more] = mutedStretches(whole);
	expect(more).toEqual([]);
	expect(silent.from).toBeCloseTo(speed.clipAt(retime.points![0].time - s(10)), 3);
	expect(silent.to).toBeCloseTo(speed.clipAt(retime.points![3].time - s(10)), 3);
	const { gainAt } = mutedRampGain(whole)!;
	const from = silent.from / TICKS_PER_SECOND;
	expect([from - 0.001, from + 0.005, from + 0.02, silent.to / TICKS_PER_SECOND + 0.001].map(gainAt)).toEqual([1, expect.closeTo(0.5, 6), 0, 1]);
	expect(mutedRampGain({ ...whole, retime: { ...retime, muteRamp: false } })).toBeNull();
	// A clip that ends in slow motion is silent to its end.
	const slowEnd: RetimeConfig = { ...rampPreset({ clip: clip(), preset: "slowIn" }), muteRamp: true };
	const ended: RampClip = { trimStart: s(10), duration: s(30), retime: slowEnd };
	expect(mutedStretches(ended).at(-1)!.to).toBe(s(30));
	expect(mutedRampGain(ended)!.gainAt(30)).toBe(0);
});
