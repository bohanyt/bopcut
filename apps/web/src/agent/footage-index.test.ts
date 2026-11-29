import { afterAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { footageWindows, formatWindows, loudPeaks, parseMomentaryLoudness, parseSceneScores, windowCoverage, wordSignals } from "./footage-index";
import { parseIndexArgs, probeListing } from "../../scripts/footage-index";

const ebur = (t: number, m: number) => `[Parsed_ebur128_1 @ 000001d5] t: ${t.toFixed(6)}   TARGET:-23 LUFS    M:${m.toFixed(1).padStart(6)} S: -30.1     I: -28.0 LUFS       LRA:   0.0 LU`;
const series = (values: number[]) => ({ start: 0.1, step: 0.1, values });

describe("footage index", () => {
	test("reads ffmpeg's scene scores and momentary loudness", () => {
		const scenes = parseSceneScores([
			"[Parsed_metadata_2 @ 000001d53cb29080] frame:0    pts:92160   pts_time:6",
			"[Parsed_metadata_2 @ 000001d53cb29080] lavfi.scene_score=1.000000",
			"[Parsed_metadata_2 @ 000001d53cb29080] frame:1    pts:96000   pts_time:6.25",
			"[Parsed_metadata_2 @ 000001d53cb29080] lavfi.scene_score=0.412300",
		].join("\n"));
		expect(scenes).toEqual([{ time: 6, score: 1 }, { time: 6.25, score: 0.4123 }]);
		const loudness = parseMomentaryLoudness([ebur(0.099979, -163.5), ebur(0.199979, -33.14), "[Parsed_ebur128_1 @ 000001d5] Summary:"].join("\n"));
		expect(loudness).toEqual({ start: 0.1, step: 0.1, values: [-120, -33.1] });
		expect(parseMomentaryLoudness("no frame log")).toBeNull();
	});

	test("a loud moment counts once, at its peak, against the stretch before it", () => {
		// 30 s at -30 LUFS, then a shout at -14 for 0.8 s, then back.
		const values = [...Array(300).fill(-30), ...Array(8).fill(-14), ...Array(50).fill(-30)];
		const peaks = loudPeaks(series(values));
		expect(peaks).toHaveLength(1);
		expect(peaks[0]).toMatchObject({ kind: "loud", time: 29.9, strength: 1.6, detail: "16 LU over the last 20 s" });
		// Steady loud sound is not a moment.
		expect(loudPeaks(series(Array(400).fill(-14)))).toEqual([]);
	});

	test("reaction words and bursts of fast speech are signals", () => {
		const words = [{ text: "WKWKWK", start: 5, end: 5.4 }, { text: "biasa", start: 7, end: 7.2 },
			...Array.from({ length: 15 }, (_, i) => ({ text: `w${i}`, start: 20 + i * 0.2, end: 20.15 + i * 0.2 }))];
		const signals = wordSignals(words);
		expect(signals.map((signal) => [signal.kind, signal.time])).toEqual([["keyword", 5], ["burst", 22.6]]);
	});

	test("signals close together form one window with setup and payoff; a cut nobody talks over is a silent visual", () => {
		const words = [{ text: "terus", start: 0.5, end: 0.8 }, { text: "lihat", start: 40, end: 40.3 }];
		const windows = footageWindows({
			duration: 120,
			scenes: [{ time: 12, score: 0.9 }, { time: 14, score: 0.5 }, { time: 40, score: 0.6 }, { time: 80, score: 0.1 }],
			loudness: null, words,
		});
		expect(windows.map((window) => [window.start, window.end, window.reasons])).toEqual([
			[8, 17, ["scene ×2", "silent-visual ×2"]],
			[36, 43, ["scene ×1"]],
		]);
		expect(formatWindows(windows).split("\n")[0]).toStartWith("1. 0:08–0:17 (9 s) score ");
		// Without words, quiet sound around a cut marks it the same way.
		const quiet = footageWindows({ duration: 20, scenes: [{ time: 10, score: 1 }], loudness: series(Array(200).fill(-60)), words: null });
		expect(quiet[0].reasons).toEqual(["scene ×1", "silent-visual ×1"]);
		expect(footageWindows({ duration: 20, scenes: [{ time: 10, score: 1 }], loudness: series(Array(200).fill(-20)), words: null })[0].reasons).toEqual(["scene ×1"]);
	});

	test("coverage counts overlapping windows once", () => {
		expect(windowCoverage([{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 50, end: 60 }], 100)).toBe(0.25);
	});

	test("the command line and ffmpeg's stream listing", () => {
		expect(parseIndexArgs(["--file", "live.mp4", "--top", "5", "--scene", "0.1", "--keyframes"])).toMatchObject({ file: "live.mp4", top: 5, decode: "nokey", window: { sceneThreshold: 0.2 } });
		expect(() => parseIndexArgs([])).toThrow("--file");
		expect(() => parseIndexArgs(["--file", "a.mp4", "--hwaccel", "cuda;rm"])).toThrow("--hwaccel");
		expect(probeListing("  Duration: 01:02:03.50, start: 0\n  Stream #0:0[0x1](und): Video: h264 (High)\n  Stream #0:1[0x2](und): Audio: aac (LC)")).toEqual({ duration: 3723.5, video: true, audio: true });
		expect(probeListing("  Duration: 00:00:10.00\n  Stream #0:0: Audio: pcm_s16le")).toEqual({ duration: 10, video: false, audio: true });
	});

	const ffmpeg = Bun.which("ffmpeg");
	const dirs: string[] = [];
	afterAll(async () => { for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true }); });

	test.skipIf(!ffmpeg)("a recording with a silent cut surfaces that moment, and a second run reuses the index", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "footage-"));
		dirs.push(dir);
		const file = path.join(dir, "fixture.mp4");
		// Black for 6 s, then white: a cut with no sound around it.
		const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=160x90:d=6:r=10", "-f", "lavfi", "-i", "color=c=white:s=160x90:d=6:r=10",
			"-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-filter_complex", "[0][1]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2", "-t", "12", "-c:v", "libx264", "-c:a", "aac", file]);
		expect(made.exitCode).toBe(0);
		const run = () => {
			const out = Bun.spawnSync([process.execPath, path.join(import.meta.dir, "../../scripts/footage-index.ts"), "--file", file, "--json"], {
				env: { ...process.env, AGENT_WORKSPACE: dir, BOPENCUT_FFMPEG: ffmpeg! },
			});
			return JSON.parse(out.stdout.toString());
		};
		const first = run();
		expect(first.reusedIndex).toBe(false);
		expect(first.windows[0]).toMatchObject({ start: 2, reasons: ["scene ×1", "silent-visual ×1"] });
		expect(first.windows[0].signals[0]).toMatchObject({ kind: "scene", time: 6 });
		expect(run().reusedIndex).toBe(true);
	});
});
