import { describe, expect, test } from "bun:test";
import { clipSpeed, isRetimed, speedCurve } from "@/retime";
import type { RetimeConfig, SpeedEasing } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm/ticks";

const s = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const ramp = (...points: [at: number, rate: number, easing?: SpeedEasing][]): RetimeConfig =>
	({ rate: 1, points: points.map(([at, rate, easing]) => ({ time: s(at), rate, ...(easing && { easing }) })) });
/** 1x, 4x, 0.3x and back. */
const story = ramp([2, 1], [4, 4], [6, 4], [8, 0.3], [9, 0.3], [10, 1]);

describe("a speed ramp", () => {
	test("plays the area under its curve", () => {
		// Evenly from 1x to 3x over 4 s of the media: 2 s of the clip, at 2x on average.
		const speed = speedCurve({ retime: ramp([0, 1, "linear"], [4, 3]), trimStart: 0, unit: TICKS_PER_SECOND });
		expect(speed.clipAt(4)).toBeCloseTo(2, 9);
		expect(speed.sourceAt(1)).toBeCloseTo(1.5, 9);
		expect(speed.rateAt(1)).toBeCloseTo(2, 9);
		// Past the last point the speed stays.
		expect(speed.sourceAt(3)).toBeCloseTo(7, 9);
		// Before the first one too.
		expect(speed.sourceAt(-1)).toBeCloseTo(-1, 9);
	});

	test("holds a speed until the next point", () => {
		const speed = speedCurve({ retime: ramp([0, 2, "hold"], [4, 0.5]), trimStart: 0, unit: TICKS_PER_SECOND });
		expect(speed.clipAt(4)).toBeCloseTo(2, 9);
		expect(speed.rateAt(1.999)).toBe(2);
		expect(speed.rateAt(2)).toBe(0.5);
		expect(speed.sourceAt(4)).toBeCloseTo(5, 9);
	});

	test("goes from 1x to 4x to 0.3x to 1x without a jump in the picture or the speed", () => {
		const speed = speedCurve({ retime: story, trimStart: 0, unit: TICKS_PER_SECOND });
		const length = speed.clipAt(12);
		const step = 1 / 600;
		let last = { source: speed.sourceAt(0), rate: speed.rateAt(0) };
		for (let at = step; at < length; at += step) {
			const now = { source: speed.sourceAt(at), rate: speed.rateAt(at) };
			// The picture moves by the speed there, and the speed changes a little at a time.
			expect(now.source - last.source).toBeGreaterThan(0);
			expect(now.source - last.source).toBeCloseTo((now.rate + last.rate) / 2 * step, 5);
			expect(Math.abs(now.rate - last.rate)).toBeLessThan(0.05);
			last = now;
		}
		expect(speed.maxRate).toBe(4);
		expect(speed.minRate).toBe(0.3);
	});

	test("finds the clip time of every moment of the media", () => {
		for (const easing of ["smooth", "linear", "hold"] as const) {
			const speed = speedCurve({ retime: ramp([1, 1, easing], [3, 5, easing], [6, 0.01, easing], [6.5, 2]), trimStart: s(0.5) / TICKS_PER_SECOND, unit: TICKS_PER_SECOND });
			for (let source = -0.5; source < 8; source += 0.037) expect(speed.sourceAt(speed.clipAt(source))).toBeCloseTo(source, 8);
		}
	});

	test("a clip that starts later in the media goes on along the same ramp", () => {
		const whole = clipSpeed({ trimStart: 0, retime: story });
		for (const cut of [1, 2.2, 3, 4.5, 6.1].map((at) => Math.round(whole.clipAt(s(at))))) {
			const trimStart = Math.round(whole.sourceAt(cut));
			const rest = clipSpeed({ trimStart, retime: story });
			for (const at of [0, 0.1, 0.7, 2, 5]) {
				// Within the half tick that the trim is rounded by, at most this far apart in a clip at 4x.
				expect(Math.abs(trimStart + rest.sourceAt(s(at)) - whole.sourceAt(cut + s(at)))).toBeLessThan(8);
			}
		}
	});

	test("points at one moment make a jump, and a single point is one speed", () => {
		const jump = speedCurve({ retime: ramp([2, 1], [2, 3]), trimStart: 0, unit: TICKS_PER_SECOND });
		expect(jump.sourceAt(3)).toBeCloseTo(5, 9);
		expect(speedCurve({ retime: ramp([2, 2]), trimStart: 0 }).sourceAt(10)).toBeCloseTo(20, 9);
	});

	test("points that cannot be played, or are out of order, do not break a clip", () => {
		const points = [{ time: s(4), rate: 3 }, { rate: 2 }, { time: NaN, rate: 2 }, { time: s(2), rate: 0 }, null, { time: s(0), rate: 1 }] as never;
		const speed = speedCurve({ retime: { rate: 1, points }, trimStart: 0, unit: TICKS_PER_SECOND });
		expect(speed.sourceAt(2)).toBeCloseTo(4, 9);
		expect(speed.clipAt(4)).toBeCloseTo(2, 9);
		expect(speedCurve({ retime: { rate: 2, points: [{ rate: 1 }] as never }, trimStart: 0 }).sourceAt(3)).toBe(6);
	});

	test("counts as another speed than normal", () => {
		expect(isRetimed(undefined)).toBe(false);
		expect(isRetimed({ rate: 1, maintainPitch: true })).toBe(false);
		expect(isRetimed({ rate: 2 })).toBe(true);
		expect(isRetimed(story)).toBe(true);
	});
});
