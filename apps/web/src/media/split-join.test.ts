import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { concatFile, frameRate, MAX_JOIN_GAPS, planSplitJoin } from "./split-join";
import { joinSplitRecording } from "./split-join-server";
import { withVideoFilter } from "./video-convert-server";

let root: string;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "split-join-"));
});
afterAll(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

const part = (file: string, start: number, duration = 1) => ({ file, start, duration });

describe("the join's plan (#1625)", () => {
	test("back to back: the parts one after another, no filters", () => {
		const plan = planSplitJoin([part("a.mov", 100), part("b.mov", 103), part("c.mov", 110, 2)], { fps: 30, alpha: true, realTime: false });
		expect(plan).toEqual({ list: "ffconcat version 1.0\nfile 'a.mov'\nfile 'b.mov'\nfile 'c.mov'\n", gaps: [], duration: 4, videoFilter: null, audioFilter: null });
	});

	test("in real time: each part runs to the next one's start, the gaps painted transparent and silent", () => {
		const plan = planSplitJoin([part("a.mov", 1000), part("b.mov", 1001.5), part("c.mov", 1004.5)], { fps: 30, alpha: true, realTime: true });
		expect(plan.list).toBe("ffconcat version 1.0\nfile 'a.mov'\nduration 1.5\nfile 'b.mov'\nduration 3\nfile 'c.mov'\n");
		expect(plan.gaps).toEqual([{ start: 1, end: 1.5 }, { start: 2.5, end: 4.5 }]);
		expect(plan.duration).toBe(5.5);
		expect(plan.videoFilter).toBe("fps=30,format=yuva420p,drawbox=x=0:y=0:w=iw:h=ih:t=fill:color=black@0:replace=1:enable='between(t,0.983333,1.483333)+between(t,2.483333,4.483333)'");
		expect(plan.audioFilter).toBe("aresample=async=1:min_hard_comp=0.01:first_pts=0");
		expect(planSplitJoin([part("a.mp4", 0), part("b.mp4", 2)], { fps: 25, alpha: false, realTime: true }).videoFilter)
			.toBe("fps=25,drawbox=x=0:y=0:w=iw:h=ih:t=fill:color=black:enable='between(t,0.98,1.98)'");
	});

	test("back-to-back parts in real time have no gaps; rounding under half a frame is none either", () => {
		const fps = 30000 / 1001;
		const frames = (count: number) => count / fps;
		// Parts of 150 and 151 frames, their starts rounded to the millisecond as times often are.
		const plan = planSplitJoin([part("a.mov", 0, frames(150)), part("b.mov", Number(frames(150).toFixed(3)), frames(151)), part("c.mov", Number(frames(301).toFixed(3)), frames(10))], { fps, alpha: false, realTime: true });
		expect(plan.gaps).toEqual([]);
		expect(plan.list).not.toContain("outpoint");
		expect(plan.videoFilter).toBe("fps=30000/1001");
		expect(plan.duration).toBeCloseTo(frames(311), 3);
	});

	test("an overlap of up to a frame is joined as it is; more is refused", () => {
		const plan = planSplitJoin([part("a.mov", 0), part("b.mov", 29 / 30)], { fps: 30, alpha: false, realTime: true });
		expect(plan.list).toBe("ffconcat version 1.0\nfile 'a.mov'\nduration 0.966667\nfile 'b.mov'\n");
		expect(plan.duration).toBeCloseTo(29 / 30 + 1, 6);
		expect(() => planSplitJoin([part("a.mov", 0), part("b.mov", 0.9)], { fps: 30, alpha: false, realTime: true })).toThrow(/more than a frame/);
		expect(() => planSplitJoin([part("a.mov", 5), part("b.mov", 5)], { fps: 30, alpha: false, realTime: true })).toThrow(/more than a frame/);
	});

	test("refuses nothing to join, a bad rate, a part without length, and too many gaps", () => {
		expect(() => planSplitJoin([], { fps: 30, alpha: false, realTime: true })).toThrow(/at least one part/);
		expect(() => planSplitJoin([part("a.mov", 0)], { fps: 0, alpha: false, realTime: true })).toThrow(/frame rate/);
		expect(() => planSplitJoin([part("a.mov", 0, 0)], { fps: 30, alpha: false, realTime: true })).toThrow(/no length/);
		const many = Array.from({ length: MAX_JOIN_GAPS + 2 }, (_, index) => part(`p${index}.mov`, index * 2));
		expect(() => planSplitJoin(many, { fps: 30, alpha: false, realTime: true })).toThrow(`${MAX_JOIN_GAPS + 1} gaps`);
		expect(planSplitJoin(many, { fps: 30, alpha: false, realTime: false }).duration).toBe(MAX_JOIN_GAPS + 2);
	});

	test("frame rates, list paths and filters as FFmpeg takes them", () => {
		expect([30, 29.97002997, 59.94, 23.976, 25.0004, 12.5].map(frameRate)).toEqual(["30", "30000/1001", "60000/1001", "24000/1001", "25", "12.5"]);
		expect(concatFile("C:\\rec\\it's part 1.mov")).toBe("file 'C:/rec/it'\\''s part 1.mov'");
		expect(withVideoFilter(["-c:v", "x", "-vf", "scale=2:2", "-movflags", "+faststart"], "fps=30")).toEqual(["-c:v", "x", "-vf", "fps=30,scale=2:2", "-movflags", "+faststart"]);
		expect(withVideoFilter(["-c:v", "x"], "fps=30")).toEqual(["-c:v", "x", "-vf", "fps=30"]);
		expect(withVideoFilter(["-c:v", "x"], null)).toEqual(["-c:v", "x"]);
		expect(withVideoFilter(["-c:v", "x", "-vf"], "fps=30")).toEqual(["-c:v", "x", "-vf", "fps=30"]);
	});
});

test("the join reads its list through the concat demuxer, with the plan's filters", async () => {
	const calls: string[][] = [];
	let list = "";
	const encode: Runner = async (_command, args) => {
		calls.push(args);
		list = await fs.readFile(args[args.indexOf("-i") + 1], "utf8");
		return { stdout: "", stderr: "" };
	};
	const scratch = await fs.mkdtemp(path.join(root, "scratch-"));
	const { plan, encoder } = await joinSplitRecording({
		parts: [part("a.mov", 0), part("b.mov", 2)], fps: 30, realTime: true, alpha: true, webm: true, output: path.join(root, "out.webm"), scratch,
		encode, runner: encode, ffmpeg: ["ffmpeg"], maxBytes: 1e9, signal: new AbortController().signal,
	});
	expect(encoder).toBe("libvpx-vp9");
	const args = calls[0];
	expect(args.slice(args.indexOf("-f"), args.indexOf("-i") + 2)).toEqual(["-f", "concat", "-safe", "0", "-i", path.join(scratch, "join.ffconcat")]);
	expect(args[args.indexOf("-vf") + 1]).toBe(plan.videoFilter!);
	expect(args[args.indexOf("-af") + 1]).toBe(plan.audioFilter!);
	expect(args.filter((arg) => arg === "-vf")).toHaveLength(1);
	// Absolute paths: the demuxer reads relative ones from the list's folder.
	expect(list).toContain(concatFile(path.resolve("a.mov")));
});

const ffmpeg = Bun.which("ffmpeg");
describe.skipIf(!ffmpeg || !Bun.which("ffprobe"))("with FFmpeg itself (#1625)", () => {
	const colors = ["red", "lime", "blue"];
	/**
	 * 30 frames of a solid color and a tone, in QuickTime Animation with an alpha plane, as a recorder's part;
	 * `firstTimestamp` moves its own timestamps, as a recorder's can start anywhere.
	 */
	const makePart = async (index: number, { rate = "30", firstTimestamp = 0 } = {}) => {
		const file = path.join(root, `part${index}-${rate.replace("/", "_")}-${firstTimestamp}.mov`);
		await runProcess("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${colors[index]}:s=32x32:r=${rate},format=argb`,
			"-f", "lavfi", "-i", "sine=f=440:sample_rate=48000", "-frames:v", "30", "-c:v", "qtrle", "-c:a", "pcm_s16le", "-shortest",
			"-output_ts_offset", String(firstTimestamp), file]);
		return file;
	};
	/** Each frame's color ("red", "lime", "blue", or "clear"), from the frames decoded at 1×1. */
	const frameColors = async (file: string) => {
		const raw = path.join(root, "frames.rgba");
		await runProcess("ffmpeg", ["-v", "error", "-y", "-c:v", "libvpx-vp9", "-i", file, "-vf", "scale=1:1,format=rgba", "-f", "rawvideo", raw]);
		const bytes = await fs.readFile(raw);
		return Array.from({ length: bytes.length / 4 }, (_, frame) => {
			const [r, g, b, a] = bytes.subarray(frame * 4, frame * 4 + 4);
			return a < 20 ? "clear" : r > 200 && g < 60 ? "red" : g > 200 && r < 60 ? "lime" : b > 200 && r < 60 ? "blue" : `${r},${g},${b},${a}`;
		});
	};
	const runs = (frames: string[]) => frames.reduce<[string, number][]>((all, color) => {
		const last = all.at(-1);
		if (last?.[0] === color) last[1]++;
		else all.push([color, 1]);
		return all;
	}, []);
	/** The loudest sample (of 32767) in each stretch of seconds. */
	const loudest = async (file: string, stretches: [number, number][]) => {
		const raw = path.join(root, "sound.pcm");
		await runProcess("ffmpeg", ["-v", "error", "-y", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", raw]);
		const samples = new Int16Array(new Uint8Array(await fs.readFile(raw)).buffer);
		return stretches.map(([from, to]) => samples.subarray(Math.round(from * 8000), Math.round(to * 8000)).reduce((max, value) => Math.max(max, Math.abs(value)), 0));
	};
	const join = async (parts: { file: string; start: number; duration: number }[], realTime: boolean, name: string, fps = 30) => {
		const output = path.join(root, name);
		const scratch = await fs.mkdtemp(path.join(root, "scratch-"));
		await joinSplitRecording({
			parts, fps, realTime, alpha: true, webm: true, output, scratch, encode: runProcess, runner: runProcess, ffmpeg: ["ffmpeg"],
			maxBytes: 1e9, signal: new AbortController().signal,
		});
		return output;
	};

	test("three parts with gaps of 0.5 s and 2 s: each part at its offset, the gaps transparent and silent", async () => {
		// The middle part's own timestamps start an hour in.
		const files = await Promise.all([0, 1, 2].map((index) => makePart(index, { firstTimestamp: index === 1 ? 3600 : 0 })));
		const output = await join([{ file: files[0], start: 7200, duration: 1 }, { file: files[1], start: 7201.5, duration: 1 }, { file: files[2], start: 7204.5, duration: 1 }], true, "real-time.webm");
		expect(runs(await frameColors(output))).toEqual([["red", 30], ["clear", 15], ["lime", 30], ["clear", 60], ["blue", 30]]);
		const [first, gap, second, longGap, third] = await loudest(output, [[0.05, 0.95], [1.05, 1.45], [1.55, 2.45], [2.55, 4.45], [4.55, 5.45]]);
		for (const tone of [first, second, third]) expect(tone).toBeGreaterThan(3000);
		for (const silence of [gap, longGap]) expect(silence).toBeLessThan(100);
	}, 60_000);

	test("at 29.97, a gap of a quarter second covers the frames before the next part's first", async () => {
		const fps = 30000 / 1001;
		const files = await Promise.all([0, 1].map((index) => makePart(index, { rate: "30000/1001" })));
		const length = 30 / fps;
		const output = await join([{ file: files[0], start: 0, duration: length }, { file: files[1], start: length + 0.25, duration: length }], true, "ntsc.webm", fps);
		// The next part starts at 1.251 s, frame 37.49: its first frame is the 38th (37 from 0), after 7 transparent ones.
		expect(runs(await frameColors(output))).toEqual([["red", 30], ["clear", 7], ["lime", 30]]);
	}, 60_000);

	test("back to back gives the sum of the parts; a one-frame overlap in real time drops the earlier part's last frame", async () => {
		const files = await Promise.all([0, 1, 2].map((index) => makePart(index)));
		const parts = files.map((file, index) => ({ file, start: index * 10, duration: 1 }));
		expect(runs(await frameColors(await join(parts, false, "back-to-back.webm")))).toEqual([["red", 30], ["lime", 30], ["blue", 30]]);
		const overlapping = [{ file: files[0], start: 0, duration: 1 }, { file: files[1], start: 29 / 30, duration: 1 }];
		expect(runs(await frameColors(await join(overlapping, true, "overlap.webm")))).toEqual([["red", 29], ["lime", 30]]);
	}, 60_000);
});
