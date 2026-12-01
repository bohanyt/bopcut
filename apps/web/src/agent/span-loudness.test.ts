import { describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ffmpegScan } from "./clean-takes-server";
import { parseIntegratedLoudness } from "./series";
import { type FrameLoudness, frameCollector, loudnessGain, MONO_IN_STEREO, parseFrameLine, spanLoudness } from "./span-loudness";

/** A frame log every 0.1 s up to `seconds`, the momentary loudness and peak given by the time each frame ends. */
function frames(seconds: number, at: (time: number) => { momentary: number; peak: number }): FrameLoudness {
	const log: FrameLoudness = { times: [], momentary: [], peaks: [] };
	for (let i = 1; i <= Math.round(seconds * 10); i++) {
		const time = i / 10;
		const { momentary, peak } = at(time);
		log.times.push(time);
		log.momentary.push(time < 0.4 ? -120.7 : momentary);
		log.peaks.push(peak);
	}
	return log;
}

describe("loudness of spans", () => {
	test("reads ebur128's frame log lines, the loudest channel's peak, and skips other lines", () => {
		expect(parseFrameLine("[Parsed_ebur128_1 @ 0000022] t: 0.399977   TARGET:-23 LUFS    M: -27.8 S:-120.7     I: -27.8 LUFS       LRA:   0.0 LU  FTPK: -24.1 dBFS  TPK: -24.1 dBFS"))
			.toEqual({ time: 0.399977, momentary: -27.8, peak: -24.1 });
		expect(parseFrameLine("[Parsed_ebur128_1 @ 0000026] t: 0.5   TARGET:-23 LUFS    M: -20.8 S:-120.7     I: -20.8 LUFS       LRA:   0.0 LU  FTPK: -18.1 -24.1 dBFS  TPK: -18.1 -24.1 dBFS"))
			.toMatchObject({ momentary: -20.8, peak: -18.1 });
		expect(parseFrameLine("[Parsed_ebur128_1 @ 0000026] t: 0.1   TARGET:-23 LUFS    M:-inf S:-inf     I: -70.0 LUFS       LRA:   0.0 LU  FTPK: -inf dBFS  TPK: -inf dBFS"))
			.toEqual({ time: 0.1, momentary: -Infinity, peak: -Infinity });
		const collect = frameCollector();
		expect(collect.line("[silencedetect @ 01] silence_start: 1.2")).toBe(false);
		expect(collect.result()).toBeNull();
	});

	test("the gated integrated loudness and the true peak of the blocks inside a span", () => {
		// -20 LUFS speech from 1 to 3 s, -45 LUFS room noise around it; a -6 dBTP pop at 3.5 s, outside the span.
		const log = frames(5, (time) => ({ momentary: time > 1.35 && time <= 3.05 ? -20 : -45, peak: time === 3.5 ? -6 : time > 1 && time <= 3 ? -9 : -30 }));
		expect(spanLoudness([{ frames: log, start: 1, end: 3 }])).toEqual({ integrated: -20, truePeak: -9 });
		// The quiet blocks around the speech fall under the relative gate (10 LU under the level).
		expect(spanLoudness([{ frames: log, start: 0.5, end: 3.4 }]).integrated).toBe(-20);
		expect(spanLoudness([{ frames: log, start: 3.2, end: 4 }])).toEqual({ integrated: -45, truePeak: -6 });
		// Nothing over -70 LUFS: no loudness.
		expect(spanLoudness([{ frames: frames(2, () => ({ momentary: -90, peak: -80 })), start: 0, end: 2 }])).toEqual({ integrated: null, truePeak: -80 });
	});

	test("pieces of two recordings count together, and a piece too short for a block counts the blocks centred in it", () => {
		const loud = frames(3, () => ({ momentary: -14, peak: -3 }));
		const quiet = frames(3, () => ({ momentary: -24, peak: -12 }));
		// Equal lengths 10 LU apart: the mean energy is 7.4 LU over the quieter one.
		expect(spanLoudness([{ frames: loud, start: 0.5, end: 2.5 }, { frames: quiet, start: 0.5, end: 2.5 }])).toEqual({ integrated: -16.6, truePeak: -3 });
		expect(spanLoudness([{ frames: quiet, start: 1, end: 1.25 }])).toEqual({ integrated: -24, truePeak: -12 });
	});

	test("the gain reaches the target unless the true peak would pass the ceiling", () => {
		expect(loudnessGain({ integrated: -22, truePeak: -10 }, { target: -16, ceiling: -1 })).toBe(6);
		expect(loudnessGain({ integrated: -22, truePeak: -4 }, { target: -16, ceiling: -1 })).toBe(3);
		expect(loudnessGain({ integrated: -8.04, truePeak: null }, { target: -16, ceiling: -1 })).toBe(-8);
		expect(loudnessGain({ integrated: -90, truePeak: -80 }, { target: -16, ceiling: -1 })).toBe(20);
		expect(loudnessGain({ integrated: null, truePeak: -3 }, { target: -16, ceiling: -1 })).toBeNull();
	});

	const ffmpeg = Bun.which("ffmpeg");
	test.skipIf(!ffmpeg)("one ffmpeg pass gives a stretch's loudness as ffmpeg measures the stretch alone (in stereo), and the pauses", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "span-loudness-"));
		const previous = process.env.BOPENCUT_FFMPEG;
		process.env.BOPENCUT_FFMPEG = ffmpeg!;
		try {
			// Mono: 2 s of a loud tone, 1 s of silence, then 2 s of a tone 12 dB quieter.
			const file = path.join(dir, "take.wav");
			const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y",
				"-f", "lavfi", "-i", "sine=f=330:d=2:sample_rate=48000", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=1", "-f", "lavfi", "-i", "sine=f=550:d=2:sample_rate=48000",
				"-filter_complex", "[0]volume=4[a];[2]volume=1[c];[a][1][c]concat=n=3:v=0:a=1", file]);
			expect(made.exitCode).toBe(0);
			const scan = await ffmpegScan(file, { loudness: true }, AbortSignal.timeout(30_000));
			expect(scan.pauses).toHaveLength(1);
			expect(scan.pauses[0][0]).toBeCloseTo(2, 1);
			const alone = (start: number, seconds: number) => parseIntegratedLoudness(Bun.spawnSync([ffmpeg!, "-hide_banner", "-nostats",
				"-ss", String(start), "-t", String(seconds), "-i", file, "-af", "ebur128", "-f", "null", "-"]).stderr.toString());
			// The editor plays a mono recording on both channels: 3 LU louder than ffmpeg measures the file.
			for (const [start, end] of [[0.2, 1.8], [3.2, 4.8], [0, 5]]) {
				const measured = spanLoudness([{ frames: scan.frames!, start, end }]).integrated!;
				expect(Math.abs(measured - MONO_IN_STEREO - alone(start, end - start)!)).toBeLessThan(0.5);
			}
			// A stereo recording counts as it is: the same sound at full level on both channels measures as the mono one heard in the editor.
			const stereo = path.join(dir, "stereo.wav");
			expect(Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", "-i", file, "-af", "pan=stereo|c0=c0|c1=c0", stereo]).exitCode).toBe(0);
			const both = await ffmpegScan(stereo, { loudness: true }, AbortSignal.timeout(30_000));
			const heard = (frames: FrameLoudness) => spanLoudness([{ frames, start: 0.2, end: 1.8 }]).integrated!;
			expect(Math.abs(heard(both.frames!) - heard(scan.frames!))).toBeLessThan(0.2);
			expect((await ffmpegScan(file, { loudness: false }, AbortSignal.timeout(30_000))).frames).toBeNull();
		} finally {
			if (previous === undefined) delete process.env.BOPENCUT_FFMPEG;
			else process.env.BOPENCUT_FFMPEG = previous;
			await fs.rm(dir, { recursive: true, force: true });
		}
	});
});
