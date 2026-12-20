import { describe, expect, test } from "bun:test";
import { blackStretches, isDarkFrame, LOOK_HEIGHT, LOOK_WIDTH, silentStretches } from "./video-check";

const RATE = 48_000;
const samples = (seconds: number, value: number) => new Float32Array(Math.round(seconds * RATE)).fill(value);

/** A small frame of `pixel`, with its first `lit` pixels white. */
function frame(pixel: [number, number, number], lit = 0) {
	const rgba = new Uint8ClampedArray(LOOK_WIDTH * LOOK_HEIGHT * 4);
	for (let index = 0; index < rgba.length; index += 4) rgba.set(index / 4 < lit ? [255, 255, 255, 255] : [...pixel, 255], index);
	return rgba;
}

describe("the black picture of a finished video", () => {
	test("a frame is black when nearly all of it is; a dark picture and a title are not", () => {
		const pixels = LOOK_WIDTH * LOOK_HEIGHT;
		expect(isDarkFrame(frame([0, 0, 0]))).toBe(true);
		expect(isDarkFrame(frame([4, 2, 6], Math.floor(pixels * 0.01)))).toBe(true);
		expect(isDarkFrame(frame([0, 0, 0], Math.ceil(pixels * 0.03)))).toBe(false);
		expect(isDarkFrame(frame([24, 24, 24]))).toBe(false);
		expect(isDarkFrame([])).toBe(false);
	});

	test("keeps each stretch from its first black frame to its last, and leaves out a blink", () => {
		const black = blackStretches();
		// 30 frames a second: black for 3 frames, then from 2 s to 3 s, then to the end.
		for (let index = 0; index < 150; index++) {
			black.add(index / 30, (index >= 10 && index < 13) || (index >= 60 && index < 90) || index >= 140);
		}
		// The sound goes on a little after the last frame, which stays on the screen.
		const found = black.done(5.2);
		expect(found.map(({ kind }) => kind)).toEqual(["black", "black"]);
		expect(found[0].at).toBeCloseTo(2);
		expect(found[0].to).toBeCloseTo(3);
		expect(found[1].at).toBeCloseTo(140 / 30);
		expect(found[1].to).toBeCloseTo(5.2);
		expect(blackStretches().done(4)).toEqual([]);
	});
});

describe("the missing sound of a finished video", () => {
	test("finds a second or more without sound across decoded runs, in every channel", () => {
		const silent = silentStretches();
		silent.add([samples(1, 0.2), samples(1, 0)], 0, RATE);
		silent.add([samples(0.7, 0), samples(0.7, 0.0005)], 1, RATE);
		silent.add([samples(0.7, 0), samples(0.7, 0)], 1.7, RATE);
		silent.add([samples(0.6, 0), samples(0.6, -0.3)], 2.4, RATE);
		// Half a second between two words.
		silent.add([samples(0.5, 0), samples(0.5, 0)], 3, RATE);
		silent.add([samples(1, 0.1), samples(1, 0)], 3.5, RATE);
		const found = silent.done(4.5);
		expect(found).toHaveLength(1);
		expect(found[0].at).toBeCloseTo(1);
		expect(found[0].to).toBeCloseTo(2.4);
	});

	test("sound that stops before the end, a hole in it and a video without any are silent; the lead-in is not played", () => {
		const stops = silentStretches();
		stops.add([samples(0.02, 0)], -0.02, RATE);
		stops.add([samples(1, 0.2)], 0, RATE);
		stops.add([samples(1, 0.2)], 2.5, RATE);
		const found = stops.done(6);
		expect(found.map(({ at, to }) => [Math.round(at * 100) / 100, to])).toEqual([[1, 2.5], [3.5, 6]]);
		expect(silentStretches().done(8)).toEqual([{ kind: "silent", at: 0, to: 8 }]);
		expect(silentStretches().done(0.5)).toEqual([]);
	});
});
