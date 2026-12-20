import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { filterPath, MAX_STABILIZE_SECONDS, stabilizeCommand, stabilizeFilters } from "./stabilize";
import { handleToolGet, handleToolPost } from "./tool-route";
import { parseArgs } from "../../scripts/agent";

let root: string;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-stabilize-"));
});
afterAll(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

test("the CLI takes a range, a strength, --keep-edges and an hour", () => {
	expect(parseArgs(["stabilize", "--name", "steady", "--file", "walk.mp4", "--start", "2", "--strength", "strong"])).toEqual({
		command: "stabilize", timeoutMs: 3_600_000,
		input: { name: "steady", file: "walk.mp4", projectId: undefined, media: undefined, start: 2, end: undefined, replace: false, strength: "strong" },
	});
	expect(parseArgs(["stabilize", "--name", "steady", "--file", "walk.mp4", "--keep-edges"])).toMatchObject({ input: { crop: false } });
	expect(() => parseArgs(["stabilize", "--file", "walk.mp4"])).toThrow("Use stabilize --name NAME (--file PATH | --project-id ID --media NAME) [--start SECONDS] [--end SECONDS] [--strength light|medium|strong] [--keep-edges] [--replace]");
});

test("a path in a filter keeps its drive colon, quotes and commas as part of the value", () => {
	expect(filterPath("C:\\Users\\a b\\motions.trf")).toBe("C\\\\:/Users/a b/motions.trf");
	expect(filterPath("/tmp/it's,here/m.trf")).toBe("/tmp/it\\\\\\'s\\,here/m.trf");
});

test("vid.stab measures, then moves the frames; deshake does it in one pass; the zoom hides the edges unless the whole picture is kept", () => {
	const two = stabilizeFilters({ strength: "strong", crop: true, motions: "/s/m.trf" });
	expect(two.detect).toEndWith("vidstabdetect=shakiness=10:accuracy=15:result=/s/m.trf");
	expect(two.transform).toContain("vidstabtransform=input=/s/m.trf:smoothing=40:optzoom=1:crop=keep");
	expect(stabilizeFilters({ strength: "light", crop: false, motions: "/s/m.trf" }).transform).toContain(":smoothing=10:optzoom=0:");
	const one = stabilizeFilters({ strength: "medium", crop: true, motions: null });
	expect(one.detect).toBeNull();
	expect(one.transform).toEndWith("deshake=rx=32:ry=32:edge=blank,crop=iw-64:ih-64,scale=trunc((iw+64)/2)*2:trunc((ih+64)/2)*2");
	expect(stabilizeFilters({ strength: "medium", crop: false, motions: null }).transform).toEndWith("deshake=rx=32:ry=32:edge=mirror");
});

// A stand-in for ffmpeg and ffprobe (CI has no ffmpeg): ffprobe answers a 30 s clip with sound, ffmpeg logs its arguments
// and says whether it has vid.stab.
test("two passes where the build has vid.stab, one without it; the sound comes along; a picture or a long range is refused", async () => {
	await fs.writeFile(path.join(root, "walk.mp4"), "video");
	await fs.writeFile(path.join(root, "photo.png"), "picture");
	let filters = " .. vidstabdetect     V->V\n .. vidstabtransform  V->V\n";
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
		if (args.includes("-filters")) return { stdout: filters, stderr: "" };
		runs.push(args);
		if (file !== "-") await fs.writeFile(file, "out");
		return { stdout: "", stderr: "" };
	};
	const fake = (ffmpeg: string) => ({ runner, ffmpeg: [ffmpeg], ffprobe: ["ffprobe"] });
	const result = await stabilizeCommand({ name: "steady", file: "walk.mp4", start: 3, end: 8, replace: false }, root, AbortSignal.timeout(10_000), fake("ffmpeg"));
	expect(result).toMatchObject({ stabilized: "stabilized/steady.mp4", start: 3, end: 8, duration: 5, strength: "medium", crop: true, method: "vidstab", sound: true,
		asset: { path: "stabilized/steady.mp4", type: "video" } });
	const [detect, transform] = runs;
	expect(detect.slice(detect.indexOf("-ss"), detect.indexOf("-ss") + 4)).toEqual(["-ss", "3", "-t", "5"]);
	expect(detect[detect.indexOf("-vf") + 1]).toContain("vidstabdetect=shakiness=7");
	expect(detect.slice(-3)).toEqual(["-f", "null", "-"]);
	expect(transform.slice(transform.indexOf("-ss"), transform.indexOf("-ss") + 4)).toEqual(["-ss", "3", "-t", "5"]);
	expect(transform[transform.indexOf("-vf") + 1]).toContain("vidstabtransform=input=");
	expect(transform).toContain("0:a:0");
	expect(await fs.readFile(path.join(root, "stabilized", "steady.mp4"), "utf8")).toBe("out");

	// Without vid.stab (another FFmpeg, asked once): deshake, one pass.
	filters = " .. deshake           V->V\n";
	runs.length = 0;
	expect(await stabilizeCommand({ name: "plain", file: "walk.mp4", strength: "strong", crop: false, replace: false }, root, AbortSignal.timeout(10_000), fake("ffmpeg-small")))
		.toMatchObject({ method: "deshake", strength: "strong", crop: false, start: 0, end: 30 });
	expect(runs).toHaveLength(1);
	expect(runs[0][runs[0].indexOf("-vf") + 1]).toEndWith("deshake=rx=64:ry=64:edge=mirror");

	await expect(stabilizeCommand({ name: "steady", file: "walk.mp4", replace: false }, root, AbortSignal.timeout(10_000), fake("ffmpeg"))).rejects.toThrow("already exists");
	await expect(stabilizeCommand({ name: "still", file: "photo.png", replace: true }, root, AbortSignal.timeout(10_000), fake("ffmpeg"))).rejects.toThrow("a picture does not shake");
	await expect(stabilizeCommand({ name: "long", file: "walk.mp4", start: 0, end: MAX_STABILIZE_SECONDS + 1, replace: true }, root, AbortSignal.timeout(10_000), fake("ffmpeg")))
		.rejects.toThrow("at most 60 minutes");
	await expect(stabilizeCommand({ name: "x", file: "walk.mp4", strength: "max" as never, replace: true }, root, AbortSignal.timeout(10_000), fake("ffmpeg")))
		.rejects.toThrow("Pass --strength light, medium or strong.");
});

test("the editor's route takes a strength and crop for Stabilize only, and Stabilize is always there", async () => {
	const runner: Runner = async () => { throw new Error("not run"); };
	const post = (body: Record<string, unknown>, tool: "stabilize" | "reverse" = "stabilize") => handleToolPost(
		new Request("http://localhost/api/agent/stabilize", { method: "POST", body: JSON.stringify({ projectId: "p", mediaId: "m", start: 1, end: 3, ...body }) }),
		tool, { filesRoot: root, runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] });
	const wrong = "Pass a strength of light, medium or strong, and crop as true or false, for Stabilize only.";
	for (const body of [{}, { strength: "ai" }, { strength: "strong", crop: "no" }]) {
		const answer = await post(body);
		expect([answer.status, await answer.json()]).toEqual([400, { error: wrong }]);
	}
	expect(await (await post({ crop: false }, "reverse")).json()).toEqual({ error: wrong });
	expect(await (await post({ strength: "light" }, "reverse")).json()).toEqual({ error: "Pass a strength of light, medium, strong or ai for Reduce noise only." });
	expect(await (await post({ strength: "light", end: MAX_STABILIZE_SECONDS + 2 })).json()).toEqual({ error: "This runs on at most 60 minutes at a time: split the clip first." });
	expect(await handleToolGet("stabilize").json()).toEqual({ available: true });
});

/** How much the picture changes from one frame to the next, on average (0-255), on small grey frames. */
async function shake(file: string): Promise<number> {
	const { stdout } = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", file, "-vf", "scale=64:36,format=gray", "-f", "rawvideo", "-"], { stdin: "ignore" });
	const size = 64 * 36;
	const frames = Math.floor(stdout.length / size);
	let total = 0;
	for (let frame = 1; frame < frames; frame++) {
		for (let pixel = 0; pixel < size; pixel++) total += Math.abs(stdout[frame * size + pixel] - stdout[(frame - 1) * size + pixel]);
	}
	return total / ((frames - 1) * size);
}

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("ffmpeg itself: a hand-held clip moves much less afterwards, with vid.stab and with deshake", async () => {
	// Soft blobs, filmed by a hand that sways and jitters.
	const blobs = path.join(root, "blobs.png");
	expect(Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "nullsrc=size=40x23,geq=lum='random(1)*255':cb=128:cr=128", "-frames:v", "1",
		"-vf", "scale=640:368:flags=bicubic", "-y", blobs], { stdin: "ignore" }).exitCode).toBe(0);
	const handheld = path.join(root, "handheld.mp4");
	expect(Bun.spawnSync(["ffmpeg", "-v", "error", "-loop", "1", "-framerate", "25", "-t", "3", "-i", blobs, "-f", "lavfi", "-t", "3", "-i", "sine=frequency=440",
		"-vf", "crop=480:270:'80+10*sin(n*0.9)+4*sin(n*2.3)':'45+8*cos(n*1.1)'", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", handheld], { stdin: "ignore" }).exitCode).toBe(0);
	const before = await shake(handheld);
	const runner: Runner = (command, args, signal) => runProcess(command, args, signal, root);
	for (const vidstab of [true, false]) {
		const name = vidstab ? "two" : "one";
		const result = await stabilizeCommand({ name, file: "handheld.mp4", replace: true }, root, AbortSignal.timeout(60_000), { runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"], vidstab });
		expect(result).toMatchObject({ method: vidstab ? "vidstab" : "deshake", sound: true, duration: 3 });
		const after = await shake(path.join(root, "stabilized", `${name}.mp4`));
		expect(after).toBeLessThan(before / 2);
	}
}, 60_000);
