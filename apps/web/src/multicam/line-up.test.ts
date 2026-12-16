import { describe, expect, test } from "bun:test";
import { makeFft } from "./fft";
import { heard, print, talk } from "./__tests__/recordings";
import { isSure, lineUp, lineUpAll } from "./line-up";

/** One frame of a 30 fps video. */
const FRAME = 1 / 30;

describe("the transform", () => {
	test("gives back what went in, and finds a tone", () => {
		const fft = makeFft(64);
		const re = Float64Array.from({ length: 64 }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / 64));
		const im = new Float64Array(64);
		fft(re, im);
		expect(re[5]).toBeCloseTo(32, 6);
		expect(re[6]).toBeCloseTo(0, 6);
		fft(im, re);
		for (let i = 0; i < 64; i++) expect(re[i] / 64).toBeCloseTo(Math.cos((2 * Math.PI * 5 * i) / 64), 9);
	});
});

describe("a print of a sound", () => {
	test("is the same however the sound comes in", () => {
		const samples = heard(talk(12, 1));
		const whole = print(samples);
		expect(whole.seconds).toBeCloseTo(12, 6);
		expect(whole.frames).toBe(1200);
		for (const piece of [1, 79, 1000]) expect(print(samples, piece)).toEqual(whole);
	});
	test("hears nothing in silence or in an even hum", () => {
		expect(print(new Int16Array(80000)).bands.every((band) => band.every((value) => value === 0))).toBe(true);
		expect(print(new Int16Array(0))).toMatchObject({ seconds: 0, frames: 0 });
	});
});

describe("lining recordings up by their sound", () => {
	const sound = talk(90, 3);
	const camera = print(heard(sound, { from: 5, seconds: 70, noise: 0.02, level: 0.2, dull: 0.6, echo: 0.2, seed: 11 }));
	const recorder = print(heard(sound, { from: 12.345, seconds: 60, seed: 12 }));

	test("finds where the second starts, also between two steps of the print", () => {
		const found = lineUp(camera, recorder);
		expect(found).not.toBeNull();
		expect(Math.abs((found?.offset ?? 0) - 7.345)).toBeLessThan(FRAME / 4);
		expect(found?.agreement).toBeGreaterThan(0.8);
		expect(found?.overlap).toBeCloseTo(60, 0);
		expect(Math.abs(found?.drift ?? 1)).toBeLessThan(0.01);
	});
	test("and the other way round", () => {
		const found = lineUp(recorder, camera);
		expect(Math.abs((found?.offset ?? 0) + 7.345)).toBeLessThan(FRAME / 4);
	});
	test("when they only overlap at their ends", () => {
		const [early, late] = [print(heard(sound, { seconds: 45 })), print(heard(sound, { from: 33.21, seed: 5 }))];
		const found = lineUp(early, late);
		expect(Math.abs((found?.offset ?? 0) - 33.21)).toBeLessThan(FRAME / 4);
		expect(found?.overlap).toBeCloseTo(11.8, 0);
	});
	test("stays within half a frame in a room that echoes loudly", () => {
		const found = lineUp(print(heard(sound, { from: 5, seconds: 70, noise: 0.02, dull: 0.6, echo: 0.5, seed: 11 })), recorder);
		expect(Math.abs((found?.offset ?? 0) - 7.345)).toBeLessThan(FRAME / 2);
	});
	test("half an hour each, with clocks that run apart: within a frame from start to end", () => {
		const long = talk(1800, 77);
		const wide = print(heard(long, { noise: 0.02, dull: 0.5 }));
		const slow = lineUp(wide, print(heard(long, { from: 41.237, seconds: 1700, clock: 1 + 15e-6, echo: 0.2, seed: 2 })));
		const late = lineUp(wide, print(heard(long, { from: 600.011, seconds: 1200, level: 0.1, seed: 4 })));
		expect(Math.abs((slow?.offset ?? 0) - 41.237)).toBeLessThan(FRAME);
		expect(slow?.drift).toBeCloseTo(0.0255, 2);
		expect(Math.abs((late?.offset ?? 0) - 600.011)).toBeLessThan(FRAME / 4);
		expect(Math.min(slow?.agreement ?? 0, late?.agreement ?? 0)).toBeGreaterThan(0.9);
	}, 60000);
	test("says it is not sure about recordings of different moments", () => {
		for (let seed = 20; seed < 40; seed++) {
			const other = print(heard(talk(60, seed)));
			for (const found of [lineUp(camera, other), lineUp(recorder, other), lineUp(other, print(heard(sound, { from: seed, seconds: 6 })))]) expect(found && isSure(found) ? found : null).toBeNull();
		}
	});
	test("is sure about six seconds they share", () => {
		const found = lineUp(camera, print(heard(sound, { from: 40, seconds: 6, noise: 0.01, seed: 8 })));
		expect(found && isSure(found)).toBe(true);
		expect(Math.abs((found?.offset ?? 0) - 35)).toBeLessThan(FRAME / 2);
	});
	test("several at once: one that only shares a moment with another follows that one, a stranger is on its own", () => {
		const parts = [print(heard(sound, { seconds: 35 })), print(heard(talk(40, 99))), print(heard(sound, { from: 55.5, seed: 3 })), print(heard(sound, { from: 25.25, seconds: 45, seed: 4 }))];
		const lined = lineUpAll(parts);
		expect(lined.map(({ group }) => group)).toEqual([0, 1, 0, 0]);
		expect(Math.abs(lined[3].at - 25.25)).toBeLessThan(FRAME / 2);
		expect(Math.abs(lined[2].at - 55.5)).toBeLessThan(FRAME / 2);
		// The last one has its sound in common with the one it was lined up with, 14.75 s.
		expect(lined[2].found?.overlap).toBeCloseTo(14.75, 0);
		expect(lined[0]).toEqual({ group: 0, at: 0 });
	});
	test("has nothing to say about silence or a moment too short", () => {
		expect(lineUp(camera, print(new Int16Array(400000)))).toBeNull();
		expect(lineUp(camera, print(heard(sound, { from: 20, seconds: 2 })))).toBeNull();
	});
});
