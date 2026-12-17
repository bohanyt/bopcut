import { describe, expect, test } from "bun:test";
import { cropAround, drawnBox } from "./strip";
import { STRIP_FRAMES, stillPicture, stripMoments, stripPlay } from "./strip-look";

const GREY = [124, 128, 136] as const;

/** A picture of the background with one rectangle on it. */
function picture(width: number, height: number, box?: { left: number; top: number; right: number; bottom: number }) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const inside = box && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
			data.set([...(inside ? [250, 200, 20] : GREY), 255], (y * width + x) * 4);
		}
	}
	return data;
}

describe("what a template's picture shows", () => {
	test("the box is right around what is drawn, also at the edges", () => {
		const box = { left: 3, top: 2, right: 9, bottom: 5 };
		expect(drawnBox(picture(16, 9, box), 16, 9, GREY)).toEqual(box);
		const corner = { left: 15, top: 8, right: 16, bottom: 9 };
		expect(drawnBox(picture(16, 9, corner), 16, 9, GREY)).toEqual(corner);
		expect(drawnBox(picture(16, 9), 16, 9, GREY)).toBeNull();
	});

	test("a small design is shown close, in the shape of the frame and with room around it", () => {
		const crop = cropAround([null, { left: 900, top: 500, right: 1000, bottom: 540 }], { width: 1920, height: 1080 });
		expect(crop.width / crop.height).toBeCloseTo(1920 / 1080, 5);
		expect(crop.width).toBeLessThan(1920 / 2);
		expect(crop.x).toBeLessThan(900);
		expect(crop.x + crop.width).toBeGreaterThan(1000);
		expect(crop.x + crop.width / 2).toBeCloseTo(950, 5);
	});

	test("it holds the design at all its moments and never leaves the frame", () => {
		const boxes = [{ left: 0, top: 900, right: 60, bottom: 1080 }, { left: 0, top: 800, right: 700, bottom: 1000 }];
		const crop = cropAround(boxes, { width: 1920, height: 1080 });
		expect([crop.x, crop.y + crop.height]).toEqual([0, 1080]);
		expect(crop.y).toBeLessThan(800);
		expect(crop.width).toBeGreaterThan(700);
	});

	test("a design as large as the frame, and one that draws nothing, show the whole frame", () => {
		const whole = { x: 0, y: 0, width: 1080, height: 1920 };
		expect(cropAround([{ left: 0, top: 0, right: 1080, bottom: 1920 }], whole)).toEqual(whole);
		expect(cropAround([null, null], whole)).toEqual(whole);
	});
});

describe("the moments of a strip", () => {
	const timings = [
		{ duration: 5, in: 0.7, out: 0.4 }, { duration: 5, in: 0, out: 0.4 }, { duration: 5, in: 0.7, out: 0 }, { duration: 3, in: 0, out: 0 },
		// Longer together than the whole.
		{ duration: 1, in: 1, out: 1 },
	];

	test("there is one for each picture, in order and inside the design; a resting card shows one from the middle", () => {
		for (const timing of timings) {
			const moments = stripMoments(timing);
			expect(moments.length).toBe(STRIP_FRAMES);
			expect([...moments].sort((a, b) => a - b)).toEqual(moments);
			expect([moments[0] > 0, moments.at(-1)! < timing.duration]).toEqual([true, true]);
			const still = moments[stillPicture(timing)];
			const fit = Math.min(1, timing.duration / (timing.in + timing.out || 1));
			expect(still).toBeGreaterThanOrEqual(timing.in * fit - 1e-9);
			expect(still).toBeLessThanOrEqual(timing.duration - timing.out * fit + 1e-9);
		}
		// Most are where it moves.
		expect(stripMoments(timings[0]).filter((moment) => moment < 0.7 || moment > 4.6).length).toBe(12);
	});

	test("the start and the end play as fast as in the video, and the rest is short however long the design is", () => {
		const [short, long] = [5, 30].map((duration) => stripPlay({ duration, in: 0.7, out: 0.4 }));
		expect(short.seconds).toBeCloseTo(0.7 + 1 + 0.4, 5);
		expect(long.seconds).toBeCloseTo(short.seconds, 5);
		// The seventh picture, the first of the middle, comes when the start is over.
		expect(short.starts[6] * short.seconds).toBeCloseTo(0.7, 5);
		expect((1 - short.starts[10]) * short.seconds).toBeCloseTo(0.4, 5);
		for (const timing of timings) {
			const { starts } = stripPlay(timing);
			expect([starts.length, starts[0], Math.max(...starts) <= 1]).toEqual([STRIP_FRAMES, 0, true]);
			expect([...starts].sort((a, b) => a - b)).toEqual(starts);
		}
	});
});
