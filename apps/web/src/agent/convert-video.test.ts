import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { promises as fs, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetH264Encoders } from "@/media/h264-encoder";
import type { Runner } from "@/retrieval/server";
import { parseArgs } from "../../scripts/agent";
import { convertVideoCommand } from "./convert-video";

let filesRoot: string;
beforeAll(async () => {
	filesRoot = await fs.mkdtemp(path.join(os.tmpdir(), "agent-convert-video-"));
});
afterAll(async () => {
	await fs.rm(filesRoot, { recursive: true, force: true });
});
beforeEach(() => resetH264Encoders());

/** A stand-in video: what ffprobe reads from it. */
const video = (codec: string, pixelFormat: string) => JSON.stringify({ codec, pixelFormat });

/**
 * Stand-in tools: ffprobe reads the JSON a stand-in video holds (anything else is data it cannot read), each
 * alpha sample is `alpha` (one byte per pixel), FFmpeg lists only libx264, and the encode writes a stand-in
 * video of the codec it was asked for, reporting half of the 8 s on the way.
 */
function tools({ alpha = [255, 255], encodeError }: { alpha?: number[]; encodeError?: string } = {}) {
	const calls: string[][] = [];
	const runner: Runner = async (command, args) => {
		calls.push([command, ...args]);
		if (args.includes("-encoders")) return { stdout: " V....D libx264              libx264 H.264 (codec h264)", stderr: "" };
		if (command === "ffprobe") {
			let facts: { codec: string; pixelFormat: string };
			try {
				facts = JSON.parse(readFileSync(args.at(-1)!, "utf8"));
			} catch {
				throw Object.assign(new Error("ffprobe failed"), { stderr: "Invalid data found when processing input" });
			}
			return { stdout: JSON.stringify({ streams: [{ codec_name: facts.codec, pix_fmt: facts.pixelFormat }], format: { duration: "8.000000" } }), stderr: "" };
		}
		if (args.includes("format=rgba,alphaextract")) {
			writeFileSync(args.at(-1)!, Uint8Array.from(alpha));
			return { stdout: "", stderr: "" };
		}
		throw new Error(`unexpected run: ${command} ${args.join(" ")}`);
	};
	const encodeRunner = (onOutput: (text: string) => void): Runner => async (command, args) => {
		calls.push([command, ...args]);
		if (encodeError) throw Object.assign(new Error("ffmpeg failed"), { stderr: encodeError });
		onOutput("out_time_us=4000000\nprogress=continue\n");
		writeFileSync(args.at(-1)!, video(args.includes("libvpx-vp9") ? "vp9" : "h264", args.includes("libvpx-vp9") ? "yuva420p" : "yuv420p"));
		return { stdout: "", stderr: "" };
	};
	const encodes = () => calls.filter((call) => call.includes("-progress"));
	return { runner, encodeRunner, calls, encodes, options: { runner, encodeRunner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] } };
}

const signal = () => new AbortController().signal;
const listing = async (folder: string) => (await fs.readdir(path.join(filesRoot, folder))).sort();

test("a recording with transparent pixels becomes VP9 WebM with alpha next to it, every audio track kept (#1644)", async () => {
	await fs.mkdir(path.join(filesRoot, "ndi"), { recursive: true });
	await fs.writeFile(path.join(filesRoot, "ndi", "arti.mov"), video("speedhq", "yuva422p"));
	const fake = tools({ alpha: [255, 0] });
	const progress: number[] = [];
	const answer = await convertVideoCommand({ file: "ndi/arti.mov", replace: false }, filesRoot, signal(), { ...fake.options, onProgress: (share) => progress.push(share) });
	expect(answer).toEqual({
		path: "ndi/arti.mov.webm", source: "ndi/arti.mov", codec: "speedhq", hadAlpha: true, target: "vp9-webm-alpha", encoder: "libvpx-vp9", converted: true,
		asset: { path: "ndi/arti.mov.webm", type: "video", name: "arti" },
	});
	const [encode] = fake.encodes();
	expect(encode.join(" ")).toContain("-map 0:v:0 -map 0:a? -c:v libvpx-vp9");
	expect(encode).toContain("libopus");
	expect(progress).toEqual([0.5]);
	// The sampled frames went to a private folder, and the file written while encoding was renamed.
	const frame = fake.calls.find((call) => call.includes("format=rgba,alphaextract"))!.at(-1)!;
	expect(path.relative(filesRoot, frame).startsWith("..")).toBe(true);
	expect(await listing("ndi")).toEqual(["arti.mov", "arti.mov.webm"]);
	expect(JSON.parse(await fs.readFile(path.join(filesRoot, "ndi", "arti.mov.webm"), "utf8"))).toMatchObject({ codec: "vp9" });
});

test("an opaque video becomes H.264 MP4, and a newer conversion is answered as it is until replace or a newer source (#1644)", async () => {
	await fs.mkdir(path.join(filesRoot, "prores"), { recursive: true });
	const source = path.join(filesRoot, "prores", "take.mov");
	await fs.writeFile(source, video("prores", "yuva444p10le"));
	const fake = tools();
	const made = await convertVideoCommand({ file: "prores/take.mov", replace: false }, filesRoot, signal(), fake.options);
	expect(made).toMatchObject({ path: "prores/take.mov.mp4", codec: "prores", hadAlpha: false, target: "h264-mp4", encoder: "libx264", converted: true });
	expect(fake.encodes()).toHaveLength(1);
	expect(fake.encodes()[0]).toContain("aac");

	const again = await convertVideoCommand({ file: "prores/take.mov", replace: false }, filesRoot, signal(), fake.options);
	expect(again).toMatchObject({ path: "prores/take.mov.mp4", codec: "prores", hadAlpha: false, encoder: null, converted: false });
	expect(fake.encodes()).toHaveLength(1);

	expect(await convertVideoCommand({ file: "prores/take.mov", replace: true }, filesRoot, signal(), fake.options)).toMatchObject({ converted: true });
	expect(fake.encodes()).toHaveLength(2);

	// The recording changed after its conversion: converted again.
	const later = new Date(Date.now() + 60_000);
	await fs.utimes(source, later, later);
	expect(await convertVideoCommand({ file: "prores/take.mov", replace: false }, filesRoot, signal(), fake.options)).toMatchObject({ converted: true });
	expect(fake.encodes()).toHaveLength(3);
	expect(await listing("prores")).toEqual(["take.mov", "take.mov.mp4"]);
});

test("a file of the conversion's name that holds another codec, or that FFmpeg cannot read, is converted over (#1644)", async () => {
	await fs.mkdir(path.join(filesRoot, "other"), { recursive: true });
	await fs.writeFile(path.join(filesRoot, "other", "clip.mkv"), video("hevc", "yuv420p10le"));
	await fs.writeFile(path.join(filesRoot, "other", "clip.mkv.mp4"), "half written");
	const fake = tools();
	expect(await convertVideoCommand({ file: "other/clip.mkv", replace: false }, filesRoot, signal(), fake.options)).toMatchObject({ codec: "hevc", converted: true });
	expect(JSON.parse(await fs.readFile(path.join(filesRoot, "other", "clip.mkv.mp4"), "utf8"))).toMatchObject({ codec: "h264" });
});

test("a failed encode keeps the earlier conversion and leaves nothing behind (#1644)", async () => {
	await fs.mkdir(path.join(filesRoot, "broken"), { recursive: true });
	const source = path.join(filesRoot, "broken", "rec.mov");
	await fs.writeFile(path.join(filesRoot, "broken", "rec.mov.mp4"), video("h264", "yuv420p"));
	await fs.writeFile(source, video("prores", "yuv422p10le"));
	const later = new Date(Date.now() + 60_000);
	await fs.utimes(source, later, later);
	const fake = tools({ encodeError: "Error while decoding stream #0:0" });
	await expect(convertVideoCommand({ file: "broken/rec.mov", replace: false }, filesRoot, signal(), fake.options))
		.rejects.toThrow("broken/rec.mov could not be converted: ffmpeg failed: Error while decoding stream #0:0");
	// Data FFmpeg cannot read is the file's fault: no other encoder is tried.
	expect(fake.encodes()).toHaveLength(1);
	expect(await listing("broken")).toEqual(["rec.mov", "rec.mov.mp4"]);
	expect(JSON.parse(await fs.readFile(path.join(filesRoot, "broken", "rec.mov.mp4"), "utf8"))).toMatchObject({ codec: "h264" });
});

test("a conversion larger than BOPENCUT_CONVERT_MAX_MB is not saved (#1644)", async () => {
	await fs.mkdir(path.join(filesRoot, "large"), { recursive: true });
	await fs.writeFile(path.join(filesRoot, "large", "long.mov"), video("prores", "yuv422p10le"));
	const configured = process.env.BOPENCUT_CONVERT_MAX_MB;
	process.env.BOPENCUT_CONVERT_MAX_MB = "0.00001";
	try {
		const fake = tools();
		await expect(convertVideoCommand({ file: "large/long.mov", replace: false }, filesRoot, signal(), fake.options))
			.rejects.toThrow("The converted video would be larger than 0 MB (BOPENCUT_CONVERT_MAX_MB); nothing was saved.");
		expect(fake.encodes()[0].join(" ")).toContain("-fs 10");
	} finally {
		if (configured === undefined) delete process.env.BOPENCUT_CONVERT_MAX_MB;
		else process.env.BOPENCUT_CONVERT_MAX_MB = configured;
	}
	expect(await listing("large")).toEqual(["long.mov"]);
});

test("without FFmpeg the answer names BOPENCUT_FFMPEG; a missing file, a path outside the folder or no video is said (#1644)", async () => {
	await fs.writeFile(path.join(filesRoot, "song.mp3"), "not a stand-in video");
	const missing: Runner = async () => {
		throw Object.assign(new Error("spawn ffprobe ENOENT"), { code: "ENOENT" });
	};
	await expect(convertVideoCommand({ file: "song.mp3", replace: false }, filesRoot, signal(), { runner: missing, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] }))
		.rejects.toThrow("ffprobe was not found. Install it or set BOPENCUT_FFMPEG.");
	const fake = tools();
	await expect(convertVideoCommand({ file: "song.mp3", replace: false }, filesRoot, signal(), fake.options))
		.rejects.toThrow("song.mp3 could not be read as a video: ffprobe failed: Invalid data found when processing input");
	await expect(convertVideoCommand({ file: "nope.mov", replace: false }, filesRoot, signal(), fake.options)).rejects.toThrow("No file at nope.mov under AGENT_FILES_ROOT.");
	await expect(convertVideoCommand({ file: "../outside.mov", replace: false }, filesRoot, signal(), fake.options)).rejects.toThrow();
	await expect(convertVideoCommand({ file: " ", replace: false }, filesRoot, signal(), fake.options)).rejects.toThrow("Pass --file");
});

test("the CLI takes convert-video --file PATH [--replace] with no time limit of its own (#1644)", () => {
	expect(parseArgs(["convert-video", "--file", "ndi/arti.mov"])).toEqual({ command: "convert-video", input: { file: "ndi/arti.mov", replace: false }, timeoutMs: 86_400_000 });
	expect(parseArgs(["convert-video", "--file", "a.mov", "--replace", "--timeout", "60"])).toEqual({ command: "convert-video", input: { file: "a.mov", replace: true }, timeoutMs: 60_000 });
	expect(() => parseArgs(["convert-video"])).toThrow("Use convert-video --file PATH");
});
