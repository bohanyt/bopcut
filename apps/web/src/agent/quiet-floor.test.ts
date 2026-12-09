import { describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ffmpegScan } from "./clean-takes-server";
import { PAUSE_LEVEL, pauseLevel, peakCollector, quietRuns } from "./quiet-floor";

describe("pauses over the take's own background (#601)", () => {
	test("reads each window's time and peak from ffmpeg's log, and nothing else", () => {
		const windows = peakCollector();
		const log = [
			"[Parsed_ametadata_2 @ 000001d73eb7a800] frame:0    pts:0       pts_time:0",
			"[Parsed_ametadata_2 @ 000001d73eb7a800] lavfi.astats.Overall.Peak_level=-18.063656",
			"[silencedetect @ 000001d73eb7b000] silence_start: 0.5",
			"[Parsed_ametadata_2 @ 000001d73eb7a800] frame:1    pts:1024    pts_time:0.0213333",
			"[Parsed_ametadata_2 @ 000001d73eb7a800] lavfi.astats.Overall.Peak_level=-inf",
			"Error while filtering",
		];
		expect(log.map((line) => windows.line(line))).toEqual([true, true, false, true, true, false]);
		expect(windows.result()).toEqual({ times: [0, 0.0213333], peaks: [-18.063656, -Infinity] });
	});

	test("the level stays at -40 dB over a quiet background and rises a few dB over a loud one", () => {
		// A quiet room: the take's quietest tenth is far under -40 dB.
		expect(pauseLevel([...Array(30).fill(-62), ...Array(70).fill(-12)])).toBe(PAUSE_LEVEL);
		// A phone in a noisy room: the background peaks at -34 dB, so -40 dB never comes.
		expect(pauseLevel([...Array(30).fill(-34), ...Array(70).fill(-12)])).toBe(-28);
		// Digital silence between the lines is the quietest background there is: the voice is no floor.
		expect(pauseLevel([...Array(40).fill(-Infinity), ...Array(60).fill(-12)])).toBe(PAUSE_LEVEL);
		expect(pauseLevel([])).toBe(PAUSE_LEVEL);
	});

	test("pauses are the runs of quiet windows long enough, the last ending a window after it starts", () => {
		const times = Array.from({ length: 20 }, (_, index) => index * 0.05);
		const peaks = times.map((time) => (time >= 0.2 && time < 0.4) || (time >= 0.6 && time < 0.65) || time >= 0.85 ? -50 : -10);
		expect(quietRuns({ times, peaks }, -40)).toEqual([[0.2, 0.4], [0.85, 1]]);
		expect(quietRuns({ times, peaks }, -40, 0.05)).toEqual([[0.2, 0.4], [0.6, 0.65], [0.85, 1]]);
		expect(quietRuns({ times: [], peaks: [] }, -40)).toEqual([]);
	});

	const ffmpeg = Bun.which("ffmpeg");
	test.skipIf(!ffmpeg)("a take with room noise under its voice still has its pause, and a quiet take keeps -40 dB", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quiet-floor-"));
		const previous = process.env.BOPENCUT_FFMPEG;
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
		try {
			// 3 s of white noise peaking at -34 dB, with a tone over it except from 1 s to 2 s.
			const make = (file: string, noise: number) => Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y",
				"-f", "lavfi", "-i", `anoisesrc=d=3:c=white:r=48000:a=${noise}`,
				"-f", "lavfi", "-i", "sine=f=440:d=3:sample_rate=48000,volume='if(between(t,1,2),0,0.5)':eval=frame",
				"-filter_complex", "[0][1]amerge=inputs=2,pan=mono|c0=c0+c1", file]).exitCode;
			const noisy = path.join(dir, "noisy.wav");
			expect(make(noisy, 0.02)).toBe(0);
			const scan = await ffmpegScan(noisy, { loudness: true }, AbortSignal.timeout(30_000));
			expect(scan.pauseLevel).toBeGreaterThan(PAUSE_LEVEL);
			expect(scan.pauseLevel).toBeLessThan(-20);
			expect(scan.pauses).toHaveLength(1);
			expect(scan.pauses[0][0]).toBeCloseTo(1, 1);
			expect(scan.pauses[0][1]).toBeCloseTo(2, 1);
			expect(scan.frames?.times.length).toBeGreaterThan(20);

			const quiet = path.join(dir, "quiet.wav");
			expect(make(quiet, 0.001)).toBe(0);
			const calm = await ffmpegScan(quiet, { loudness: false }, AbortSignal.timeout(30_000));
			expect(calm.pauseLevel).toBe(PAUSE_LEVEL);
			expect(calm.pauses).toHaveLength(1);
			expect(calm.pauses[0][0]).toBeCloseTo(1, 1);

			// An FFmpeg without astats' measure options: scanned again as before, pauses under -40 dB and the loudness.
			const old = path.join(dir, "old-ffmpeg.ts");
			await fs.writeFile(old, [
				"const [real, ...args] = process.argv.slice(2);",
				"if (args.some((arg) => arg.includes(\"measure_perchannel\"))) {",
				"\tconsole.error(\"[Parsed_astats_1 @ 0x1] Option 'measure_perchannel' not found\");",
				"\tconsole.error(\"Conversion failed!\");",
				"\tprocess.exit(1);",
				"}",
				"process.exit(Bun.spawnSync([real, ...args], { stdout: \"inherit\", stderr: \"inherit\" }).exitCode ?? 1);",
			].join("\n"));
			process.env.BOPENCUT_FFMPEG = `"${process.execPath}" "${old}" "${ffmpeg}"`;
			const before = await ffmpegScan(noisy, { loudness: true }, AbortSignal.timeout(30_000));
			expect(before.pauses).toEqual([]);
			expect(before).not.toHaveProperty("pauseLevel");
			expect(before.frames?.times.length).toBeGreaterThan(20);
			expect((await ffmpegScan(quiet, { loudness: false }, AbortSignal.timeout(30_000))).pauses).toHaveLength(1);
		} finally {
			if (previous === undefined) delete process.env.BOPENCUT_FFMPEG;
			else process.env.BOPENCUT_FFMPEG = previous;
			await fs.rm(dir, { recursive: true, force: true });
		}
	});
});
