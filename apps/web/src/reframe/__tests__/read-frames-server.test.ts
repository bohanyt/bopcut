import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ffmpegGrayFrames } from "../read-frames-server";
import type { GrayFrame } from "../point-track";
import { makePatchVideo } from "./patch-video";

const ffmpeg = Bun.which("ffmpeg");
/** Where the moving patch's left edge is at a time (seconds), in pixels of the 320 × 180 picture. */
const patchLeft = (time: number) => 20 + 80 * time;

/** The centre of the dark pixels of a frame (the black box). */
function darkCentre(frame: GrayFrame) {
	let x = 0, y = 0, n = 0;
	for (let i = 0; i < frame.data.length; i++) {
		if (frame.data[i] >= 40) continue;
		x += i % frame.width;
		y += Math.floor(i / frame.width);
		n++;
	}
	return n ? { x: x / n, y: y / n } : null;
}

describe.skipIf(!ffmpeg)("frames read with ffmpeg on the server", () => {
	let dir: string;
	let video: string;
	const env = process.env.BOPENCUT_FFMPEG;
	beforeAll(async () => {
		dir = await mkdtemp(path.join(os.tmpdir(), "gray-frames-"));
		video = path.join(dir, "patch.mp4");
		makePatchVideo(ffmpeg!, video, 3);
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
	});
	afterAll(async () => {
		if (env === undefined) delete process.env.BOPENCUT_FFMPEG;
		else process.env.BOPENCUT_FFMPEG = env;
		await rm(dir, { recursive: true, force: true });
	});

	test("the whole picture at the follow's times, scaled down, with the patch where it was", async () => {
		const times = Array.from({ length: 21 }, (_, i) => 0.5 + i / 10);
		const progress: number[] = [];
		const frames = await ffmpegGrayFrames({
			file: video, media: { width: 320, height: 180 }, crop: { x: 0, y: 0, width: 1, height: 1 }, times, width: 160,
			signal: AbortSignal.timeout(30_000), onProgress: (done) => progress.push(done),
		});
		expect(frames.map(({ width, height }) => [width, height])).toEqual(times.map(() => [160, 90]));
		expect(frames.map(({ time }) => time)).toEqual(times);
		for (const frame of frames) {
			// The black box spans 5 to 20 of the patch: its centre, at half size, is where the patch was at
			// that time, within a frame of the 30 fps video (and the 2 pixels the overlay rounds to).
			const centre = darkCentre(frame)!;
			const shownAt = (centre.x * 2 - 12.5 - 20) / 80;
			expect(Math.abs(shownAt - frame.time)).toBeLessThan(0.05);
			expect(Math.abs(centre.y - (70 + 12.5) / 2)).toBeLessThan(1);
		}
		expect(progress.at(-1)).toBe(21);
	});

	test("a part of the picture, and a time past the end as a flat frame", async () => {
		const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
		const frames = await ffmpegGrayFrames({
			file: video, media: { width: 320, height: 180 }, crop, times: [1, 1.1, 1.2, 3.4], signal: AbortSignal.timeout(30_000),
		});
		// The part is 160 × 90 pixels: smaller than the 240 asked for, so it stays that size.
		expect(frames.map(({ width, height }) => [width, height])).toEqual([[160, 90], [160, 90], [160, 90], [160, 90]]);
		const centre = darkCentre(frames[0])!;
		expect(Math.abs(centre.x - (patchLeft(1) + 12.5 - 80))).toBeLessThan(4);
		expect(Math.abs(centre.y - (70 + 12.5 - 45))).toBeLessThan(1);
		expect(frames[3].data.every((value) => value === 0)).toBe(true);
	});

	test("a missing file or ffmpeg says why", async () => {
		const request = { media: { width: 320, height: 180 }, crop: { x: 0, y: 0, width: 1, height: 1 }, times: [0], signal: AbortSignal.timeout(30_000) };
		expect(ffmpegGrayFrames({ ...request, file: path.join(dir, "gone.mp4") })).rejects.toThrow("ffmpeg failed");
		expect(ffmpegGrayFrames({ ...request, file: video, ffmpeg: [path.join(dir, "no-ffmpeg")] })).rejects.toThrow("ffmpeg was not found");
	});
});
