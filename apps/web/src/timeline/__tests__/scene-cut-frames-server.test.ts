import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TICKS_PER_SECOND } from "@/wasm";
import { ffmpegSceneSignal } from "../scene-cut-frames-server";
import { clipFrames, findSceneCuts } from "../scene-cuts";

const ffmpeg = Bun.which("ffmpeg");

/** A dark second, then a light 1.5 s: the cut is at exactly 1 s, at `rate` frames a second. */
function makeCutVideo(file: string, rate: number) {
	const out = spawnSync(ffmpeg!, [
		"-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", `testsrc2=s=160x90:r=${rate}:d=1,hue=b=-4`,
		"-f", "lavfi", "-i", `smptebars=s=160x90:r=${rate}:d=1.5`,
		"-filter_complex", "[0:v]format=yuv420p,setsar=1[a];[1:v]format=yuv420p,setsar=1[b];[a][b]concat=n=2:v=1:a=0",
		"-c:v", "libx264", "-g", "12", "-pix_fmt", "yuv420p", file,
	], { windowsHide: true });
	if (out.status !== 0) throw new Error(String(out.stderr));
}

describe.skipIf(!ffmpeg)("the shot detector's frames read with ffmpeg on the server", () => {
	let dir: string;
	beforeAll(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "scene-frames-")); });
	afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

	for (const rate of [30, 25]) {
		test(`a ${rate} fps file in a 30 fps project: the cut lands on the frame the editor shows it on`, async () => {
			const file = path.join(dir, `cut-${rate}.mp4`);
			makeCutVideo(file, rate);
			// A clip from 0.5 s of the file, 1.5 s long, at 3 s on the timeline: the cut is 0.5 s in, frame 15.
			const frames = clipFrames({ startTime: 3 * TICKS_PER_SECOND, duration: 1.5 * TICKS_PER_SECOND, trimStart: 0.5 * TICKS_PER_SECOND }, { numerator: 30, denominator: 1 });
			const signal = await ffmpegSceneSignal({ file, media: { width: 160, height: 90 }, times: frames.times, signal: AbortSignal.timeout(30_000), ffmpeg: [ffmpeg!] });
			expect(signal.changes.length).toBe(45);
			expect(findSceneCuts(signal, { sensitivity: 50, shortestFrames: 3, settleFrames: 7 })).toEqual([15]);
		});
	}

	test("an MPEG-TS file that starts after 0, with key frames 2 s apart: times are its own timestamps, as the editor's", async () => {
		// Red for 3 s, then blue; the muxer starts the file at about 1.4 s, so blue starts at that plus 3 s.
		const file = path.join(dir, "late-start.ts");
		const made = spawnSync(ffmpeg!, [
			"-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=red:s=96x54:r=30:d=3", "-f", "lavfi", "-i", "color=blue:s=96x54:r=30:d=3",
			"-filter_complex", "[0][1]concat=n=2:v=1", "-c:v", "libx264", "-g", "60", "-pix_fmt", "yuv420p", "-f", "mpegts", file,
		], { windowsHide: true });
		expect(made.status).toBe(0);
		const probe = spawnSync(ffmpeg!.replace(/ffmpeg(\.exe)?$/i, (_, ext) => `ffprobe${ext ?? ""}`), ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", file], { windowsHide: true, encoding: "utf8" });
		const fileStart = Number(probe.stdout.trim());
		expect(fileStart).toBeGreaterThan(1);
		// Clips that start 1.5 s and 2.5 s into the picture, 3 s long: the cut is at blue's first frame.
		for (const into of [1.5, 2.5]) {
			const frames = clipFrames({ startTime: 0, duration: 3 * TICKS_PER_SECOND, trimStart: (fileStart + into) * TICKS_PER_SECOND }, { numerator: 30, denominator: 1 });
			const blue = frames.times.findIndex((time) => time >= fileStart + 3 - 1e-6);
			const signal = await ffmpegSceneSignal({ file, media: { width: 96, height: 54 }, times: frames.times, signal: AbortSignal.timeout(30_000), ffmpeg: [ffmpeg!] });
			// No black frames where a seek landed late: the only cut is red to blue.
			expect(findSceneCuts(signal, { sensitivity: 50, shortestFrames: 3, settleFrames: 7 })).toEqual([blue]);
		}
	});

	test("times past the end of the file show its last frame", async () => {
		const file = path.join(dir, "cut-30.mp4");
		const times = [2.3, 2.45, 2.6, 2.9];
		const signal = await ffmpegSceneSignal({ file, media: { width: 160, height: 90 }, times, ffmpeg: [ffmpeg!] });
		expect(signal.changes.length).toBe(4);
		// The bars do not move: no change after the first frame, not even past the end.
		expect([...signal.changes.slice(1)].every((change) => change < 1)).toBe(true);
	});
});
