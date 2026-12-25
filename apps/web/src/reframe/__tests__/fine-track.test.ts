import { describe, expect, test } from "bun:test";
import { FineTracker } from "../fine-track";
import type { GrayFrame } from "../point-track";
import { type GraySource, trackThrough } from "../track-through";

/** A picture without an end, the same at each place: soft blobs of many sizes. */
const cell = (x: number, y: number, seed: number) => { const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return n - Math.floor(n); };
const soft = (x: number, y: number, seed: number) => {
	const [i, j] = [Math.floor(x), Math.floor(y)], [u, v] = [x - i, y - j].map((t) => t * t * (3 - 2 * t));
	return (cell(i, j, seed) * (1 - u) + cell(i + 1, j, seed) * u) * (1 - v) + (cell(i, j + 1, seed) * (1 - u) + cell(i + 1, j + 1, seed) * u) * v;
};
const picture = (x: number, y: number) => 40 + 110 * soft(x / 23, y / 23, 1) + 60 * soft(x / 9, y / 9, 2) + 40 * soft(x / 4, y / 4, 3);

type View = { x: number; y: number; zoom?: number; turn?: number };
/** What a camera sees that looks at (x, y) of the picture; `cover`: how much of the frame something in front takes from the left. */
function shot({ x, y, zoom = 1, turn = 0 }: View, { width = 320, height = 180, cover = 0, time = 0 } = {}): GrayFrame {
	const data = new Uint8Array(width * height);
	const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
	for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
		const [dx, dy] = [(column - width / 2) / zoom, (row - height / 2) / zoom];
		data[row * width + column] = column < cover ? 90 + ((column * 7 + row * 3) % 40) : picture(x + dx * cos + dy * sin, y - dx * sin + dy * cos);
	}
	return { time, width, height, data };
}
/** Where a place of the picture is in such a shot. */
const placeOf = (at: { x: number; y: number }, { x, y, zoom = 1, turn = 0 }: View, { width = 320, height = 180 } = {}) => {
	const [dx, dy] = [at.x - x, at.y - y], [sin, cos] = [Math.sin(turn), Math.cos(turn)];
	return { x: width / 2 + (dx * cos - dy * sin) * zoom, y: height / 2 + (dx * sin + dy * cos) * zoom };
};
const away = (one: { x: number; y: number }, other: { x: number; y: number }) => Math.hypot(one.x - other.x, one.y - other.y);
const THING = { x: 512, y: 415 };

describe("a point followed from frame to frame", () => {
	test("is found to a fraction of a pixel while the camera moves, zooms in and turns", () => {
		const view = (i: number): View => ({ x: 500 + 20 * Math.sin(i / 9), y: 400 + i * 0.63, zoom: 1 + i / 60, turn: i / 120 });
		const tracker = new FineTracker(shot(view(0)), placeOf(THING, view(0)));
		expect(tracker.canFollow).toBe(true);
		for (let i = 1; i <= 36; i++) {
			const found = tracker.next(shot(view(i)));
			expect(found.lost).toBe(false);
			expect(away(found, placeOf(THING, view(i)))).toBeLessThan(0.35);
		}
	});

	test("in an upright picture as well", () => {
		const size = { width: 180, height: 320 };
		const view = (i: number): View => ({ x: 500 + i * 1.4, y: 400 - i * 0.8 });
		const tracker = new FineTracker(shot(view(0), size), placeOf(THING, view(0), size));
		for (let i = 1; i <= 12; i++) expect(away(tracker.next(shot(view(i), size)), placeOf(THING, view(i), size))).toBeLessThan(0.35);
	});

	test("near the edge of the picture, on each side", () => {
		for (const [x, y] of [[3, 90], [316, 90], [160, 3], [160, 176], [4, 4]]) {
			const view = (i: number): View => ({ x: 500 + 0.4 * Math.sin(i), y: 400 + 0.4 * Math.cos(i) });
			const at = { x: view(0).x + x - 160, y: view(0).y + y - 90 };
			const tracker = new FineTracker(shot(view(0)), { x, y });
			expect(tracker.canFollow).toBe(true);
			for (let i = 1; i <= 8; i++) {
				const found = tracker.next(shot(view(i)));
				expect(found.lost).toBe(false);
				expect(away(found, placeOf(at, view(i)))).toBeLessThan(1);
			}
		}
	});

	test("a plain spot cannot be followed", () => {
		const plain: GrayFrame = { time: 0, width: 320, height: 180, data: new Uint8Array(320 * 180).fill(120) };
		expect(new FineTracker(plain, { x: 160, y: 90 }).canFollow).toBe(false);
	});

	test("something in front of it: it is lost, stays where it was, and is found again", () => {
		const view = (i: number): View => ({ x: 500 + i * 0.5, y: 400 });
		const tracker = new FineTracker(shot(view(0)), placeOf(THING, view(0)));
		const found = Array.from({ length: 20 }, (_, i) => tracker.next(shot(view(i + 1), { cover: i >= 5 && i < 12 ? 260 : 0 })));
		expect(found.map(({ lost }) => lost)).toEqual(found.map((_, i) => i >= 5 && i < 12));
		expect(away(found[8], found[4])).toBeLessThan(0.01);
		expect(away(found[19], placeOf(THING, view(20)))).toBeLessThan(0.35);
	});
});

describe("a point followed both ways from a moment", () => {
	const view = (time: number): View => ({ x: 500 + 12 * Math.sin(time * 2), y: 400 + 9 * time });
	const asked: number[][] = [];
	const source: GraySource = {
		async *frames(times) { asked.push([...times]); for (const time of times) yield shot(view(time), { time }); },
		close() {},
	};
	const shares = (time: number) => { const { x, y } = placeOf(THING, view(time)); return { x: (x + 0.5) / 320, y: (y + 0.5) / 180 }; };
	const times = Array.from({ length: 60 }, (_, i) => i / 30);

	test("gives where it is at each moment, in order, and reads the video forwards only", async () => {
		const progress: number[] = [];
		const found = await trackThrough({ source, before: times.slice(0, 52), at: times[52], after: times.slice(53), point: shares(times[52]), onProgress: (done, total) => progress.push(done / total) });
		if (typeof found === "string") throw new Error(found);
		expect([found.before.length, found.after.length]).toEqual([52, 7]);
		for (const [i, at] of [...found.before, shares(times[52]), ...found.after].entries()) expect(Math.hypot((at.x - shares(times[i]).x) * 320, (at.y - shares(times[i]).y) * 180)).toBeLessThan(0.35);
		for (const each of asked) expect(each).toEqual([...each].sort((one, other) => one - other));
		expect(progress.at(-1)).toBe(1);
	});

	test("stops when it is told to", async () => {
		const stop = new AbortController();
		const going = trackThrough({ source, before: [], at: 0, after: times, point: shares(0), signal: stop.signal, onProgress: (done) => { if (done === 5) stop.abort(); } });
		await expect(going).rejects.toThrow();
	});
});
