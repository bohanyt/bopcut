import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { parseArgs } from "../../scripts/agent";
import { MAX_REVERSE_SECONDS, reverseCommand, reversedSlices, sliceSeconds } from "./reverse";

let root: string;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-reverse-"));
});
afterAll(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

test("the CLI takes a range, --mute and an hour", () => {
	expect(parseArgs(["reverse", "--name", "back", "--file", "talk.mp4", "--start", "2", "--end", "6"])).toEqual({
		command: "reverse", timeoutMs: 3_600_000,
		input: { name: "back", file: "talk.mp4", projectId: undefined, media: undefined, start: 2, end: 6, replace: false },
	});
	expect(parseArgs(["reverse", "--name", "back", "--file", "talk.mp4", "--mute"])).toMatchObject({ input: { sound: false } });
	expect(() => parseArgs(["reverse", "--file", "talk.mp4"])).toThrow("Use reverse --name NAME (--file PATH | --project-id ID --media NAME) [--start SECONDS] [--end SECONDS] [--mute] [--replace]");
});

test("slices hold about 200 MB of frames, from half a second to ten, and go last one first", () => {
	expect(sliceSeconds({ width: 1920, height: 1080, fps: 30 })).toBe(2.2);
	expect(sliceSeconds({ width: 3840, height: 2160, fps: 60 })).toBe(0.5);
	expect(sliceSeconds({ width: 320, height: 180, fps: 25 })).toBe(10);
	expect(reversedSlices(5, 2)).toEqual([[4, 1], [2, 2], [0, 2]]);
	expect(reversedSlices(4, 2)).toEqual([[2, 2], [0, 2]]);
	expect(reversedSlices(0.3, 2)).toEqual([[0, 0.3]]);
});

// A stand-in for ffmpeg and ffprobe (CI has no ffmpeg): ffprobe answers a 30 s clip with sound, ffmpeg logs its arguments.
test("each slice is reversed apart and joined last first; the sound is reversed whole; a picture or a long range is refused", async () => {
	await fs.writeFile(path.join(root, "talk.mp4"), "video");
	await fs.writeFile(path.join(root, "photo.png"), "picture");
	const runs: string[][] = [];
	const runner: Runner = async (command, args) => {
		const file = args.at(-1)!;
		if (command === "ffprobe") {
			const picture = file.endsWith(".png");
			return { stdout: JSON.stringify({
				streams: [{ codec_type: "video", width: 1280, height: 720, avg_frame_rate: "30/1" }, ...(picture ? [] : [{ codec_type: "audio" }])],
				format: picture ? { format_name: "png_pipe" } : { duration: "30", format_name: "mov,mp4" },
			}), stderr: "" };
		}
		runs.push(args);
		if (file !== "-") await fs.writeFile(file, "out");
		return { stdout: "", stderr: "" };
	};
	const fake = { runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"], slice: 2 };
	const result = await reverseCommand({ name: "back", file: "talk.mp4", start: 3, end: 8, replace: false }, root, AbortSignal.timeout(10_000), fake);
	expect(result).toMatchObject({ reversed: "reversed/back.mp4", start: 3, end: 8, duration: 5, sound: true, asset: { path: "reversed/back.mp4", type: "video" } });
	// The slices start at 7, 5 and 3 s of the source, each reversed on its own.
	const parts = runs.filter((args) => args.includes("-vf"));
	expect(parts.map((args) => [args[args.indexOf("-ss") + 1], args[args.indexOf("-t") + 1]])).toEqual([["7", "1"], ["5", "2"], ["3", "2"]]);
	expect(parts.every((args) => args[args.indexOf("-vf") + 1].endsWith(",reverse"))).toBe(true);
	const sound = runs.find((args) => args.includes("-af"))!;
	expect(sound.slice(sound.indexOf("-ss"), sound.indexOf("-ss") + 2)).toEqual(["-ss", "3"]);
	expect(sound).toContain("areverse");
	expect(sound).toContain("0:a:0");
	expect(await fs.readFile(path.join(root, "reversed", "back.mp4"), "utf8")).toBe("out");

	await expect(reverseCommand({ name: "back", file: "talk.mp4", start: 3, end: 8, replace: false }, root, AbortSignal.timeout(10_000), fake)).rejects.toThrow("already exists");
	await expect(reverseCommand({ name: "still", file: "photo.png", replace: true }, root, AbortSignal.timeout(10_000), fake)).rejects.toThrow("a picture looks the same backwards");
	await expect(reverseCommand({ name: "long", file: "talk.mp4", start: 0, end: MAX_REVERSE_SECONDS + 1, replace: true }, root, AbortSignal.timeout(10_000), fake)).rejects.toThrow("at most 10 minutes");
	// Past the end of the file: up to its end.
	expect(await reverseCommand({ name: "tail", file: "talk.mp4", start: 28, end: 31, replace: true }, root, AbortSignal.timeout(10_000), fake)).toMatchObject({ end: 30, duration: 2 });
	// Without its sound by choice: no sound run, and only the picture goes in.
	runs.length = 0;
	expect(await reverseCommand({ name: "quiet", file: "talk.mp4", start: 0, end: 2, sound: false, replace: false }, root, AbortSignal.timeout(10_000), fake)).toMatchObject({ sound: false });
	expect(runs.some((args) => args.includes("-af"))).toBe(false);
	expect(runs.at(-1)).not.toContain("1:a:0");
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("ffmpeg itself: the frames come in the opposite order, in slices too, with the sound", async () => {
	const quiet = ["-nostdin", "-hide_banner", "-loglevel", "error"];
	// Each frame a shade brighter than the one before: frame N is grey 16 + N * 7.
	await runProcess("ffmpeg", [...quiet, "-f", "lavfi", "-i", "color=gray:size=64x64:rate=10:duration=3,geq=lum='16+N*7':cb=128:cr=128",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", path.join(root, "ramp.mp4")]);
	const real = { runner: runProcess, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] };
	const shades = async (file: string) => {
		const raw = path.join(root, `${path.basename(file)}.gray`);
		await runProcess("ffmpeg", [...quiet, "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-y", raw]);
		const bytes = await fs.readFile(raw);
		const frames: number[] = [];
		for (let at = 0; at + 4096 <= bytes.length; at += 4096) frames.push(Math.round(bytes.subarray(at, at + 4096).reduce((sum, value) => sum + value, 0) / 4096));
		return frames;
	};
	const source = await shades(path.join(root, "ramp.mp4"));
	expect(new Set(source).size).toBe(30);
	for (const slice of [undefined, 0.7]) {
		const result = await reverseCommand({ name: `ramp-${slice ? "sliced" : "one"}`, file: "ramp.mp4", start: 0.5, end: 2.5, replace: true }, root, AbortSignal.timeout(60_000), { ...real, slice });
		const frames = await shades(path.join(root, result.reversed));
		// Frames 5 to 24 of the source, last one first.
		expect(frames).toEqual(source.slice(5, 25).reverse());
		const { stdout } = await runProcess("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", path.join(root, result.reversed)]);
		expect(stdout.trim()).toBe("aac");
	}
});
