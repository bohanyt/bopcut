import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { parseArgs } from "../../scripts/agent";
import { fitArea } from "@/editing/remove-area-fill";
import { handleToolGet, handleToolPost } from "./tool-route";
import { MAX_REMOVE_SECONDS, removeAreaCommand, type RemoveAreaInput, removeFilter } from "./remove-area";

// A stand-in for ffmpeg and ffprobe (CI has no ffmpeg): ffprobe answers from `files` (by name, or the
// output ffmpeg wrote), and ffmpeg logs its arguments and writes its output as the range it was asked for.
// `rotation` is a phone's turn; a file with `length` but no `seconds` has a length ffprobe does not give.
type Info = { width: number; height: number; sar?: string; seconds?: number; length?: number; still?: boolean; rotation?: number };
let root: string;
const files: Record<string, Info> = {
	"talk.mp4": { width: 641, height: 360, seconds: 10 },
	"dvd.mp4": { width: 720, height: 480, sar: "32:27", seconds: 10 },
	"meme.png": { width: 300, height: 200, still: true },
	"long.mp4": { width: 640, height: 360, seconds: MAX_REMOVE_SECONDS + 60 },
	"phone.mp4": { width: 320, height: 180, seconds: 10, rotation: -90 },
	"odd.png": { width: 641, height: 361, still: true },
	"piped.webm": { width: 640, height: 360, length: MAX_REMOVE_SECONDS + 60 },
	"short-piped.webm": { width: 640, height: 360, length: 30 },
};
const written = new Map<string, Info>();
let runs: string[][] = [];
let failNext = false;
const runner: Runner = async (command, args) => {
	const file = args.at(-1)!;
	if (command === "ffprobe") {
		const info = written.get(file) ?? files[path.basename(file)];
		const stream = { width: info.width, height: info.height, sample_aspect_ratio: info.sar ?? "1:1", ...(info.rotation && { side_data_list: [{ rotation: info.rotation }] }) };
		return { stdout: JSON.stringify({ streams: [stream], format: info.still ? { format_name: "png_pipe" } : { duration: String(info.seconds), format_name: "mov,mp4" } }), stderr: "" };
	}
	runs.push(args);
	if (failNext) {
		failNext = false;
		throw Object.assign(new Error("ffmpeg failed"), { stderr: "Error initializing filters" });
	}
	const source = files[path.basename(args[args.indexOf("-i") + 1])];
	const from = args.includes("-ss") ? Number(args[args.indexOf("-ss") + 1]) : 0;
	const span = args.includes("-t") ? Number(args[args.indexOf("-t") + 1]) : Infinity;
	// The result is turned upright, has square pixels and has a length ffprobe gives.
	const [num, den] = (source.sar ?? "1:1").split(":").map(Number);
	const [width, height] = Math.abs(source.rotation ?? 0) === 90 ? [source.height, source.width] : [Math.round(source.width * num / den), source.height];
	written.set(file, source.still ? source : { width, height, seconds: Math.min(span, (source.seconds ?? source.length!) - from) });
	await fs.writeFile(file, "picture");
	return { stdout: "", stderr: "" };
};

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "remove-area-files-"));
	for (const name of Object.keys(files)) await fs.writeFile(path.join(root, name), name);
});
afterAll(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

const logo = { x: 10, y: 10, width: 60, height: 30 };
const remove = (input: Partial<RemoveAreaInput>) => {
	runs = [];
	return removeAreaCommand({ name: "clean", area: logo, replace: true, ...input }, root, AbortSignal.timeout(20_000),
		{ runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] });
};

test("the area is fitted to the picture: outwards to even pixels, inside it, and off the edges for delogo", () => {
	expect(fitArea({ x: 11, y: 3, width: 20.5, height: 9 }, 640, 360, "blur")).toEqual({ x: 10, y: 2, width: 22, height: 10 });
	expect(fitArea({ x: -20, y: 300, width: 100, height: 100 }, 640, 360, "pixelate")).toEqual({ x: 0, y: 300, width: 80, height: 60 });
	expect(fitArea({ x: 0, y: 0, width: 640, height: 360 }, 640, 360, "delogo")).toEqual({ x: 2, y: 2, width: 636, height: 356 });
	// A picture with an odd side: the area goes up to its last pixel.
	expect(fitArea({ x: 600, y: 0, width: 100, height: 10 }, 641, 361, "blur")).toEqual({ x: 600, y: 0, width: 41, height: 10 });
	expect(fitArea({ x: 600, y: 0, width: 100, height: 10 }, 641, 361, "delogo")).toEqual({ x: 600, y: 2, width: 39, height: 8 });
	expect(fitArea({ x: 700, y: 0, width: 50, height: 50 }, 640, 360, "blur")).toBeNull();
	expect(fitArea({ x: 0, y: 0, width: 2, height: 50 }, 640, 360, "blur")).toBeNull();
});

test("each fill is FFmpeg's own filter on the area only", () => {
	const area = { x: 10, y: 20, width: 64, height: 32 };
	expect(removeFilter(area, "delogo")).toBe("delogo=x=10:y=20:w=64:h=32");
	expect(removeFilter(area, "blur")).toBe("split[whole][part];[part]crop=64:32:10:20,gblur=sigma=8:steps=3[covered];[whole][covered]overlay=10:20");
	expect(removeFilter(area, "pixelate"))
		.toBe("split[whole][part];[part]crop=64:32:10:20,scale=8:4:flags=area,scale=64:32:flags=neighbor[covered];[whole][covered]overlay=10:20");
});

test("a video's range comes back with the area removed, lined up with the range and with its sound", async () => {
	expect(await remove({ file: "talk.mp4", start: 2, end: 5 })).toEqual({
		cleaned: "cleaned/clean.mp4", source: "talk.mp4", fill: "delogo", area: logo, width: 640, height: 360, start: 2, end: 5, duration: 3,
		asset: { path: "cleaned/clean.mp4", type: "video", name: "clean cleaned" },
	});
	const [encode] = runs;
	expect(encode.join(" ")).toContain("-ss 2 -i");
	expect(encode.join(" ")).toContain("-t 3 -map 0:v:0 -map 0:a:0? -sn -dn -vf scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1,delogo=x=10:y=10:w=60:h=30 -c:v libx264");
	expect(encode).toContain("+faststart");
	// The whole file when no range is given.
	expect(await remove({ file: "talk.mp4", fill: "blur" })).toMatchObject({ fill: "blur", start: 0, end: 10, duration: 10 });
});

test("the area is in pixels of the picture as it shows: a video with wide pixels is widened first", async () => {
	expect(await remove({ file: "dvd.mp4", area: { x: 800, y: 400, width: 200, height: 200 }, fill: "pixelate" }))
		.toMatchObject({ width: 852, height: 480, area: { x: 800, y: 400, width: 52, height: 80 } });
});

test("a phone video recorded upright is read upright, as the editor shows it", async () => {
	expect(await remove({ file: "phone.mp4", area: { x: 20, y: 260, width: 60, height: 40 }, fill: "blur" }))
		.toMatchObject({ width: 180, height: 320, area: { x: 20, y: 260, width: 60, height: 40 } });
});

test("a picture comes back as a PNG, with no range", async () => {
	const result = await remove({ file: "meme.png", fill: "pixelate" });
	expect(result).toEqual({
		cleaned: "cleaned/clean.png", source: "meme.png", fill: "pixelate", area: logo, width: 300, height: 200,
		asset: { path: "cleaned/clean.png", type: "image", name: "clean cleaned" },
	});
	expect(runs[0].join(" ")).toContain("-frames:v 1 -vf scale=round(iw*sar):ih,setsar=1,split[whole][part]");
	await expect(remove({ file: "meme.png", start: 1 })).rejects.toThrow("meme.png is a picture: leave out --start and --end.");
	expect(await remove({ file: "odd.png", area: { x: 600, y: 0, width: 100, height: 10 }, fill: "blur" })).toMatchObject({ width: 641, area: { x: 600, width: 41 } });
});

test("what to pass: a name, a source, a fill, an area inside the picture, and a range that fits one run", async () => {
	await expect(remove({ name: "../x", file: "talk.mp4" })).rejects.toThrow("Pass --name with 1-64 letters");
	await expect(remove({})).rejects.toThrow("Pass a file under AGENT_FILES_ROOT (--file), or a project's media");
	await expect(remove({ file: "talk.mp4", fill: "smudge" })).rejects.toThrow("Pass --fill delogo, blur or pixelate.");
	await expect(remove({ file: "talk.mp4", area: { x: 0, y: 0, width: 0, height: 10 } })).rejects.toThrow("Pass --area X,Y,WIDTH,HEIGHT");
	await expect(remove({ file: "talk.mp4", area: { x: 639, y: 0, width: 50, height: 50 } }))
		.rejects.toThrow("The area 639,0,50,50 is not inside the 640x360 picture by at least 4 pixels a side, 2 pixels from its edges.");
	await expect(remove({ file: "talk.mp4", start: 3, end: 2 })).rejects.toThrow("Pass --start from 0 and an --end after it");
	await expect(remove({ file: "talk.mp4", end: MAX_REMOVE_SECONDS + 1 })).rejects.toThrow("Remove an area from at most 60 minutes at a time");
	// A whole file longer than one run is refused before anything is encoded; the rest of it from a start fits.
	await expect(remove({ file: "long.mp4" })).rejects.toThrow("Remove an area from at most 60 minutes at a time: pass --start and --end.");
	expect(runs).toEqual([]);
	expect(await remove({ file: "long.mp4", start: 120 })).toMatchObject({ start: 120, end: MAX_REMOVE_SECONDS + 60 });
	// Without a length from ffprobe, a cut that reaches the limit means there was more.
	await expect(remove({ file: "piped.webm" })).rejects.toThrow("Remove an area from at most 60 minutes at a time: pass --start and --end.");
	expect(await remove({ file: "short-piped.webm" })).toMatchObject({ start: 0, end: 30, duration: 30 });
});

test("an existing name needs replace, and a failed run leaves the earlier file as it was", async () => {
	await remove({ file: "talk.mp4", name: "keep" });
	const before = await fs.readFile(path.join(root, "cleaned", "keep.mp4"), "utf8");
	await expect(remove({ file: "talk.mp4", name: "keep", replace: false }))
		.rejects.toThrow("cleaned/keep.mp4 already exists. Pass --replace to make it again, or choose another --name.");
	failNext = true;
	await expect(remove({ file: "talk.mp4", name: "keep" })).rejects.toThrow("The ffmpeg run that removes the area failed: Error initializing filters");
	expect(await fs.readFile(path.join(root, "cleaned", "keep.mp4"), "utf8")).toBe(before);
	expect((await fs.readdir(path.join(root, "cleaned"))).filter((name) => name.startsWith("keep"))).toEqual(["keep.mp4"]);
});

test("the CLI takes an area, a fill and an hour", () => {
	expect(parseArgs(["remove-area", "--name", "clean", "--file", "talk.mp4", "--area", "10, 20,64,32", "--fill", "blur", "--start", "2"])).toEqual({
		command: "remove-area", timeoutMs: 3_600_000,
		input: { name: "clean", file: "talk.mp4", projectId: undefined, media: undefined, start: 2, end: undefined, replace: false,
			area: { x: 10, y: 20, width: 64, height: 32 }, fill: "blur" },
	});
	// An area that starts left of the picture is a value, not a flag.
	expect(parseArgs(["remove-area", "--name", "clean", "--file", "talk.mp4", "--area", "-4,10,30,20"]))
		.toMatchObject({ input: { area: { x: -4, y: 10, width: 30, height: 20 } } });
	for (const area of [undefined, "10,20,64", "10,,64,32", "a,b,c,d"]) {
		expect(() => parseArgs(["remove-area", "--name", "clean", "--file", "talk.mp4", ...(area === undefined ? [] : ["--area", area])]))
			.toThrow("Use remove-area --name NAME (--file PATH | --project-id ID --media NAME) --area X,Y,WIDTH,HEIGHT [--start SECONDS] [--end SECONDS] [--fill delogo|blur|pixelate]");
	}
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("ffmpeg itself runs every fill on a video's range and on a picture with wide pixels", async () => {
	const quiet = ["-nostdin", "-hide_banner", "-loglevel", "error"];
	await runProcess("ffmpeg", [...quiet, "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", path.join(root, "real.mp4")]);
	await runProcess("ffmpeg", [...quiet, "-f", "lavfi", "-i", "testsrc=size=200x120", "-frames:v", "1", "-vf", "setsar=2", "-y", path.join(root, "wide.png")]);
	const real = { runner: runProcess, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] };
	for (const fill of ["delogo", "blur", "pixelate"]) {
		const video = await removeAreaCommand({ name: `real-${fill}`, file: "real.mp4", area: { x: 0, y: 3, width: 81, height: 41 }, fill, start: 0.5, end: 2, replace: true },
			root, AbortSignal.timeout(60_000), real);
		expect(video).toMatchObject({ width: 320, height: 180, start: 0.5, asset: { type: "video" } });
		expect(Math.abs((video as { duration: number }).duration - 1.5)).toBeLessThan(0.1);
		const { stdout } = await runProcess("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "csv=p=0", path.join(root, video.cleaned)]);
		expect(stdout.trim()).toBe("aac");
		// 200x120 with pixels twice as wide shows as 400x120; the area is cut to the picture.
		expect(await removeAreaCommand({ name: `wide-${fill}`, file: "wide.png", area: { x: 300, y: 50, width: 200, height: 100 }, fill, replace: true },
			root, AbortSignal.timeout(60_000), real)).toMatchObject({ width: 400, height: 120, asset: { type: "image" } });
	}
});

test("the editor's route: the area and a fill are checked, and each area is its own file", async () => {
	const media = path.join(root, "stored");
	const post = (body: Record<string, unknown>, tool: "remove-area" | "upscale" = "remove-area") => handleToolPost(
		new Request("http://localhost/api/agent/remove-area", { method: "POST", body: JSON.stringify({ projectId: "p", mediaId: "m", start: 1, end: 3, ...body }) }),
		tool, { filesRoot: media, setting: "tool", runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] });
	const wrong = "Pass x, y, width and height in pixels and a fill of delogo, blur or pixelate for Remove a logo or text only.";
	for (const body of [{}, { ...logo }, { ...logo, fill: "paint" }, { ...logo, x: -1, fill: "blur" }, { ...logo, width: "60", fill: "blur" }]) {
		const answer = await post(body);
		expect([answer.status, await answer.json()]).toEqual([400, { error: wrong }]);
	}
	expect(await (await post({ scale: 2, ...logo }, "upscale")).json()).toEqual({ error: wrong });
	expect(await (await post({ ...logo, fill: "blur", end: MAX_REMOVE_SECONDS + 2 })).json()).toEqual({ error: "This runs on at most 60 minutes at a time: split the clip first." });
	// Always there: FFmpeg does it.
	expect(await handleToolGet("remove-area").json()).toEqual({ available: true });
});
