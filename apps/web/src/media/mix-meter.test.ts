import { expect, test } from "bun:test";
import { createShortTerm, energyOf, peakOf } from "./mix-meter";

test("a look's peak and energy", () => {
	const samples = Float32Array.from({ length: 4800 }, (_, index) => 0.5 * Math.sin((2 * Math.PI * 1000 * index) / 48000));
	expect(peakOf(samples)).toBeCloseTo(0.5, 5);
	expect(energyOf(samples)).toBeCloseTo(0.125, 5);
	expect(peakOf(Float32Array.of(0.2, -1.4))).toBeCloseTo(1.4, 5);
});

test("the loudness follows the last 3 seconds, counts looks by their time, and starts again after a stop", () => {
	const meter = createShortTerm();
	const loud = 10 ** ((-14 + 0.691) / 10), quiet = loud / 100;
	let now = 0;
	const play = (energy: number, seconds: number, step = 16) => {
		let shown = 0;
		for (const end = now + seconds * 1000; now < end;) shown = meter.add(energy, (now += step));
		return shown;
	};
	expect(play(loud, 3)).toBeCloseTo(-14, 2);
	// A second and a half of each: half the energy, whatever the pace of the looks.
	expect(play(quiet, 1.5, 48)).toBeCloseTo(-14 + 10 * Math.log10(0.505), 0);
	expect(play(quiet, 3)).toBeCloseTo(-34, 1);
	now += 1000;
	expect(meter.add(loud, now)).toBeCloseTo(-14, 2);
	expect(createShortTerm().add(0, 5)).toBe(-Infinity);
	expect(createShortTerm().add(1e-9, 5)).toBe(-Infinity);
});
