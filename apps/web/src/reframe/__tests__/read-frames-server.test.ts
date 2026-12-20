import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ffmpegGrayFrames, fileGray } from "../read-frames-server";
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

	test("an MPEG-TS file that starts after 0, with key frames 2 s apart: times are its own timestamps, as the editor's (#1767)", async () => {
		const file = path.join(dir, "late-start.ts");
		// H.264, as recordings and downloaded streams are: its decoder gives no frame before a key frame.
		makePatchVideo(ffmpeg!, file, 4, "20+60*t", ["-c:v", "libx264", "-g", "60", "-f", "mpegts"]);
		const probe = spawnSync(ffmpeg!.replace(/ffmpeg(\.exe)?$/i, (_, ext) => `ffprobe${ext ?? ""}`), ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", file], { windowsHide: true, encoding: "utf8" });
		const fileStart = Number(probe.stdout.trim());
		expect(fileStart).toBeGreaterThan(1);
		const media = { width: 320, height: 180 }, whole = { x: 0, y: 0, width: 1, height: 1 };
		// A follow from 1.5 s and from 2.5 s into the picture: the second seek lands on the key frame at 2 s
		// without an index, and the patch is where it was at each time.
		for (const into of [1.5, 2.5]) {
			const times = Array.from({ length: 11 }, (_, i) => fileStart + into + i / 10);
			const frames = await ffmpegGrayFrames({ file, media, crop: whole, times, width: 160, signal: AbortSignal.timeout(30_000) });
			for (const frame of frames) {
				const shownAt = (darkCentre(frame)!.x * 2 - 12.5 - 20) / 60;
				expect(Math.abs(shownAt - (frame.time - fileStart))).toBeLessThan(0.05);
			}
		}
		// Before the picture starts there is nothing to follow: flat frames, then the first one.
		const before = await ffmpegGrayFrames({ file, media, crop: whole, times: [fileStart - 0.5, fileStart - 0.4, fileStart], signal: AbortSignal.timeout(30_000) });
		expect(before.slice(0, 2).every((frame) => frame.data.every((value) => value === 0))).toBe(true);
		expect(darkCentre(before[2])).not.toBeNull();
	});

	test("a follow that starts between two frames of a slow video is read in one run", async () => {
		const file = path.join(dir, "ten-fps.mp4");
		makePatchVideo(ffmpeg!, file, 3, "20+80*t", [], 10);
		// ffmpeg through a script that counts its runs: a seek taken for late is tried again from earlier.
		const runs = path.join(dir, "runs.txt");
		const counter = path.join(dir, "count-runs.cjs");
		await writeFile(counter, `require("node:fs").appendFileSync(${JSON.stringify(runs)}, "run\\n");
const done = require("node:child_process").spawnSync(process.argv[2], process.argv.slice(3), { stdio: "inherit", windowsHide: true });
process.exit(done.status ?? 1);`);
		// 1.02 s is nearer the frame at 1.0 than the one at 1.1, the first frame after it.
		const times = Array.from({ length: 11 }, (_, i) => 1.02 + i / 10);
		const frames = await ffmpegGrayFrames({
			file, media: { width: 320, height: 180 }, crop: { x: 0, y: 0, width: 1, height: 1 }, times, width: 160,
			signal: AbortSignal.timeout(30_000), ffmpeg: [process.execPath, counter, ffmpeg!],
		});
		expect((await readFile(runs, "utf8")).trim().split("\n")).toHaveLength(1);
		for (const frame of frames) {
			const shownAt = (darkCentre(frame)!.x * 2 - 12.5 - 20) / 80;
			expect(Math.abs(shownAt - frame.time)).toBeLessThan(0.05);
		}
	});

	test("for a point, every frame of the project shows the picture's last frame at that moment, in order", async () => {
		const read = async (source: ReturnType<typeof fileGray>, times: number[]) => {
			const frames: GrayFrame[] = [];
			for await (const frame of source.frames(times, AbortSignal.timeout(30_000))) frames.push(frame);
			return frames;
		};
		const media = { width: 320, height: 180 };
		// A slow video read at 30 frames a second: each of its frames shows three times, and none before its time.
		const slow = path.join(dir, "slow.mp4");
		makePatchVideo(ffmpeg!, slow, 3, "20+80*t", [], 10);
		const times = Array.from({ length: 30 }, (_, i) => 1 + i / 30);
		const frames = await read(fileGray({ file: slow, media, longest: 160 }), times);
		expect(frames.map(({ time, width, height }) => [time, width, height])).toEqual(times.map((time) => [time, 160, 90]));
		for (const [i, frame] of frames.entries()) {
			const shown = 1 + Math.floor(i / 3) / 10;
			expect(Math.abs((darkCentre(frame)!.x * 2 - 12.5 - 20) / 80 - shown)).toBeLessThan(0.03);
		}
		// Past the end its last frame, before its start a flat one; stopped halfway, nothing keeps running.
		const source = fileGray({ file: slow, media });
		expect((await read(source, [2.9, 3.5])).map((frame) => Math.round(darkCentre(frame)!.x))).toEqual([264, 264]);
		for await (const frame of source.frames(times)) { expect(frame.width).toBe(320); break; }
		expect(await read(source, [])).toEqual([]);

		// With its own timestamps, also where a seek lands late (MPEG-TS).
		const late = path.join(dir, "late.ts");
		makePatchVideo(ffmpeg!, late, 4, "20+60*t", ["-c:v", "libx264", "-g", "60", "-f", "mpegts"]);
		const probe = spawnSync(ffmpeg!.replace(/ffmpeg(\.exe)?$/i, (_, ext) => `ffprobe${ext ?? ""}`), ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", late], { windowsHide: true, encoding: "utf8" });
		const fileStart = Number(probe.stdout.trim());
		for (const frame of await read(fileGray({ file: late, media }), Array.from({ length: 10 }, (_, i) => fileStart + 2.5 + i / 30))) {
			expect(Math.abs((darkCentre(frame)!.x - 12.5 - 20) / 60 - (frame.time - fileStart))).toBeLessThan(0.06);
		}
		expect((await read(fileGray({ file: late, media }), [fileStart / 2]))[0].data.every((value) => value === 0)).toBe(true);
		await expect(read(fileGray({ file: path.join(dir, "gone.mp4"), media }), [0])).rejects.toThrow("ffmpeg failed");
		// More often than the machine has places: each one that cannot start gives its own back.
		for (let i = 0; i < 20; i++) await expect(read(fileGray({ file: slow, media, ffmpeg: [""] }), [0])).rejects.toThrow();
		await expect(read(fileGray({ file: slow, media, ffmpeg: [path.join(dir, "no-ffmpeg")] }), [0])).rejects.toThrow("ffmpeg was not found");
	});

	test("a missing file or ffmpeg says why", async () => {
		const request = { media: { width: 320, height: 180 }, crop: { x: 0, y: 0, width: 1, height: 1 }, times: [0], signal: AbortSignal.timeout(30_000) };
		await expect(ffmpegGrayFrames({ ...request, file: path.join(dir, "gone.mp4") })).rejects.toThrow("ffmpeg failed");
		await expect(ffmpegGrayFrames({ ...request, file: video, ffmpeg: [path.join(dir, "no-ffmpeg")] })).rejects.toThrow("ffmpeg was not found");
	});
});
