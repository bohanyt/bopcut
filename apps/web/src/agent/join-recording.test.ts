import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { parseArgs } from "../../scripts/agent";
import { joinRecordingCommand, PLANNED, splitProbeFromFfprobe } from "./join-recording";

let root: string;
beforeAll(async () => {
	root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "join-recording-")));
});
afterAll(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

const never = new AbortController().signal;
const input = (more: Partial<Parameters<typeof joinRecordingCommand>[0]>) => ({ inOrder: false, plan: false, replace: false, ...more });

/** ffprobe's answer for a part: SpeedHQ with alpha at 30 fps with stereo sound, its start timecode on the video stream. */
const probe = ({ timecode, duration = 2, width = 1920, codec = "speedhq", created, pixFmt = "yuva444p", fps = "30/1" }: {
	timecode?: string; duration?: number; width?: number; codec?: string; created?: string; pixFmt?: string; fps?: string;
}) => JSON.stringify({
	streams: [
		{ codec_type: "video", codec_name: codec, width, height: 1080, pix_fmt: pixFmt, avg_frame_rate: fps, r_frame_rate: fps, duration: String(duration), ...(timecode && { tags: { timecode } }) },
		{ codec_type: "audio", codec_name: "pcm_s16le", channels: 2, sample_rate: "48000", duration: String(duration) },
		{ codec_type: "data", ...(timecode && { tags: { timecode } }) },
	],
	format: { duration: String(duration), ...(created && { tags: { creation_time: created } }) },
});

describe("reading a part with ffprobe (#1625)", () => {
	test("format, timecode, creation time and sound", () => {
		expect(splitProbeFromFfprobe("rec/a.mov", probe({ timecode: "20:00:00:00", created: "2026-12-13T20:00:00.000000Z" }), 5)).toEqual({
			name: "rec/a.mov", readable: true, pixelFormat: "yuva444p", codec: "speedhq", width: 1920, height: 1080, fps: 30, duration: 2, alpha: true,
			audio: { channels: 2, sampleRate: 48000 }, timecode: "20:00:00:00", createdAt: Date.UTC(2026, 11, 13, 20), lastModified: 5,
		});
		// The timecode on the timecode track only; 29.97 from the average rate; a clock never set.
		const ntsc = JSON.stringify({
			streams: [{ codec_type: "video", codec_name: "prores", width: 1280, height: 720, pix_fmt: "yuv422p10le", avg_frame_rate: "30000/1001", duration: "1.5" },
				{ codec_type: "data", tags: { timecode: "01:00:00;00" } }],
			format: { duration: "1.6", tags: { creation_time: "1904-01-01T00:00:00.000000Z" } },
		});
		expect(splitProbeFromFfprobe("b.mov", ntsc, null)).toMatchObject({ readable: true, fps: 30000 / 1001, duration: 1.5, alpha: false, audio: null, timecode: "01:00:00;00", createdAt: null });
	});

	test("unreadable: no video, cover art only, no frame rate or length, or no answer", () => {
		const art = JSON.stringify({ streams: [{ codec_type: "video", codec_name: "mjpeg", avg_frame_rate: "0/0", disposition: { attached_pic: 1 } }, { codec_type: "audio" }] });
		for (const output of [JSON.stringify({ streams: [{ codec_type: "audio" }] }), art, JSON.stringify({ streams: [{ codec_type: "video", avg_frame_rate: "0/0", duration: "2" }] }),
			JSON.stringify({ streams: [{ codec_type: "video", avg_frame_rate: "30/1" }], format: {} }), "", "not json"]) {
			expect(splitProbeFromFfprobe("x.mov", output, null).readable).toBe(false);
		}
	});
});

describe("joining with stand-in tools", () => {
	/** Answers ffprobe from `answers` (by file name), writes transparent frames for the alpha check, and records every call. */
	const tools = (answers: Record<string, string>) => {
		const calls: string[][] = [];
		const runner: Runner = async (command, args) => {
			calls.push([command, ...args]);
			const last = args.at(-1)!;
			if (command === "ffprobe") {
				const answer = answers[path.basename(last)];
				if (answer === undefined) throw Object.assign(new Error("ffprobe failed"), { exitCode: 1, stderr: "Invalid data found when processing input" });
				return { stdout: answer, stderr: "" };
			}
			// Which encoders there are is asked too, with no file.
			if (last !== "-encoders") await fs.writeFile(last, Buffer.alloc(16));
			return { stdout: "", stderr: "" };
		};
		const encodes: string[][] = [];
		const encodeRunner = (onOutput: (text: string) => void): Runner => async (_command, args) => {
			encodes.push(args);
			onOutput("out_time_us=1000000\n");
			await fs.writeFile(args.at(-1)!, "joined");
			return { stdout: "", stderr: "" };
		};
		return { calls, encodes, runner, encodeRunner };
	};
	const folder = async (name: string, files: string[]) => {
		const dir = path.join(root, name);
		await fs.mkdir(dir, { recursive: true });
		for (const file of files) await fs.writeFile(path.join(dir, file), "x");
		return dir;
	};

	test("plans the recordings in a folder: parts by timecode, the separate and unreadable files", async () => {
		await folder("plan", ["cam (2).mov", "cam.mov", "cam (3).mov", "other.mp4", "broken.mov", "notes.txt", ".cam joined.webm.1234.webm"]);
		const { runner, encodes } = tools({
			"cam.mov": probe({ timecode: "20:00:00:00" }), "cam (2).mov": probe({ timecode: "20:00:02:15" }), "cam (3).mov": probe({ timecode: "20:00:04:15" }),
			"other.mp4": probe({ timecode: "20:00:06:15", width: 1280 }),
		});
		const plan = await joinRecordingCommand(input({ folder: "plan", plan: true }), root, never, { runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] });
		expect(plan).toEqual({
			plan: true,
			recordings: [{ parts: ["plan/cam.mov", "plan/cam (2).mov", "plan/cam (3).mov"], timing: "timecode", realTime: true, duration: 6.5, gaps: 1, longestGap: 0.5, joined: false, reason: PLANNED }],
			separate: ["plan/other.mp4"], unreadable: ["plan/broken.mov"],
		});
		expect(encodes).toEqual([]);
	});

	test("joins a recording beside its first part, answers a join newer than its parts as it is, and joins again on replace", async () => {
		const dir = await folder("join", ["rec_1.mov", "rec_2.mov"]);
		const answers = { "rec_1.mov": probe({ timecode: "01:00:00:00" }), "rec_2.mov": probe({ timecode: "01:00:03:00" }), "rec_1 joined.webm": JSON.stringify({ streams: [{ codec_name: "vp9", pix_fmt: "yuva420p" }] }) };
		const { runner, encodeRunner, encodes } = tools(answers);
		const stages: string[] = [];
		const progress: number[] = [];
		const options = { runner, encodeRunner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"], onProgress: (share: number) => progress.push(share),
			onStage: (stage: { doing: string }) => stages.push(stage.doing) };
		const first = await joinRecordingCommand(input({ folder: "join" }), root, never, options);
		expect(first.recordings).toEqual([{
			parts: ["join/rec_1.mov", "join/rec_2.mov"], timing: "timecode", realTime: true, duration: 5, gaps: 1, longestGap: 1, joined: true,
			path: "join/rec_1 joined.webm", hadAlpha: true, encoder: "libvpx-vp9", converted: true, asset: { path: "join/rec_1 joined.webm", type: "video", name: "rec_1 joined" },
		}]);
		expect(await fs.readFile(path.join(dir, "rec_1 joined.webm"), "utf8")).toBe("joined");
		expect(stages).toEqual(["probing", "joining"]);
		expect(progress).toEqual([0.2]);
		const args = encodes[0];
		expect(args.slice(args.indexOf("-f"), args.indexOf("-f") + 4)).toEqual(["-f", "concat", "-safe", "0"]);
		expect(args[args.indexOf("-vf") + 1]).toContain("drawbox");
		// Nothing staged is left beside the parts.
		expect((await fs.readdir(dir)).sort()).toEqual(["rec_1 joined.webm", "rec_1.mov", "rec_2.mov"]);

		const again = await joinRecordingCommand(input({ folder: "join" }), root, never, options);
		expect(again.recordings[0]).toMatchObject({ joined: true, converted: false, encoder: null });
		expect(encodes).toHaveLength(1);
		const replaced = await joinRecordingCommand(input({ files: ["join/rec_1.mov", "join/rec_2.mov"], replace: true }), root, never, options);
		expect(replaced.recordings[0]).toMatchObject({ joined: true, converted: true });
		expect(encodes).toHaveLength(2);
	});

	test("a recording ordered only by last-written times is not joined; given in order, it is joined back to back", async () => {
		const dir = await folder("guess", ["b.mov", "a.mov"]);
		// No timecode or creation time: only when each file was last written, two seconds apart, as each part ends.
		await fs.utimes(path.join(dir, "a.mov"), 1_000_000, 1_000_000);
		await fs.utimes(path.join(dir, "b.mov"), 1_000_002, 1_000_002);
		const { runner, encodeRunner, encodes } = tools({ "a.mov": probe({}), "b.mov": probe({}) });
		const options = { runner, encodeRunner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] };
		const found = await joinRecordingCommand(input({ folder: "guess" }), root, never, options);
		expect(found.recordings).toEqual([expect.objectContaining({ parts: ["guess/a.mov", "guess/b.mov"], timing: "modified", joined: false, reason: expect.stringContaining("inOrder") })]);
		expect(encodes).toEqual([]);
		const given = await joinRecordingCommand(input({ files: ["guess/b.mov", "guess/a.mov"], inOrder: true }), root, never, options);
		expect(given.recordings).toEqual([expect.objectContaining({ parts: ["guess/b.mov", "guess/a.mov"], timing: "given", realTime: false, duration: 4, joined: true, path: "guess/b joined.webm" })]);
		expect(encodes[0][encodes[0].indexOf("-vf") + 1]).not.toContain("drawbox");
	});

	test("a recording that cannot be saved is said, and the next one is still joined; gaps by creation time are said", async () => {
		const dir = await folder("two", ["a1.mov", "a2.mov", "b1.mov", "b2.mov"]);
		// Where the first recording's join would go, a folder.
		await fs.mkdir(path.join(dir, "a1 joined.webm"));
		const { runner, encodeRunner, encodes } = tools({
			"a1.mov": probe({ timecode: "01:00:00:00" }), "a2.mov": probe({ timecode: "01:00:02:00" }),
			"b1.mov": probe({ width: 1280, created: "2026-12-13T20:00:00Z" }), "b2.mov": probe({ width: 1280, created: "2026-12-13T20:00:12Z" }),
		});
		const result = await joinRecordingCommand(input({ folder: "two" }), root, never, { runner, encodeRunner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] });
		expect(result.recordings).toEqual([
			expect.objectContaining({ parts: ["two/a1.mov", "two/a2.mov"], joined: false, reason: expect.stringContaining("is in the way") }),
			expect.objectContaining({ parts: ["two/b1.mov", "two/b2.mov"], timing: "created", realTime: false, duration: 4, gaps: 1, longestGap: 10, joined: true, path: "two/b1 joined.webm" }),
		]);
		expect(encodes).toHaveLength(1);
	});

	test("H.264 parts with nothing missing between them keep their picture; a gap, another codec setup or a bad copy encodes them", async () => {
		const h264 = (timecode: string, more: Parameters<typeof probe>[0] = {}) => probe({ timecode, codec: "h264", pixFmt: "yuv420p", ...more });
		const run = async (name: string, parts: [string, string], copied = 4) => {
			const dir = await folder(name, ["a.mp4", "b.mp4"]);
			const { runner, encodeRunner, encodes } = tools({ "a.mp4": parts[0], "b.mp4": parts[1] });
			const checked: Runner = async (command, args, ...rest) => {
				// What was written, before it is renamed: a copy's length is checked.
				if (path.basename(args.at(-1)!).startsWith(".")) return { stdout: h264("01:00:00:00", { duration: copied }), stderr: "" };
				const answer = await runner(command, args, ...rest);
				// The codec setup is asked for without the tags, which differ in every part.
				return args.includes("-show_data_hash") ? { ...answer, stdout: answer.stdout.replace(/,"tags":\{[^}]*\}/g, "") } : answer;
			};
			const { recordings } = await joinRecordingCommand(input({ folder: name }), root, never, { runner: checked, encodeRunner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] });
			expect((await fs.readdir(dir)).sort()).toEqual(["a joined.mp4", "a.mp4", "b.mp4"]);
			const copies = encodes.map((args) => args[args.indexOf("-c:v") + 1] === "copy");
			return { recording: recordings[0], copies };
		};
		const kept = await run("keep", [h264("01:00:00:00"), h264("01:00:02:00")]);
		expect(kept.recording).toMatchObject({ joined: true, encoder: "copy", converted: true, path: "keep/a joined.mp4", duration: 4, gaps: 0 });
		expect(kept.copies).toEqual([true]);
		// Ten bits a browser may not play, a gap, and sound of another kind: encoded at once.
		for (const [name, parts] of Object.entries({
			"ten-bits": [h264("01:00:00:00", { pixFmt: "yuv420p10le" }), h264("01:00:02:00", { pixFmt: "yuv420p10le" })],
			gap: [h264("01:00:00:00"), h264("01:00:03:00")],
			setup: [h264("01:00:00:00"), h264("01:00:02:00").replace("pcm_s16le", "aac")],
		} satisfies Record<string, [string, string]>)) {
			const { recording, copies } = await run(name, parts);
			expect([name, recording.joined, recording.encoder === "copy", copies]).toEqual([name, true, false, [false]]);
		}
		// A copy that came out short is encoded after all.
		const short = await run("short", [h264("01:00:00:00"), h264("01:00:02:00")], 2);
		expect([short.recording.encoder === "copy", short.copies]).toEqual([false, [true, false]]);
	});

	test("refuses what it cannot join", async () => {
		await folder("refuse", ["one.mov", "wide.mov", "opaque.mov", "fast.mov"]);
		const { runner } = tools({ "one.mov": probe({}), "wide.mov": probe({ width: 1280 }), "opaque.mov": probe({ pixFmt: "yuv422p" }), "fast.mov": probe({ fps: "60/1" }) });
		const options = { runner, ffmpeg: ["ffmpeg"], ffprobe: ["ffprobe"] };
		const run = (more: Partial<Parameters<typeof joinRecordingCommand>[0]>) => joinRecordingCommand(input(more), root, never, options);
		await expect(run({})).rejects.toThrow("Pass a folder, or the files");
		await expect(run({ folder: "refuse", files: ["refuse/one.mov"] })).rejects.toThrow("Pass a folder, or the files");
		await expect(run({ folder: "refuse", inOrder: true })).rejects.toThrow("inOrder joins the files given");
		await expect(run({ folder: ".." })).rejects.toThrow("not a folder under AGENT_FILES_ROOT");
		await expect(run({ files: ["refuse/one.mov"] })).rejects.toThrow("two or more videos");
		await expect(run({ files: ["refuse/one.mov", "refuse/one.mov"] })).rejects.toThrow("given twice");
		await expect(run({ files: ["refuse/one.mov", "refuse/none.mov"] })).rejects.toThrow("No file at refuse/none.mov");
		for (const other of ["wide", "opaque", "fast"]) {
			await expect(run({ files: ["refuse/one.mov", `refuse/${other}.mov`], inOrder: true })).rejects.toThrow(`refuse/${other}.mov is not in the format of refuse/one.mov`);
		}
		// The root itself is a folder too (with no videos of its own here).
		await expect(run({ folder: ".", plan: true })).rejects.toThrow(". has 0");
	});
});

test("the CLI takes a folder or files", () => {
	expect(parseArgs(["join-recording", "--folder", "rec", "--plan"])).toMatchObject({ command: "join-recording", input: { folder: "rec", inOrder: false, plan: true, replace: false } });
	expect(parseArgs(["join-recording", "--file", "a.mov", "--file", "b.mov", "--in-order", "--replace"])).toMatchObject({ input: { files: ["a.mov", "b.mov"], inOrder: true, replace: true } });
	expect(() => parseArgs(["join-recording"])).toThrow("Use join-recording");
	expect(() => parseArgs(["join-recording", "--folder", "rec", "--in-order"])).toThrow("Use join-recording");
});

const ffmpeg = Bun.which("ffmpeg");
test.skipIf(!ffmpeg || !Bun.which("ffprobe"))("with FFmpeg itself: three timecoded parts joined in real time, transparent gap included", async () => {
	const dir = path.join(root, "real");
	await fs.mkdir(dir, { recursive: true });
	const parts = [["red", "01:00:00:00"], ["lime", "01:00:01:15"], ["blue", "01:00:02:15"]];
	for (const [index, [color, timecode]] of parts.entries()) {
		await runProcess("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}@0.8:s=32x32:r=30,format=argb`, "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000",
			"-frames:v", "30", "-shortest", "-c:v", "qtrle", "-c:a", "pcm_s16le", "-timecode", timecode, path.join(dir, `take ${index + 1}.mov`)]);
	}
	const result = await joinRecordingCommand(input({ folder: "real" }), root, never, { encodeRunner: () => runProcess });
	expect(result.recordings).toEqual([expect.objectContaining({ timing: "timecode", realTime: true, gaps: 1, longestGap: 0.5, joined: true, hadAlpha: true, path: "real/take 1 joined.webm" })]);
	const raw = path.join(root, "real.rgba");
	await runProcess("ffmpeg", ["-v", "error", "-y", "-c:v", "libvpx-vp9", "-i", path.join(dir, "take 1 joined.webm"), "-vf", "scale=1:1,format=rgba", "-f", "rawvideo", raw]);
	const bytes = await fs.readFile(raw);
	const colors = Array.from({ length: bytes.length / 4 }, (_, frame) => {
		const [r, g, b, a] = bytes.subarray(frame * 4, frame * 4 + 4);
		return a < 20 ? "clear" : r > 150 && g < 80 ? "red" : g > 150 && r < 80 ? "lime" : b > 150 && r < 80 ? "blue" : `${r},${g},${b},${a}`;
	});
	const runs = colors.reduce<[string, number][]>((all, color) => {
		if (all.at(-1)?.[0] === color) all.at(-1)![1]++;
		else all.push([color, 1]);
		return all;
	}, []);
	expect(runs).toEqual([["red", 30], ["clear", 15], ["lime", 30], ["blue", 30]]);
}, 60_000);
