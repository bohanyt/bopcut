import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { parseArgs } from "../../scripts/agent";
import { fakePicture, fakeVideo, writeFakeVideoTools } from "./__tests__/fake-video-tools";
import { cutoutCommand, type CutoutInput } from "./cutout";
import { clipOutputName, handleToolGet, handleToolPost } from "./tool-route";

let root: string;
let data: string;
let tools: Awaited<ReturnType<typeof writeFakeVideoTools>>;
const savedData = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "cutout-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "cutout-data-"));
	process.env.BOPENCUT_DATA = data;
	tools = await writeFakeVideoTools(data);
	await fs.writeFile(path.join(root, "talk.mp4"), fakeVideo(3, { width: 65, height: 37 }));
	await fs.writeFile(path.join(root, "song.mp3"), fakeVideo(3));
	await fs.writeFile(path.join(root, "photo.jpg"), fakePicture({ width: 4001, height: 3000 }));
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
});
afterEach(async () => {
	await fs.rm(path.join(root, "cutouts"), { recursive: true, force: true });
});

const cutout = (input: Partial<CutoutInput>, options: { setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) =>
	cutoutCommand({ name: "host", replace: false, ...input }, root, AbortSignal.timeout(30_000),
		{ setting: tools.matting(), ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe, ...options });
const made = async () => JSON.parse(await fs.readFile(path.join(root, "cutouts", "host.webm"), "utf8"));

test("cuts the subject out of a range of a video into a transparent WebM that lines up with it", async () => {
	const calls: string[][] = [];
	const runner: Runner = (command, args, signal, filesRoot) => {
		calls.push(args);
		return runProcess(command, args, signal, filesRoot);
	};
	expect(await cutout({ file: "talk.mp4", start: 0.5, end: 2 }, { runner })).toEqual({
		cutout: "cutouts/host.webm", source: "talk.mp4", start: 0.5, end: 2, duration: 1.5, width: 64, height: 36,
		asset: { path: "cutouts/host.webm", type: "video", name: "host cutout" },
	});
	expect(await made()).toEqual({ seconds: 1.5, width: 64, height: 36, alpha: true });
	const [range, tool, join] = calls.filter((args) => !args.includes("-show_entries"));
	// ffmpeg reads the range's picture at an even size; the tool gets it and writes the matte.
	expect(range).toEqual(expect.arrayContaining(["-ss", "0.5", "-t", "1.5", "-map", "0:v:0", "-an", "libx264"]));
	expect(tool.filter((arg) => arg.startsWith("--"))).toEqual(["--in", "--matte"]);
	expect(tool[1]).toBe("ok");
	// The matte, scaled to the picture, becomes its transparency in VP9.
	expect(join).toEqual(expect.arrayContaining(["-filter_complex", expect.stringContaining("[1:v]scale=64:36,format=gray[matte];[0:v][matte]alphamerge"),
		"-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-an"]));
	expect(join.join(" ")).toContain("-row-mt 1 -tile-columns 2");
	// The whole file by default.
	expect(await cutout({ file: "talk.mp4", replace: true })).toMatchObject({ start: 0, end: 3, duration: 3 });
});

test("cuts the subject out of a picture into a PNG of its own size: the command gets a second of it as a video no larger than 1920", async () => {
	const calls: string[][] = [];
	const runner: Runner = (command, args, signal, filesRoot) => {
		calls.push(args);
		return runProcess(command, args, signal, filesRoot);
	};
	expect(await cutout({ file: "photo.jpg" }, { runner })).toEqual({
		cutout: "cutouts/host.png", source: "photo.jpg", width: 4001, height: 3000, asset: { path: "cutouts/host.png", type: "image", name: "host cutout" },
	});
	expect(JSON.parse(await fs.readFile(path.join(root, "cutouts", "host.png"), "utf8"))).toEqual({ still: true, width: 4001, height: 3000, alpha: true });
	const [whole, held, tool, join] = calls.filter((args) => !args.includes("-show_entries"));
	expect(whole).toEqual(expect.arrayContaining(["-frames:v", "1", "scale=round(iw*sar):ih,setsar=1"]));
	expect(held).toEqual(expect.arrayContaining(["-loop", "1", "-framerate", "25", "-t", "1", "scale=1920:1440", "libx264"]));
	expect(tool.filter((arg) => arg.startsWith("--"))).toEqual(["--in", "--matte"]);
	// The matte once it has settled, at the picture's size, over what the picture had clear already.
	expect(join.join(" ")).toContain("-ss 0.5 -i");
	expect(join).toEqual(expect.arrayContaining([expect.stringContaining("scale=4001:3000,format=gray"), expect.stringContaining("blend=all_mode=multiply")]));

	await expect(cutout({ file: "photo.jpg" })).rejects.toThrow("cutouts/host.png already exists. Pass --replace to make it again, or choose another --name.");
	await expect(cutout({ file: "photo.jpg", end: 1, replace: true })).rejects.toThrow("photo.jpg is a picture: leave out --start and --end.");
	await expect(cutout({ file: "photo.jpg", replace: true }, { setting: tools.matting("fail") })).rejects.toThrow("The subject cutout command failed: matting model missing");
	// A video of the same name is another file.
	expect(await cutout({ file: "talk.mp4", end: 1 })).toMatchObject({ cutout: "cutouts/host.webm" });
});

test("keeps an earlier cutout when the name exists, the tool fails, or its matte would not line up", async () => {
	await cutout({ file: "talk.mp4", end: 1 });
	await expect(cutout({ file: "talk.mp4" })).rejects.toThrow("cutouts/host.webm already exists. Pass --replace to make it again, or choose another --name.");
	await expect(cutout({ file: "talk.mp4", replace: true }, { setting: tools.matting("fail") })).rejects.toThrow("The subject cutout command failed: matting model missing");
	await expect(cutout({ file: "talk.mp4", replace: true }, { setting: tools.matting("short") }))
		.rejects.toThrow("The subject cutout command wrote 2.5 s of matte for 3 s of video: the cutout would not line up with the source.");
	await expect(cutout({ file: "talk.mp4", replace: true }, { setting: tools.matting("none") }))
		.rejects.toThrow("The subject cutout command finished without writing a video to --matte.");
	await expect(cutout({ file: "talk.mp4", replace: true }, { setting: `"${path.join(root, "no-such-tool")}"` })).rejects.toThrow("The subject cutout command was not found");
	expect((await made()).seconds).toBe(1);
});

test("refuses without a command, a bad name or range, a file outside the agent files folder, or one without a picture", async () => {
	await expect(cutout({ file: "talk.mp4" }, { setting: " " })).rejects.toThrow("Set BOPENCUT_CUTOUT to a subject cutout command first");
	await expect(cutout({ name: "../host", file: "talk.mp4" })).rejects.toThrow("Pass --name");
	await expect(cutout({ file: "talk.mp4", start: 2, end: 1 })).rejects.toThrow("Pass --start from 0 and an --end after it");
	await expect(cutout({ file: "talk.mp4", end: 31 * 60 })).rejects.toThrow("Cut out at most 30 minutes at a time: pass --start and --end.");
	await expect(cutout({ file: "../talk.mp4" })).rejects.toThrow("No file at ../talk.mp4 under AGENT_FILES_ROOT.");
	await expect(cutout({})).rejects.toThrow("Pass a file under AGENT_FILES_ROOT (--file), or a project's media");
	await expect(cutout({ file: "song.mp3" })).rejects.toThrow("No picture in song.mp3.");
	await expect(cutout({ file: "talk.mp4", start: 5 })).rejects.toThrow("No picture in talk.mp4 in that range.");
});

test("a whole video longer than one run is refused before anything is encoded; one just under it is cut out", async () => {
	await fs.writeFile(path.join(root, "long.mp4"), fakeVideo(40 * 60, { width: 64, height: 36 }));
	await fs.writeFile(path.join(root, "under.mp4"), fakeVideo(30 * 60 - 0.5, { width: 64, height: 36 }));
	const encodes: string[][] = [];
	const runner: Runner = (command, args, signal, filesRoot) => {
		if (args.includes("-i")) encodes.push(args);
		return runProcess(command, args, signal, filesRoot);
	};
	await expect(cutout({ file: "long.mp4" }, { runner })).rejects.toThrow("Cut out at most 30 minutes at a time: pass --start and --end.");
	expect(encodes).toEqual([]);
	expect(await cutout({ file: "under.mp4" })).toMatchObject({ start: 0, end: 1799.5, duration: 1799.5 });
	expect(await cutout({ file: "long.mp4", start: 15 * 60, replace: true })).toMatchObject({ start: 900, end: 2400, duration: 1500 });
});

test("a project's stored media, by name", async () => {
	const media = path.join(data, "projects", "demo", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-cam.mp4"), fakeVideo(2, { width: 32, height: 18 }));
	await fs.writeFile(path.join(media, "_metadata", "media-cam.json"), JSON.stringify({ name: "Camera 1", type: "video", diskFile: "media-cam.mp4" }));
	expect(await cutout({ projectId: "demo", media: "Camera 1" })).toMatchObject({ source: "Camera 1", duration: 2, width: 32, height: 18 });
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("ffmpeg itself makes a VP9 WebM whose transparency is the matte", async () => {
	await runProcess("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x54:rate=25:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-y", path.join(root, "real.mp4")]);
	const tool = path.join(data, "matte.js");
	// A white disc on black: the subject in the middle.
	await fs.writeFile(tool, `
		const { execFileSync } = require("node:child_process");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		execFileSync("ffmpeg", ["-v", "error", "-i", arg("--in"), "-vf", "geq=lum='if(lt(hypot(X-W/2,Y-H/2),H/3),255,0)':cb=128:cr=128,format=gray", "-c:v", "libx264", "-y", arg("--matte")]);
	`);
	expect(await cutout({ file: "real.mp4", start: 0.4, end: 1.4 }, { setting: `"${process.execPath}" "${tool}"`, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] }))
		.toMatchObject({ duration: 1, width: 96, height: 54 });
	const { stdout } = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name:stream_tags=alpha_mode", "-of", "csv=p=0", path.join(root, "cutouts", "host.webm")]);
	expect(stdout.trim()).toBe("vp9,1");
	// Transparent in the corner, opaque in the middle.
	const alphaAt = async (x: number, y: number) => {
		const out = path.join(data, "alpha.raw");
		await runProcess("ffmpeg", ["-v", "error", "-c:v", "libvpx-vp9", "-i", path.join(root, "cutouts", "host.webm"), "-frames:v", "1",
			"-vf", `alphaextract,crop=2:2:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "gray", "-y", out]);
		return (await fs.readFile(out))[0];
	};
	expect(await alphaAt(0, 0)).toBeLessThan(16);
	expect(await alphaAt(48, 26)).toBeGreaterThan(240);
});

test("the CLI takes a file or a project's media, a range and a longer timeout", () => {
	expect(parseArgs(["cutout", "--name", "host", "--file", "clips/a.mp4", "--start", "1.5", "--end", "9"])).toEqual({
		command: "cutout", input: { name: "host", file: "clips/a.mp4", projectId: undefined, media: undefined, start: 1.5, end: 9, replace: false }, timeoutMs: 1_800_000,
	});
	expect(() => parseArgs(["cutout", "--name", "host"])).toThrow("Use cutout --name NAME");
});

test("the editor's route: whether a matting command is set, and a clip's range of stored media to its cutout", async () => {
	expect(await handleToolGet("cutout", "").json()).toEqual({ available: false });
	expect(await handleToolGet("cutout", tools.matting()).json()).toEqual({ available: true });
	const media = path.join(data, "projects", "editor", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-cam.mp4"), fakeVideo(3, { width: 64, height: 36 }));
	await fs.writeFile(path.join(media, "_metadata", "media-cam.json"), JSON.stringify({ name: "Cam", type: "video", diskFile: "media-cam.mp4" }));
	const post = (body: unknown, setting = tools.matting()) =>
		handleToolPost(new Request("http://localhost/api/agent/cutout", { method: "POST", body: JSON.stringify(body) }), "cutout",
			{ filesRoot: root, setting, runner: runProcess, ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe });
	const clip = { projectId: "editor", mediaId: "media-cam", start: 0.5, end: 2 };
	const done = await post(clip);
	expect(done.status).toBe(200);
	expect(await done.json()).toMatchObject({ cutout: `cutouts/${clipOutputName("editor", "media-cam", 0.5, 2)}.webm`, duration: 1.5, width: 64, height: 36 });
	// A picture is sent whole.
	await fs.writeFile(path.join(media, "media-photo.png"), fakePicture({ width: 800, height: 600 }));
	await fs.writeFile(path.join(media, "_metadata", "media-photo.json"), JSON.stringify({ name: "Photo", type: "image", diskFile: "media-photo.png" }));
	expect(await (await post({ projectId: "editor", mediaId: "media-photo" })).json()).toMatchObject({ cutout: expect.stringMatching(/^cutouts\/clip-[0-9a-f]{16}\.png$/), width: 800, height: 600 });
	// The same range again replaces its file.
	expect((await post(clip)).status).toBe(200);
	const tooLong = await post({ ...clip, end: 31 * 60 });
	expect(tooLong.status).toBe(400);
	expect(await tooLong.json()).toEqual({ error: "This runs on at most 30 minutes at a time: split the clip first." });
	const failed = await post(clip, tools.matting("fail"));
	expect(await failed.json()).toEqual({ error: "The subject cutout command failed: matting model missing" });
});
