import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { DENOISE_AI_MISSING, denoiseCommand, type DenoiseInput, denoiseFilter, frameLevels, quietestWindow, stretchLevel } from "./denoise";
import { wavLayout } from "./wav-layout";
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

const denoise = (input: Partial<DenoiseInput>, options: { runner?: Runner; ffmpeg?: string[]; setting?: string } = {}) =>
	denoiseCommand({ name: "talk", replace: false, ...input }, root, AbortSignal.timeout(30_000), { ffmpeg: [process.execPath, fakeFfmpeg], setting: "", ...options });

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
		await expect(denoise({ file: "talk.wav", replace: true, strength: "max" as never })).rejects.toThrow("light, medium, strong or ai");
		await expect(denoise({ file: "talk.wav", replace: true, noiseStart: 1 })).rejects.toThrow("--noise-start and --noise-end together");
		await expect(denoise({ file: "talk.wav", replace: true, noiseStart: 9, noiseEnd: 10 })).rejects.toThrow("outside the range");
		await fs.writeFile(path.join(root, "gap.wav"), wav(3, { hiss: 0 }));
		await expect(denoise({ name: "gap", file: "gap.wav", noiseStart: 1.3, noiseEnd: 1.6 })).rejects.toThrow("The noise sample is silent");
		await expect(denoise({ file: "talk.wav", replace: true, start: 5 })).rejects.toThrow("No sound in talk.wav in that range.");
		await expect(denoise({ name: "../x", file: "talk.wav" })).rejects.toThrow("--name");
	});

	test("from the editor: always there, one file per strength, and the strength is checked", async () => {
		expect(await handleToolGet("denoise", undefined, "").json()).toEqual({ available: true, ai: false });
		expect(await handleToolGet("denoise", undefined, "deep-filter").json()).toEqual({ available: true, ai: true });
		expect(await handleToolGet("separate", "x", "deep-filter").json()).toEqual({ available: true });
		const projectDir = path.join(data, "projects", "p1", "media");
		await fs.mkdir(path.join(projectDir, "_metadata"), { recursive: true });
		const post = (body: Record<string, unknown>) => handleToolPost(new Request("http://x/api/agent/denoise", { method: "POST", body: JSON.stringify(body) }), "denoise",
			{ filesRoot: root, ffmpeg: [process.execPath, fakeFfmpeg] });
		const bad = await post({ projectId: "p1", mediaId: "m1", start: 0, end: 1, strength: "max" });
		expect(bad.status).toBe(400);
		// "ai" only when the server has a voice model.
		const noModel = await handleToolPost(new Request("http://x/api/agent/denoise", { method: "POST", body: JSON.stringify({ projectId: "p1", mediaId: "m1", start: 0, end: 1, strength: "ai" }) }), "denoise",
			{ filesRoot: root, setting: "", ffmpeg: [process.execPath, fakeFfmpeg] });
		expect(noModel.status).toBe(400);
		expect((await noModel.json()).error).toBe(DENOISE_AI_MISSING);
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
	expect(parseArgs(["denoise", "--name", "talk", "--file", "a.wav", "--strength", "ai"])).toMatchObject({ input: { strength: "ai" } });
	expect(() => parseArgs(["denoise", "--name", "talk"])).toThrow("Use denoise --name NAME (--file PATH | --project-id ID --media NAME) [--start SECONDS] [--end SECONDS] [--strength light|medium|strong|ai]");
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

/** A 16-bit PCM WAV of `samples` (interleaved when stereo). */
function wavOf(samples: Int16Array, rate = RATE, channels = 1) {
	const out = Buffer.alloc(44 + samples.length * 2);
	out.write("RIFF", 0); out.writeUInt32LE(36 + samples.length * 2, 4); out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
	out.writeUInt16LE(1, 20); out.writeUInt16LE(channels, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * channels * 2, 28); out.writeUInt16LE(channels * 2, 32);
	out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(samples.length * 2, 40);
	for (let i = 0; i < samples.length; i++) out.writeInt16LE(samples[i], 44 + i * 2);
	return out;
}

/** Speech-like sound: bursts of noise of changing loudness and length, with pauses, over a soft hiss. */
function speech(seconds: number) {
	const samples = new Int16Array(Math.round(seconds * RATE));
	let seed = 7;
	const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
	let on = false;
	let left = 0;
	let gain = 0;
	for (let i = 0; i < samples.length; i++) {
		if (left-- <= 0) {
			on = !on;
			left = Math.round((on ? 0.12 + random() * 0.25 : 0.05 + random() * 0.2) * RATE);
			gain = on ? 3000 + random() * 9000 : 0;
		}
		samples[i] = Math.round((random() * 2 - 1) * gain + (random() * 2 - 1) * 150);
	}
	return samples;
}

describe("Reduce noise with a voice model", () => {
	let model: string;
	beforeAll(async () => {
		// A stand-in for a voice model: halves the sound and puts it out `late` samples late (early when negative),
		// as long as its input; or writes half of it, or silence, or nothing, or fails.
		model = path.join(os.tmpdir(), `${path.basename(root)}-model.js`);
		await fs.writeFile(model, `
			const fs = require("node:fs");
			const argv = process.argv.slice(2);
			const value = (flag) => argv[argv.indexOf(flag) + 1];
			const mode = argv[0];
			if (mode === "fail") { process.stderr.write("model weights missing"); process.exit(3); }
			if (mode === "nothing") process.exit(0);
			// Mono 16-bit input; its samples start after the "data" chunk's header (FFmpeg adds other chunks).
			const source = fs.readFileSync(value("--in"));
			const data = source.indexOf("data", 12);
			const count = source.readUInt32LE(data + 4) / 2;
			const keep = mode === "short" ? Math.floor(count / 2) : count;
			const late = Number.isInteger(Number(argv[1])) ? Number(argv[1]) : 0;
			const channels = mode === "stereo" ? 2 : 1;
			const stereo = channels === 2;
			const out = Buffer.alloc(44 + keep * 2 * channels);
			out.write("RIFF", 0); out.writeUInt32LE(out.length - 8, 4); out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
			out.writeUInt16LE(1, 20); out.writeUInt16LE(channels, 22); out.writeUInt32LE(${RATE}, 24); out.writeUInt32LE(${RATE} * 2 * channels, 28);
			out.writeUInt16LE(2 * channels, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(out.length - 44, 40);
			for (let i = 0; i < keep; i++) {
				const from = i - late;
				// "voice": the first half (loud music in the test) is taken out, as a voice model takes out music.
				const sample = mode === "silent" || from < 0 || from >= count || (mode === "voice" && from < count / 2) ? 0 : Math.round(source.readInt16LE(data + 8 + from * 2) / 2);
				if (stereo) { out.writeInt16LE(sample, 44 + i * 4); out.writeInt16LE(sample, 46 + i * 4); }
				else out.writeInt16LE(sample, 44 + i * 2);
			}
			fs.writeFileSync(value("--out"), out);
		`);
		await fs.writeFile(path.join(root, "speech.wav"), wavOf(speech(4)));
	});
	afterAll(async () => {
		await fs.rm(model, { force: true });
	});
	const setting = (...mode: string[]) => `"${process.execPath}" "${model}" ${mode.join(" ")}`;
	const samplesOf = async (file: string) => {
		const bytes = await fs.readFile(file);
		const layout = wavLayout(new Uint8Array(bytes), bytes.length)!;
		return Array.from({ length: layout.dataBytes / 2 }, (_, i) => bytes.readInt16LE(layout.dataOffset + i * 2));
	};

	test("the model's sound is lined up with the range to the sample, whether it comes late or early", async () => {
		const input = await samplesOf(path.join(root, "speech.wav"));
		for (const late of [40, 333, -25]) {
			const result = await denoise({ name: `speech-${late}`, file: "speech.wav", strength: "ai" }, { setting: setting("ok", String(late)) });
			expect(result).toMatchObject({ strength: "ai", noise: null, delay: Math.round((late / RATE) * 1000) / 1000, duration: 4, denoised: `denoised/speech-${late}.wav` });
			const output = await samplesOf(path.join(root, result.denoised));
			expect(output).toHaveLength(input.length);
			// Sample for sample the model's (halved) sound, where it had one.
			const from = Math.max(0, -late);
			const to = input.length - Math.max(0, late);
			for (let i = from; i < to; i += 97) expect(output[i]).toBe(Math.round(input[i] / 2));
		}
	});

	test("the delay is measured where the model's sound is, not where music makes the range loudest", async () => {
		const voice = speech(4);
		const samples = Int16Array.from({ length: 8 * RATE }, (_, i) => {
			const tone = Math.sin((2 * Math.PI * 220 * i) / RATE);
			return i < 4 * RATE ? Math.round(tone * 12000) : Math.round(voice[i - 4 * RATE] / 2 + tone * 1000);
		});
		await fs.writeFile(path.join(root, "music.wav"), wavOf(samples));
		const result = await denoise({ name: "music", file: "music.wav", strength: "ai" }, { setting: setting("voice", "60") });
		expect(result).toMatchObject({ delay: Math.round((60 / RATE) * 1000) / 1000, duration: 8 });
	});

	test("a result that does not match the range is kept as it is; a short result, a failing command and a missing setting are refused", async () => {
		const silent = await denoise({ name: "silent", file: "speech.wav", strength: "ai" }, { setting: setting("silent") });
		expect(silent).toMatchObject({ delay: null, duration: 4 });
		await expect(denoise({ name: "short", file: "speech.wav", strength: "ai" }, { setting: setting("short") })).rejects.toThrow("wrote 2 s for 4 s of sound");
		await expect(denoise({ name: "none", file: "speech.wav", strength: "ai" }, { setting: setting("nothing") })).rejects.toThrow("without writing a WAV file to --out");
		await expect(denoise({ name: "fail", file: "speech.wav", strength: "ai" }, { setting: setting("fail") })).rejects.toThrow("model weights missing");
		await expect(denoise({ name: "unset", file: "speech.wav", strength: "ai" }, { setting: " " })).rejects.toThrow(DENOISE_AI_MISSING);
		await expect(denoise({ name: "sample", file: "speech.wav", strength: "ai", noiseStart: 0, noiseEnd: 1 }, { setting: setting("ok") })).rejects.toThrow("leave out --noise-start");
		// Nothing was kept from the refused runs.
		expect((await fs.readdir(path.join(root, "denoised"))).filter((name) => !name.startsWith("silent"))).toEqual([]);
	});

	test.skipIf(!Bun.which("ffmpeg"))("a result in another layout is turned into the range's before it is lined up", async () => {
		const result = await denoise({ name: "stereo", file: "speech.wav", strength: "ai" }, { setting: setting("stereo", "120"), ffmpeg: ["ffmpeg"] });
		expect(result).toMatchObject({ delay: 0.015, duration: 4 });
		const input = await samplesOf(path.join(root, "speech.wav"));
		const output = await samplesOf(path.join(root, result.denoised));
		expect(output).toHaveLength(input.length);
		for (let i = 0; i < input.length - 120; i += 97) expect(Math.abs(output[i] - Math.round(input[i] / 2))).toBeLessThanOrEqual(1);
	});
});
