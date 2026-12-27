import { expect, test } from "bun:test";
import { simplifyTrack, smoothTrack, trackPoint, type GrayFrame, type TrackSample } from "../point-track";

/** A small deterministic generator, so a failure repeats. */
function random(seed: number) {
	return () => {
		seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
		return seed / 2_147_483_648;
	};
}

const W = 120, H = 90;
const next = random(3);
const background = Uint8Array.from({ length: W * H }, () => 60 + next() * 80);
// An uneven 13×13 pattern, like a nose with its shadow: a ring, a dark spot and a bright one.
const face = Array.from({ length: 13 * 13 }, (_, i) => {
	const x = (i % 13) - 6, y = Math.floor(i / 13) - 6;
	const r = Math.hypot(x, y);
	return r < 2 ? 230 : r < 4 ? 40 : x > 2 && y < -2 ? 255 : 150 + 10 * Math.sin(x * y);
});

function frame(time: number, at: { x: number; y: number } | null, noise = random(Math.round(time * 1000) + 7)): GrayFrame {
	const data = Uint8Array.from(background, (value) => Math.max(0, Math.min(255, value + (noise() - 0.5) * 10)));
	if (at) {
		for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) data[(Math.round(at.y) - 6 + y) * W + Math.round(at.x) - 6 + x] = face[y * 13 + x];
	}
	return { time, width: W, height: H, data };
}
const path = (index: number) => ({ x: 30 + index * 1.5, y: 45 + 12 * Math.sin(index / 6) });

test("the point is followed forwards and backwards from a seed in the middle", async () => {
	const frames = Array.from({ length: 40 }, (_, index) => frame(index / 10, path(index)));
	const samples = await trackPoint({ frames, seed: { index: 20, ...path(20) } });
	expect(samples.map(({ time }) => time)).toEqual(frames.map(({ time }) => time));
	for (const [index, sample] of samples.entries()) {
		expect(sample.lost).toBe(false);
		expect(Math.hypot(sample.x - Math.round(path(index).x), sample.y - Math.round(path(index).y))).toBeLessThanOrEqual(1);
	}
});

test("a frame without the face holds the point and marks it lost; it is found again after", async () => {
	const hidden = new Set([12, 13, 14]);
	const frames = Array.from({ length: 30 }, (_, index) => frame(index / 10, hidden.has(index) ? null : path(index)));
	const samples = await trackPoint({ frames, seed: { index: 0, ...path(0) } });
	expect(samples.filter(({ lost }) => lost).map(({ time }) => Math.round(time * 10))).toEqual([12, 13, 14]);
	expect(samples[13]).toMatchObject({ x: samples[11].x, y: samples[11].y });
	for (const index of [15, 20, 29]) {
		expect(Math.hypot(samples[index].x - Math.round(path(index).x), samples[index].y - Math.round(path(index).y))).toBeLessThanOrEqual(1);
	}
});

test("a seed outside the frame tracks nothing", async () => {
	const frames = [frame(0, path(0)), frame(0.1, path(1))];
	expect((await trackPoint({ frames, seed: { index: 0, x: -2, y: 2 } })).every(({ lost }) => lost)).toBe(true);
});

/** A plain drawn face: flat skin, two eyes alike that blink, a mouth that opens and shuts. */
function drawn(index: number, at: { x: number; y: number }): GrayFrame {
	const data = new Uint8Array(W * H).fill(190);
	const oval = (cx: number, cy: number, rx: number, ry: number, value: number) => {
		for (let y = 0; y < H; y++) {
			for (let x = 0; x < W; x++) {
				// The edge is soft, as it is in a small copy of a video frame.
				const inside = Math.min(1, Math.max(0, 0.5 + (1 - Math.hypot((x - cx) / rx, (y - cy) / ry)) * Math.min(rx, ry)));
				data[y * W + x] = Math.round(data[y * W + x] * (1 - inside) + value * inside);
			}
		}
	};
	const blink = index % 25 > 21;
	oval(at.x, at.y, 19, 24, 205);
	for (const side of [-7.8, 7.8]) {
		oval(at.x + side, at.y - 5, 3, blink ? 0.6 : 2.6, 255);
		if (!blink) oval(at.x + side, at.y - 5, 1.2, 1.4, 20);
	}
	oval(at.x, at.y + 7, 6.5, 0.6 + 3.4 * Math.abs(Math.sin(index * 1.3)), 70);
	return { time: index / 10, width: W, height: H, data };
}

test("the nose of a plain drawn face stays the nose: it does not wander off to an eye (L028)", async () => {
	const at = (index: number) => ({ x: 60 + 4 * Math.sin(index / 7), y: 45 + 2 * Math.sin(index / 5) });
	const frames = Array.from({ length: 60 }, (_, index) => drawn(index, at(index)));
	for (const [dx, dy] of [[0, 0], [-2, 0], [2, 1], [-1, 3], [1, -2]]) {
		const samples = await trackPoint({ frames, seed: { index: 0, x: at(0).x + dx, y: at(0).y + dy }, options: { patch: 12, search: 14 } });
		const off = samples.map(({ x, y }, index) => Math.hypot(x - dx - at(index).x, y - dy - at(index).y));
		expect(Math.max(...off)).toBeLessThanOrEqual(3);
	}
});

test("a face that left the picture is found again where it comes back, far from where it was lost", async () => {
	const at = (index: number) => (index < 12 ? { x: 35, y: 45 + Math.round(2 * Math.sin(index)) } : { x: 88, y: 40 + Math.round(2 * Math.sin(index)) });
	const gone = (index: number) => index >= 12 && index < 18;
	const frames = Array.from({ length: 40 }, (_, index) => drawn(index, gone(index) ? { x: -60, y: 45 } : at(index)));
	const samples = await trackPoint({ frames, seed: { index: 0, ...at(0) }, options: { patch: 12, search: 8 } });
	for (const [index, { x, y, lost }] of samples.entries()) {
		// Back, it may take some samples: it is looked for in every third, and the mouth is wide open in some.
		if (index >= 18 && index < 22) continue;
		if (index < 18) expect(lost).toBe(gone(index));
		// Held for a moment by a blink, while the face goes on by a few pixels.
		else if (lost) continue;
		// Gone, it stays where it was last seen.
		const place = gone(index) ? at(11) : at(index);
		expect(Math.hypot(x - place.x, y - place.y)).toBeLessThanOrEqual(2);
	}
	expect(samples.slice(22).filter(({ lost }) => !lost).length).toBeGreaterThan(12);
});

test("a turned head is not left for another one that looks as it did at first", async () => {
	// Two faces alike; the one that is followed turns: its eyes and mouth go to one side.
	const at = { x: 32, y: 45 }, other = { x: 90, y: 45 };
	const both = (index: number) => {
		const left = drawn(0, at).data, right = drawn(0, other).data, turned = Math.min(6, Math.max(0, index - 3) / 2);
		const data = Uint8Array.from(left, (value, i) => (i % W < W / 2 ? left[i - Math.round(turned) * +(Math.hypot((i % W) - at.x, Math.floor(i / W) - at.y) < 16)] : right[i]));
		return { time: index / 10, width: W, height: H, data };
	};
	const samples = await trackPoint({ frames: Array.from({ length: 30 }, (_, index) => both(index)), seed: { index: 0, ...at }, options: { patch: 12, search: 8 } });
	for (const { x, y } of samples) expect(Math.hypot(x - at.x, y - at.y)).toBeLessThanOrEqual(9);
});

test("the picture does not move before the face is back: a place found apart is not mixed with the one before", async () => {
	const frames = Array.from({ length: 30 }, (_, index) => drawn(0, index >= 10 && index < 16 ? { x: -60, y: 45 } : { x: index < 10 ? 35 : 88, y: 45 }));
	// From the end as well: then the way goes backwards.
	for (const seed of [{ index: 0, x: 35, y: 45 }, { index: 29, x: 88, y: 45 }]) {
		const samples = await trackPoint({ frames, seed, options: { patch: 12, search: 8 } });
		expect(samples.flatMap(({ apart }, index) => (apart ? [index] : []))).toEqual([seed.index ? 10 : 16]);
		expect(smoothTrack(samples).map(({ x }) => Math.round(x))).toEqual(samples.map((_, index) => (index < (seed.index ? 10 : 16) ? 35 : 88)));
	}
});

test("a small face that walks away is not looked for where it started: the background there looks as before", async () => {
	const frames = Array.from({ length: 40 }, (_, index) => frame(index / 10, { x: 25 + index * 1.8, y: 45 }));
	const samples = await trackPoint({ frames, seed: { index: 0, x: 25, y: 45 }, options: { patch: 6, search: 8 } });
	for (const [index, { x, lost }] of samples.entries()) expect([lost, Math.abs(x - Math.round(25 + index * 1.8)) <= 1]).toEqual([false, true]);
});

test("a face in the corner of the picture is followed", async () => {
	const at = (index: number) => ({ x: W - 9 + Math.round(2 * Math.sin(index / 4)), y: H - 8 + Math.round(Math.sin(index / 3)) });
	const frames = Array.from({ length: 30 }, (_, index) => drawn(index, at(index)));
	const samples = await trackPoint({ frames, seed: { index: 0, ...at(0) }, options: { patch: 12, search: 8 } });
	expect(samples.some(({ lost }) => lost)).toBe(false);
	for (const [index, { x, y }] of samples.entries()) expect(Math.hypot(x - at(index).x, y - at(index).y)).toBeLessThanOrEqual(2);
});

const sample = (time: number, x: number, y = 0, lost = false): TrackSample => ({ time, x, y, score: 1, lost });

test("smoothing evens out jitter and leaves lost samples out", () => {
	const jittery = Array.from({ length: 20 }, (_, index) => sample(index, 50 + (index % 2 ? 2 : -2)));
	const smooth = smoothTrack(jittery, 2);
	const spread = (samples: TrackSample[]) => Math.max(...samples.slice(2, -2).map(({ x }) => x)) - Math.min(...samples.slice(2, -2).map(({ x }) => x));
	expect(spread(smooth)).toBeLessThan(spread(jittery) / 3);
	const withLost = [sample(0, 10), sample(1, 900, 0, true), sample(2, 12)];
	expect(smoothTrack(withLost, 1)[1].x).toBeCloseTo(11, 9);
});

test("a path becomes the few keyframes that stay within the tolerance", () => {
	const line = Array.from({ length: 50 }, (_, index) => sample(index, index * 2, index));
	expect(simplifyTrack(line, 0.5).map(({ time }) => time)).toEqual([0, 49]);
	const corner = Array.from({ length: 41 }, (_, index) => sample(index, index <= 20 ? index : 40 - index));
	expect(simplifyTrack(corner, 0.5).map(({ time }) => time)).toEqual([0, 20, 40]);
	const wave = Array.from({ length: 100 }, (_, index) => sample(index, 20 * Math.sin(index / 10)));
	const keys = simplifyTrack(wave, 1);
	expect(keys.length).toBeLessThan(25);
	// Between keys the line stays within the tolerance of the path.
	for (let index = 0; index < wave.length; index++) {
		const after = keys.findIndex((key) => key.time >= index);
		const b = keys[after], a = keys[Math.max(0, after - 1)];
		const t = b.time === a.time ? 0 : (index - a.time) / (b.time - a.time);
		expect(Math.abs(wave[index].x - (a.x + (b.x - a.x) * t))).toBeLessThanOrEqual(1 + 1e-9);
	}
});
