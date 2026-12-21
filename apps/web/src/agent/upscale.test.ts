import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import { parseArgs } from "../../scripts/agent";
import { clipOutputName, handleToolGet, handleToolPost } from "./tool-route";
import { fitUpscaled, upscaleCommand, type UpscaleInput } from "./upscale";

// Stand-ins for ffmpeg, ffprobe and an upscaler (CI has no ffmpeg). A "file" here is JSON: {seconds, width,
// height, audio} for a video, {still: true, width, height} for a picture. ffmpeg logs its arguments.
let root: string;
let data: string;
let log: string;
const node = (script: string) => [process.execPath, script];
let ffmpeg: string[];
let ffprobe: string[];
let upscaler: (mode?: string) => string;
const savedData = process.env.BOPENCUT_DATA;

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "upscale-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "upscale-data-"));
	process.env.BOPENCUT_DATA = data;
	log = path.join(data, "ffmpeg.log");
	const scripts = { ffmpeg: path.join(data, "ffmpeg.js"), ffprobe: path.join(data, "ffprobe.js"), upscaler: path.join(data, "upscaler.js") };
	await fs.writeFile(scripts.ffmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(argv) + "\\n");
		const value = (flag) => argv[argv.indexOf(flag) + 1];
		const inputs = argv.flatMap((arg, i) => arg === "-i" ? [argv[i + 1]] : []);
		const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
		const out = argv.at(-1);
		const size = argv.includes("-vf") && /^scale=(\\d+):(\\d+)/.exec(value("-vf"));
		const sized = (file) => size ? { ...file, width: Number(size[1]), height: Number(size[2]) } : file;
		if (argv.includes("-frames:v")) {
			fs.writeFileSync(out, JSON.stringify(sized({ ...read(inputs[0]), still: true })));
		} else if (inputs.length === 2) {
			// The upscaled picture with the range's sound.
			const picture = read(inputs[0]);
			fs.writeFileSync(out, JSON.stringify(sized({ seconds: picture.seconds, width: picture.width, height: picture.height, audio: read(inputs[1]).audio })));
		} else {
			const source = read(inputs[0]);
			const seconds = Math.max(0, Math.min(source.seconds - Number(value("-ss")), Number(value("-t"))));
			fs.writeFileSync(out, JSON.stringify({ seconds, width: source.width - source.width % 2, height: source.height - source.height % 2, audio: source.audio }));
		}
	`);
	await fs.writeFile(scripts.ffprobe, `
		const fs = require("node:fs");
		let file;
		try { file = JSON.parse(fs.readFileSync(process.argv.at(-1), "utf8")); } catch { console.error("Invalid data found when processing input"); process.exit(1); }
		const streams = file.width && (file.still || file.seconds > 0) ? [{ width: file.width, height: file.height }] : [];
		console.log(JSON.stringify({ streams, format: file.still ? { format_name: "png_pipe" } : { duration: String(file.seconds), format_name: "mov,mp4,m4a,3gp,3g2,mj2" } }));
	`);
	// Writes --in --scale times as large, or misbehaves as its first argument says.
	await fs.writeFile(scripts.upscaler, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const mode = process.argv[2];
		if (mode === "fail") { console.error("upscaling model missing"); process.exit(3); }
		const input = JSON.parse(fs.readFileSync(arg("--in"), "utf8"));
		const scale = Number(arg("--scale"));
		const made = { ...input, width: input.width * scale, height: input.height * scale, audio: undefined };
		if (mode === "short") made.seconds -= 0.5;
		if (mode === "shape") made.height = input.height * scale / 2;
		if (mode === "same") Object.assign(made, { width: input.width, height: input.height });
		if (mode !== "none") fs.writeFileSync(arg("--out"), JSON.stringify(made));
	`);
	ffmpeg = node(scripts.ffmpeg);
	ffprobe = node(scripts.ffprobe);
	upscaler = (mode = "ok") => `"${process.execPath}" "${scripts.upscaler}" ${mode}`;
	await fs.writeFile(path.join(root, "old.mp4"), JSON.stringify({ seconds: 10, width: 641, height: 360, audio: "speech" }));
	await fs.writeFile(path.join(root, "hd.mp4"), JSON.stringify({ seconds: 4, width: 1282, height: 721 }));
	await fs.writeFile(path.join(root, "tall.mp4"), JSON.stringify({ seconds: 4, width: 720, height: 1280 }));
	await fs.writeFile(path.join(root, "uhd.mp4"), JSON.stringify({ seconds: 4, width: 3840, height: 2160 }));
	await fs.writeFile(path.join(root, "meme.png"), JSON.stringify({ still: true, width: 300, height: 200 }));
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
});

const upscale = (input: Partial<UpscaleInput>, options: Parameters<typeof upscaleCommand>[3] = {}) =>
	upscaleCommand({ name: "clip", replace: true, ...input }, root, AbortSignal.timeout(20_000), { setting: upscaler(), runner: runProcess, ffmpeg, ffprobe, ...options });
const saved = async (file: string) => JSON.parse(await fs.readFile(path.join(root, file), "utf8"));
const ffmpegRuns = async () => (await fs.readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as string[]);

test("a video's range comes back larger, lined up with the range and with its sound", async () => {
	await fs.rm(log, { force: true });
	expect(await upscale({ file: "old.mp4", start: 2, end: 5, scale: 2 })).toEqual({
		upscaled: "upscaled/clip.mp4", source: "old.mp4", scale: 2, width: 1280, height: 720, start: 2, end: 5, duration: 3,
		asset: { path: "upscaled/clip.mp4", type: "video", name: "clip upscaled" },
	});
	expect(await saved("upscaled/clip.mp4")).toEqual({ seconds: 3, width: 1280, height: 720, audio: "speech" });
	const [range, final] = await ffmpegRuns();
	// The range keeps the sound the clip plays; the result is H.264 that browsers play.
	expect(range.join(" ")).toContain("-map 0:v:0 -map 0:a:0? -sn -dn -vf scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1");
	expect(final.join(" ")).toContain("-map 0:v:0 -map 1:a? -vf scale=1280:720:flags=lanczos -c:v libx264");
	expect(final).toContain("+faststart");
});

test("results larger than 4K are scaled down to fit, either way round; a 4K video is not upscaled", async () => {
	expect(fitUpscaled(5128, 2880, { long: 3840, short: 2160 })).toEqual({ width: 3840, height: 2156 });
	expect(await upscale({ file: "hd.mp4", start: 0, end: 1, scale: 4 })).toMatchObject({ width: 3840, height: 2156 });
	expect(await upscale({ file: "tall.mp4", scale: 4 })).toMatchObject({ width: 2160, height: 3840, start: 0, end: 4 });
	await expect(upscale({ file: "uhd.mp4" })).rejects.toThrow("uhd.mp4 is already 3840x2160: upscaled, it would not be larger than 3840x2160.");
});

test("a picture comes back as a larger PNG, with no range", async () => {
	expect(await upscale({ file: "meme.png", scale: 4 })).toEqual({
		upscaled: "upscaled/clip.png", source: "meme.png", scale: 4, width: 1200, height: 800,
		asset: { path: "upscaled/clip.png", type: "image", name: "clip upscaled" },
	});
	expect(await saved("upscaled/clip.png")).toMatchObject({ still: true, width: 1200, height: 800 });
	await expect(upscale({ file: "meme.png", start: 0, end: 1 })).rejects.toThrow("meme.png is a picture: leave out --start and --end.");
});

test("a command that writes the wrong thing, or fails, leaves the earlier file as it was", async () => {
	await upscale({ file: "old.mp4", start: 0, end: 3, name: "keep" });
	const before = await saved("upscaled/keep.mp4");
	const range = { file: "old.mp4", start: 0, end: 3, name: "keep" };
	await expect(upscale(range, { setting: upscaler("short") })).rejects.toThrow("The upscaling command wrote 2.5 s of video for 3 s: it would not line up with the source.");
	await expect(upscale(range, { setting: upscaler("shape") })).rejects.toThrow("The upscaling command wrote 1280x360 for 640x360: the shape changed.");
	await expect(upscale(range, { setting: upscaler("same") })).rejects.toThrow("The upscaling command wrote 640x360, no larger than 640x360.");
	await expect(upscale(range, { setting: upscaler("none") })).rejects.toThrow("The upscaling command finished without writing a video to --out.");
	await expect(upscale(range, { setting: upscaler("fail") })).rejects.toThrow("The upscaling command failed: upscaling model missing");
	expect(await saved("upscaled/keep.mp4")).toEqual(before);
	expect((await fs.readdir(path.join(root, "upscaled"))).filter((name) => name.startsWith("keep"))).toEqual(["keep.mp4"]);
	// Six runs of several programs each, one after the other: over the usual 5 s on a busy machine.
}, 20_000);

test("what to pass: a command, a scale of 2 or 4, and --replace for an existing name", async () => {
	await expect(upscale({ file: "old.mp4" }, { setting: "" })).rejects.toThrow("Set BOPENCUT_UPSCALE to an upscaling command first");
	await expect(upscale({ file: "old.mp4", scale: 3 })).rejects.toThrow("Pass --scale 2 or 4.");
	await expect(upscale({ file: "old.mp4", start: 0, end: 11 * 60 })).rejects.toThrow("Upscale at most 10 minutes at a time");
	await upscale({ file: "meme.png", name: "once" });
	await expect(upscale({ file: "meme.png", name: "once", replace: false })).rejects.toThrow("upscaled/once.png already exists. Pass --replace");
});

test("a whole video longer than one run is refused before anything is encoded; one just under it is upscaled", async () => {
	await fs.writeFile(path.join(root, "long.mp4"), JSON.stringify({ seconds: 15 * 60, width: 640, height: 360 }));
	await fs.writeFile(path.join(root, "under.mp4"), JSON.stringify({ seconds: 599.5, width: 640, height: 360 }));
	await fs.rm(log, { force: true });
	await expect(upscale({ file: "long.mp4" })).rejects.toThrow("Upscale at most 10 minutes at a time: pass --start and --end.");
	expect(await fs.readFile(log, "utf8").catch(() => "")).toBe("");
	expect(await upscale({ file: "under.mp4" })).toMatchObject({ start: 0, end: 599.5, duration: 599.5 });
	expect(await upscale({ file: "long.mp4", start: 6 * 60 })).toMatchObject({ start: 360, end: 900, duration: 540 });
});

test("the CLI takes a scale and a longer timeout", () => {
	expect(parseArgs(["upscale", "--name", "old", "--file", "clips/a.mp4", "--start", "1", "--end", "4", "--scale", "4"])).toEqual({
		command: "upscale", input: { name: "old", file: "clips/a.mp4", projectId: undefined, media: undefined, start: 1, end: 4, replace: false, scale: 4 }, timeoutMs: 3_600_000,
	});
	expect(() => parseArgs(["upscale", "--name", "old"])).toThrow("Use upscale --name NAME (--file PATH | --project-id ID --media NAME) [--start SECONDS] [--end SECONDS] [--scale 2|4]");
});

test("the editor's route: whether the command is set, a clip's range or a picture, and its scale", async () => {
	expect(await handleToolGet("upscale", "").json()).toEqual({ available: false });
	expect(await handleToolGet("upscale", upscaler()).json()).toEqual({ available: true });
	const media = path.join(data, "projects", "editor", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-cam.mp4"), JSON.stringify({ seconds: 6, width: 480, height: 270, audio: "room" }));
	await fs.writeFile(path.join(media, "_metadata", "media-cam.json"), JSON.stringify({ name: "Cam", type: "video", diskFile: "media-cam.mp4" }));
	await fs.writeFile(path.join(media, "media-logo.png"), JSON.stringify({ still: true, width: 100, height: 100 }));
	await fs.writeFile(path.join(media, "_metadata", "media-logo.json"), JSON.stringify({ name: "Logo", type: "image", diskFile: "media-logo.png" }));
	const post = (body: unknown, tool: "upscale" | "cutout" | "separate" = "upscale") =>
		handleToolPost(new Request(`http://localhost/api/agent/${tool}`, { method: "POST", body: JSON.stringify(body) }), tool,
			{ filesRoot: root, setting: upscaler(), runner: runProcess, ffmpeg, ffprobe });
	const done = await post({ projectId: "editor", mediaId: "media-cam", start: 0.5, end: 2.5, scale: 2 });
	expect(done.status).toBe(200);
	expect(await done.json()).toMatchObject({ upscaled: `upscaled/${clipOutputName("editor", "media-cam", 0.5, 2.5)}-x2.mp4`, duration: 2, width: 960, height: 540 });
	const picture = await post({ projectId: "editor", mediaId: "media-logo", scale: 4 });
	expect(await picture.json()).toMatchObject({ upscaled: `upscaled/${clipOutputName("editor", "media-logo", -1, -1)}-x4.png`, width: 400, height: 400 });
	const noScale = await post({ projectId: "editor", mediaId: "media-cam", start: 0, end: 1 });
	expect(await noScale.json()).toEqual({ error: "Pass a scale of 2 or 4 for Upscale only." });
	const scaleElsewhere = await post({ projectId: "editor", mediaId: "media-cam", start: 0, end: 1, scale: 2 }, "cutout");
	expect(await scaleElsewhere.json()).toEqual({ error: "Pass a scale of 2 or 4 for Upscale only." });
	// A tool for sound needs a range.
	const noRange = await post({ projectId: "editor", mediaId: "media-logo" }, "separate");
	expect(await noRange.json()).toEqual({ error: "Pass projectId, mediaId, and start and end in seconds of the source." });
	const halfRange = await post({ projectId: "editor", mediaId: "media-cam", start: 1, scale: 2 });
	expect(halfRange.status).toBe(400);
	// A clip near the limit, with its handles past it, is told to split rather than how to call the route.
	const tooLong = await post({ projectId: "editor", mediaId: "media-cam", start: 0, end: 601, scale: 2 });
	expect(await tooLong.json()).toEqual({ error: "This runs on at most 10 minutes at a time: split the clip first." });
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("ffmpeg itself: the range keeps its sound, and a picture stays a PNG", async () => {
	await runProcess("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x54:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", path.join(root, "real.mp4")]);
	await runProcess("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=60x40", "-frames:v", "1", "-y", path.join(root, "real.jpg")]);
	const tool = path.join(data, "real-upscaler.js");
	await fs.writeFile(tool, `
		const { execFileSync } = require("node:child_process");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const scale = arg("--scale");
		execFileSync("ffmpeg", ["-v", "error", "-i", arg("--in"), "-map", "0:v:0", "-vf", "scale=iw*" + scale + ":ih*" + scale, "-y", arg("--out")]);
	`);
	const real = { setting: `"${process.execPath}" "${tool}"`, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] };
	const video = await upscale({ file: "real.mp4", start: 0.5, end: 2, name: "real" }, real);
	expect(video).toMatchObject({ width: 192, height: 108, start: 0.5 });
	expect(video.duration).toBeCloseTo(1.5, 1);
	const { stdout } = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height", "-of", "csv=p=0", path.join(root, "upscaled", "real.mp4")]);
	expect(stdout.trim().split(/\r?\n/)).toEqual(["h264,video,192,108", "aac,audio"]);
	expect(await upscale({ file: "real.jpg", name: "real", scale: 4 }, real)).toMatchObject({ width: 240, height: 160, asset: { type: "image" } });
	// Wide pixels (an anamorphic capture): 48x54 shown as 96x54 stays 16:9 when upscaled.
	await runProcess("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=48x54:rate=25:duration=1", "-vf", "setsar=2",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-y", path.join(root, "wide.mp4")]);
	expect(await upscale({ file: "wide.mp4", name: "wide" }, real)).toMatchObject({ width: 192, height: 108 });
	const png = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", path.join(root, "upscaled", "real.png")]);
	expect(png.stdout.trim()).toBe("png,240,160");
});
