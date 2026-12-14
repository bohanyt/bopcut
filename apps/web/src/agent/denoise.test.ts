import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { denoiseCommand, type DenoiseInput, denoiseFilter, frameLevels, quietestWindow, stretchLevel, wavLayout } from "./denoise";
import { parseArgs } from "../../scripts/agent";
import { handleToolGet, handleToolPost } from "./tool-route";
import { wavDuration } from "./voice";

const RATE = 8000;
/** The fake ffmpeg's noise filter puts its sound out this many samples late. */
const DELAY = 40;

/** A mono 16-bit WAV: a soft hiss all through, and a loud tone except in the `pause` (seconds). */
function wav(seconds: number, { pause = [1.2, 1.8], hiss = 200, tone = 8000, extra }: { pause?: [number, number]; hiss?: number; tone?: number; extra?: Buffer } = {}) {
	const count = Math.round(seconds * RATE);
	const bytes = count * 2;
	const head = Buffer.alloc(36);
	head.write("RIFF", 0); head.writeUInt32LE(36 + (extra?.length ?? 0) + 8 + bytes, 4); head.write("WAVE", 8); head.write("fmt ", 12);
	head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24);
	head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
	const dataHead = Buffer.alloc(8);
	dataHead.write("data", 0); dataHead.writeUInt32LE(bytes, 4);
	const samples = Buffer.alloc(bytes);
	let seed = 1;
	for (let i = 0; i < count; i++) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		const noise = ((seed / 0x7fffffff) * 2 - 1) * hiss;
		const t = i / RATE;
		const loud = t >= pause[0] && t < pause[1] ? 0 : Math.sin((2 * Math.PI * 440 * i) / RATE) * tone;
		samples.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(noise + loud))), i * 2);
	}
	return Buffer.concat([head, extra ?? Buffer.alloc(0), dataHead, samples]);
}

const seconds = async (file: string) => {
	const bytes = await fs.readFile(file);
	return wavDuration(new Uint8Array(bytes), bytes.length);
};

let root: string;
let data: string;
let fakeFfmpeg: string;
const savedData = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "denoise-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "denoise-data-"));
	process.env.BOPENCUT_DATA = data;
	// A stand-in for ffmpeg (CI has none): makes the delay measurement's tone, cuts -ss/-t of the 8 kHz mono
	// test WAV given to -i, and copies the input through a -filter_complex run.
	fakeFfmpeg = path.join(os.tmpdir(), `${path.basename(root)}-ffmpeg.js`);
	await fs.writeFile(fakeFfmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		const value = (flag) => argv[argv.indexOf(flag) + 1];
		if (argv.includes("lavfi")) {
			// The delay measurement: its test tone, ${DELAY} samples late.
			const rate = Number(/:s=(\\d+)/.exec(value("-i"))[1]);
			const out = Buffer.alloc(44 + rate * 2);
			out.write("RIFF", 0); out.writeUInt32LE(36 + rate * 2, 4); out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
			out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32);
			out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(rate * 2, 40);
			for (let n = 0; n < rate; n++) {
				const t = n - ${DELAY};
				out.writeInt16LE(t >= Math.ceil(rate / 2) ? Math.round(16384 * Math.sin((2 * Math.PI * 1000 * t) / rate)) : 0, 44 + n * 2);
			}
			fs.writeFileSync(argv.at(-1), out);
			process.exit(0);
		}
		const source = fs.readFileSync(value("-i"));
		if (argv.includes("-filter_complex")) { fs.writeFileSync(argv.at(-1), source); process.exit(0); }
		const data = source.subarray(44);
		const from = Math.min(data.length, Math.round(Number(value("-ss")) * 8000) * 2);
		const bytes = Math.min(data.length - from, Math.round(Number(value("-t")) * 8000) * 2);
		const out = Buffer.concat([source.subarray(0, 44), data.subarray(from, from + bytes)]);
		out.writeUInt32LE(36 + bytes, 4); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(argv.at(-1), out);
	`);
	await fs.writeFile(path.join(root, "talk.wav"), wav(3));
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
	await fs.rm(fakeFfmpeg, { force: true });
});
afterEach(async () => {
	await fs.rm(path.join(root, "denoised"), { recursive: true, force: true });
});

const denoise = (input: Partial<DenoiseInput>, options: { runner?: Runner; ffmpeg?: string[] } = {}) =>
	denoiseCommand({ name: "talk", replace: false, ...input }, root, AbortSignal.timeout(30_000), { ffmpeg: [process.execPath, fakeFfmpeg], ...options });

/** The filter graph of the noise reduction run. */
const filterOf = (calls: string[][]) => {
	const run = calls.findLast((args) => args.includes("-filter_complex"))!;
	return run[run.indexOf("-filter_complex") + 1];
};

/** Records each ffmpeg run's arguments, and runs it. */
function recording() {
	const calls: string[][] = [];
	const runner: Runner = (command, args, signal, filesRoot) => {
		calls.push(args);
		return runProcess(command, args, signal, filesRoot);
	};
	return { calls, runner };
}

describe("finding the noise to learn from", () => {
	test("a 16-bit PCM WAV's samples are found after other chunks; other formats are not read", () => {
		const list = Buffer.alloc(14);
		list.write("LIST", 0); list.writeUInt32LE(6, 4); list.write("INFOab", 8);
		const file = wav(1, { extra: list });
		expect(wavLayout(new Uint8Array(file), file.length)).toEqual({ channels: 1, sampleRate: RATE, dataOffset: 36 + 14 + 8, dataBytes: RATE * 2 });
		const float = Buffer.from(file);
		float.writeUInt16LE(3, 20);
		expect(wavLayout(new Uint8Array(float), float.length)).toBeNull();
		expect(wavLayout(new Uint8Array(Buffer.from("not a wav at all")), 16)).toBeNull();
	});

	test("the quietest half second, not digital silence, and only when it is clearly quieter than the rest", () => {
		const frame = 0.05;
		const level = (dbfs: number) => 10 ** (dbfs / 10);
		const levels = new Float64Array(60).fill(level(-20));
		for (let i = 30; i < 42; i++) levels[i] = level(-60);
		// Digital silence is quieter still, but nothing to learn from.
		for (let i = 5; i < 20; i++) levels[i] = 0;
		const window = quietestWindow(levels, frame)!;
		expect(window.start).toBeGreaterThanOrEqual(1.5 - 1e-9);
		expect(window.end - window.start).toBeCloseTo(0.5, 9);
		expect(window.end).toBeLessThanOrEqual(2.1 + 1e-9);
		expect(window.levelDb).toBeCloseTo(-60, 6);
		expect(stretchLevel(levels, frame, 1.5, 2)).toBeCloseTo(-60, 6);
		// No pause: the quietest part is speech.
		expect(quietestWindow(new Float64Array(60).fill(level(-20)).map((value, i) => value * (1 + (i % 3) / 10)), frame)).toBeNull();
		// A short range takes a quarter of itself.
		const short = new Float64Array(8).fill(level(-20));
		short[4] = short[5] = level(-60);
		const quarter = quietestWindow(short, frame)!;
		expect(quarter.start).toBeCloseTo(0.2, 9);
		expect(quarter.end).toBeCloseTo(0.3, 9);
	});

	test("the filter learns from the sample first; the sample and the filter's delay are cut off, to the sample", () => {
		const range = { sampleRate: 48_000, samples: 480_000, delay: 1200 };
		expect(denoiseFilter({ strength: "medium", sample: { from: 57_600, to: 81_600 }, floorDb: -47.6, ...range })).toBe(
			"[0:a]asplit[s][r];[s]atrim=start_sample=57600:end_sample=81600,asetpts=N/SR/TB[noise];[r]apad=pad_len=6000,asetpts=N/SR/TB[range];" +
			"[noise][range]concat=n=2:v=0:a=1,asendcmd=c='0 afftdn sn start;0.5 afftdn sn stop',afftdn=nr=12:nf=-48," +
			"atrim=start_sample=25200:end_sample=505200,asetpts=N/SR/TB[out]");
		// Without a sample it follows the noise; the floor stays in the filter's range.
		expect(denoiseFilter({ strength: "strong", sample: null, floorDb: -5, ...range })).toBe(
			"[0:a]apad=pad_len=6000,afftdn=nr=20:nf=-20:tn=1,atrim=start_sample=1200:end_sample=481200,asetpts=N/SR/TB[out]");
		expect(denoiseFilter({ strength: "light", sample: null, floorDb: -120, ...range })).toContain("afftdn=nr=6:nf=-80:tn=1");
	});

	test("frame levels of a WAV read in chunks", async () => {
		const read = (await frameLevels(path.join(root, "talk.wav")))!;
		expect(read.levels).toHaveLength(60);
		expect(read).toMatchObject({ frameSeconds: 0.05, sampleRate: RATE, samples: 3 * RATE });
		expect(10 * Math.log10(read.levels[30])).toBeLessThan(10 * Math.log10(read.levels[0]) - 30);
	});
});

describe("Reduce noise", () => {
	test("cleans a range into denoised/<name>.wav that lines up with it, learning from the pause", async () => {
		const { calls, runner } = recording();
		const result = await denoise({ file: "talk.wav", start: 0.5, end: 2.5 }, { runner });
		expect(result).toMatchObject({
			denoised: "denoised/talk.wav", source: "talk.wav", strength: "medium", start: 0.5, end: 2.5, duration: 2,
			assets: { denoised: { path: "denoised/talk.wav", type: "audio", name: "talk denoised" } },
		});
		// The pause is 0.7 to 1.3 s into the range.
		expect(result.noise!.start).toBeGreaterThanOrEqual(0.7 - 1e-9);
		expect(result.noise!.end).toBeLessThanOrEqual(1.3 + 1e-9);
		expect(await seconds(path.join(root, "denoised", "talk.wav"))).toBe(2);
		expect(calls[0]).toEqual(expect.arrayContaining(["-ss", "0.5", "-t", "2", "-map", "0:a:0", "-c:a", "pcm_s16le"]));
		// The filter's delay was measured (once per ffmpeg and sample rate) and is cut off again.
		expect(calls.filter((args) => args.includes("lavfi"))).toHaveLength(1);
		const filter = filterOf(calls);
		const sample = { from: Math.round(result.noise!.start * RATE), to: Math.round(result.noise!.end * RATE) };
		expect(filter).toContain(`atrim=start_sample=${sample.from}:end_sample=${sample.to},`);
		expect(filter).toContain(`apad=pad_len=${DELAY + 800},`);
		expect(filter).toContain(`afftdn=nr=12:nf=`);
		expect(filter).toContain(`atrim=start_sample=${sample.to - sample.from + DELAY}:end_sample=${sample.to - sample.from + DELAY + 2 * RATE},`);
		await denoise({ file: "talk.wav", start: 0.5, end: 2.5, replace: true }, { runner });
		expect(calls.filter((args) => args.includes("lavfi"))).toHaveLength(1);
	});

	test("a chosen noise sample and strength, and the checks", async () => {
		const { calls, runner } = recording();
		const result = await denoise({ file: "talk.wav", strength: "strong", noiseStart: 1.3, noiseEnd: 1.6 }, { runner });
		expect(result.noise).toMatchObject({ start: 1.3, end: 1.6 });
		expect(filterOf(calls)).toContain(`atrim=start_sample=${1.3 * RATE}:end_sample=${1.6 * RATE},`);
		expect(filterOf(calls)).toContain("afftdn=nr=20:");
		await expect(denoise({ file: "talk.wav" })).rejects.toThrow("denoised/talk.wav already exists");
		await expect(denoise({ file: "talk.wav", replace: true, strength: "max" as never })).rejects.toThrow("light, medium or strong");
		await expect(denoise({ file: "talk.wav", replace: true, noiseStart: 1 })).rejects.toThrow("--noise-start and --noise-end together");
		await expect(denoise({ file: "talk.wav", replace: true, noiseStart: 9, noiseEnd: 10 })).rejects.toThrow("outside the range");
		await fs.writeFile(path.join(root, "gap.wav"), wav(3, { hiss: 0 }));
		await expect(denoise({ name: "gap", file: "gap.wav", noiseStart: 1.3, noiseEnd: 1.6 })).rejects.toThrow("The noise sample is silent");
		await expect(denoise({ file: "talk.wav", replace: true, start: 5 })).rejects.toThrow("No sound in talk.wav in that range.");
		await expect(denoise({ name: "../x", file: "talk.wav" })).rejects.toThrow("--name");
	});

	test("from the editor: always there, one file per strength, and the strength is checked", async () => {
		expect(await handleToolGet("denoise").json()).toEqual({ available: true });
		const projectDir = path.join(data, "projects", "p1", "media");
		await fs.mkdir(path.join(projectDir, "_metadata"), { recursive: true });
		const post = (body: Record<string, unknown>) => handleToolPost(new Request("http://x/api/agent/denoise", { method: "POST", body: JSON.stringify(body) }), "denoise",
			{ filesRoot: root, ffmpeg: [process.execPath, fakeFfmpeg] });
		const bad = await post({ projectId: "p1", mediaId: "m1", start: 0, end: 1, strength: "max" });
		expect(bad.status).toBe(400);
		expect((await post({ projectId: "p1", mediaId: "m1", start: 0, end: 1 })).status).toBe(400);
		// A strength on another tool is refused too.
		const separate = await handleToolPost(new Request("http://x", { method: "POST", body: JSON.stringify({ projectId: "p1", mediaId: "m1", start: 0, end: 1, strength: "light" }) }), "separate",
			{ filesRoot: root, setting: "x" });
		expect(separate.status).toBe(400);
	});
});

test("the CLI takes a strength and a noise sample besides the range", () => {
	expect(parseArgs(["denoise", "--name", "talk", "--file", "clips/a.mp4", "--start", "1.5", "--end", "9", "--strength", "strong", "--noise-start", "2", "--noise-end", "2.5"])).toEqual({
		command: "denoise", timeoutMs: 1_800_000,
		input: { name: "talk", file: "clips/a.mp4", projectId: undefined, media: undefined, start: 1.5, end: 9, replace: false, strength: "strong", noiseStart: 2, noiseEnd: 2.5 },
	});
	expect(parseArgs(["denoise", "--name", "talk", "--project-id", "demo", "--media", "Voice 1", "--replace"])).toMatchObject({
		input: { projectId: "demo", media: "Voice 1", replace: true, strength: undefined },
	});
	expect(() => parseArgs(["denoise", "--name", "talk"])).toThrow("Use denoise --name NAME (--file PATH | --project-id ID --media NAME) [--start SECONDS] [--end SECONDS] [--strength light|medium|strong]");
});

test.skipIf(!Bun.which("ffmpeg"))("ffmpeg takes the noise down by about the strength, leaves the tone and lines up to the sample", async () => {
	await fs.writeFile(path.join(root, "hiss.wav"), wav(4, { pause: [1.5, 2.5], hiss: 600, tone: 6000 }));
	const level = async (file: string, from: number, to: number) => {
		const read = (await frameLevels(file))!;
		return stretchLevel(read.levels, read.frameSeconds, from, to);
	};
	/** The first sample after `from` seconds louder than the hiss. */
	const onset = async (file: string, from: number) => {
		const bytes = await fs.readFile(file);
		const layout = wavLayout(new Uint8Array(bytes), bytes.length)!;
		for (let at = Math.round(from * RATE); at * 2 < layout.dataBytes; at++) {
			if (Math.abs(bytes.readInt16LE(layout.dataOffset + at * 2)) > 3000) return at;
		}
		return -1;
	};
	const input = path.join(root, "hiss.wav");
	for (const [strength, least] of [["light", 4], ["medium", 8], ["strong", 12]] as const) {
		const result = await denoise({ name: `hiss-${strength}`, file: "hiss.wav", strength }, { ffmpeg: ["ffmpeg"] });
		const output = path.join(root, result.denoised);
		expect(result.duration).toBe(4);
		expect(await level(input, 1.6, 2.4) - await level(output, 1.6, 2.4)).toBeGreaterThan(least);
		expect(Math.abs(await level(input, 0.2, 1.2) - await level(output, 0.2, 1.2))).toBeLessThan(0.5);
		// The tone comes back at 2.5 s in both: the filter's delay is cut off.
		expect(Math.abs(await onset(output, 2.4) - await onset(input, 2.4))).toBeLessThanOrEqual(2);
	}
	// No pause to learn from (a 0.1 s gap): the filter follows the noise, and still lines up.
	await fs.writeFile(path.join(root, "gapless.wav"), wav(4, { pause: [2.5, 2.6], hiss: 600, tone: 6000 }));
	const gapless = await denoise({ name: "gapless", file: "gapless.wav" }, { ffmpeg: ["ffmpeg"] });
	expect(gapless).toMatchObject({ noise: null, duration: 4 });
	expect(Math.abs(await onset(path.join(root, gapless.denoised), 2.55) - await onset(path.join(root, "gapless.wav"), 2.55))).toBeLessThanOrEqual(2);
});
