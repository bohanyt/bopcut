import { beforeEach, expect, test } from "bun:test";
import { existsSync, promises as fs, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, POST } from "@/app/api/agent/[...slug]/route";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { vp9Args } from "@/retrieval/server";
import { resetH264Encoders } from "./h264-encoder";
import { convertLowPriority, EncodeStalled, encodeStallGuard, handleConvertCheck, handleVideoConvert } from "./video-convert-server";
import { ffmpegProgressReader, handleConvertProgress } from "./convert-progress";

const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://localhost/api/agent/video-convert", { method: "POST", body, headers });

beforeEach(() => resetH264Encoders());

/**
 * Stand-in tools: ffprobe answers `pixelFormat`, each alpha sample is `alpha` (one byte per pixel), FFmpeg lists
 * `encoders` (each encodes a test frame), the encode writes "converted".
 */
function tools({ pixelFormat, alpha = [255, 255], video = true, videoDuration, encoders = [], stream }: {
	pixelFormat: string;
	/** More that ffprobe says of the picture. */
	stream?: { codec_name?: string; field_order?: string };
	alpha?: number[];
	video?: boolean;
	videoDuration?: string;
	encoders?: string[];
}) {
	const calls: string[][] = [];
	let directory: string | undefined;
	const runner: Runner = async (command, args) => {
		if (args.includes("-encoders")) {
			return { stdout: [" V....D libx264              libx264 H.264 (codec h264)", ...encoders.map((name) => ` V....D ${name}           ${name} (codec h264)`)].join("\n"), stderr: "" };
		}
		if (args.at(-1) === "-") return { stdout: "", stderr: "" };
		calls.push([command, ...args]);
		const input = args.includes("-i") ? args[args.indexOf("-i") + 1] : args.at(-1)!;
		directory ??= path.dirname(input);
		if (/ffprobe/.test(command)) {
			return { stdout: JSON.stringify({ streams: video ? [{ pix_fmt: pixelFormat, duration: videoDuration, ...stream }] : [], format: { duration: "8.000000" } }), stderr: "" };
		}
		if (args.includes("format=rgba,alphaextract")) {
			writeFileSync(args.at(-1)!, Uint8Array.from(alpha));
			return { stdout: "", stderr: "" };
		}
		writeFileSync(args.at(-1)!, "converted");
		return { stdout: "", stderr: "" };
	};
	return { runner, calls, directory: () => directory };
}

test("a video with transparent pixels becomes VP9 WebM with alpha, every audio track kept, streamed back (#1605)", async () => {
	const fake = tools({ pixelFormat: "yuva444p", alpha: [255, 0] });
	const response = await handleVideoConvert(post("shq-bytes"), { runner: fake.runner, encodeRunner: () => fake.runner });
	expect(response.status).toBe(200);
	expect(response.headers.get("Content-Type")).toBe("video/webm");
	expect(response.headers.get("X-Bopencut-Video-Alpha")).toBe("1");
	expect(response.headers.get("X-File-Size")).toBe(String("converted".length));
	const encode = fake.calls.at(-1)!;
	expect(encode.join(" ")).toContain(vp9Args("import").join(" "));
	expect(encode.join(" ")).toContain("-row-mt 1 -tile-columns 2");
	expect(encode.join(" ")).toContain("-map 0:v:0 -map 0:a? ");
	expect(encode).toContain("libopus");
	// One sample frame was enough: its second pixel is transparent.
	expect(fake.calls.filter((call) => call.includes("format=rgba,alphaextract"))).toHaveLength(1);
	// A folder named for this server, so one a crash leaves is removed later (see convert-disk).
	expect(path.basename(fake.directory()!)).toMatch(new RegExp(`^convert-[a-f0-9-]{36}\\.[a-f0-9]{16}\\.${process.pid}$`));
	expect(path.dirname(fake.directory()!)).toBe(path.join(os.tmpdir(), "bopcut-convert"));
	expect(existsSync(fake.directory()!)).toBe(true);
	expect(await response.text()).toBe("converted");
	// The scratch folder goes once the file is sent.
	expect(existsSync(fake.directory()!)).toBe(false);
});

test("an alpha plane that is opaque in every sampled frame becomes H.264 MP4 with the configured encoder (#1605)", async () => {
	const original = process.env.BOPENCUT_VIDEO_ENCODER;
	process.env.BOPENCUT_VIDEO_ENCODER = "h264_nvenc";
	try {
		// The picture is 4 s; the sound runs on to 8 s.
		const fake = tools({ pixelFormat: "yuva444p12le", videoDuration: "4.000000", encoders: ["h264_nvenc"] });
		const response = await handleVideoConvert(post("prores-bytes"), { runner: fake.runner, encodeRunner: () => fake.runner });
		expect(response.headers.get("Content-Type")).toBe("video/mp4");
		expect(response.headers.get("X-Bopencut-Video-Alpha")).toBeNull();
		// The start, a quarter, half and three quarters of the picture's 4 s, not the file's 8 s.
		const samples = fake.calls.filter((call) => call.includes("format=rgba,alphaextract")).map((call) => call[call.indexOf("-ss") + 1]);
		expect(samples).toEqual(["0.000", "1.000", "2.000", "3.000"]);
		const encode = fake.calls.at(-1)!;
		expect(encode[encode.indexOf("-c:v") + 1]).toBe("h264_nvenc");
		expect(encode[encode.indexOf("-pix_fmt") + 1]).toBe("yuv420p");
		expect(encode[encode.indexOf("-c:a") + 1]).toBe("aac");
		expect(encode.at(-1)!.endsWith("out.mp4")).toBe(true);
		expect(await response.text()).toBe("converted");
	} finally {
		if (original === undefined) delete process.env.BOPENCUT_VIDEO_ENCODER;
		else process.env.BOPENCUT_VIDEO_ENCODER = original;
	}
});

test("a video without alpha becomes VP9 WebM when the browser cannot decode H.264 either; no frame is sampled (#1605)", async () => {
	const fake = tools({ pixelFormat: "yuv422p10le" });
	const response = await handleVideoConvert(post("dnxhd", { "X-Bopencut-Video-Target": "vp9" }), { runner: fake.runner, encodeRunner: () => fake.runner });
	expect(response.headers.get("Content-Type")).toBe("video/webm");
	expect(response.headers.get("X-Bopencut-Video-Alpha")).toBeNull();
	expect(fake.calls.some((call) => call.includes("format=rgba,alphaextract"))).toBe(false);
	const encode = fake.calls.at(-1)!;
	expect(encode[encode.indexOf("-c:v") + 1]).toBe("libvpx-vp9");
	expect(encode[encode.indexOf("-pix_fmt") + 1]).toBe("yuv420p");
	expect(encode.join(" ")).toContain("-row-mt 1 -tile-columns 2");
	await response.body?.cancel();
});

test.each([
	["a camcorder's MPG", { codec_name: "mpeg2video", field_order: "tt" }, true],
	["a tape, whose fields ffprobe does not mention", { codec_name: "dvvideo", field_order: "unknown" }, true],
	["a film", { codec_name: "mpeg2video", field_order: "progressive" }, false],
	["a screen recording", { codec_name: "wmv2" }, false],
] as const)("%s: interlaced frames are made whole, others are left alone", async (_, stream, interlaced) => {
	const fake = tools({ pixelFormat: "yuv420p", stream });
	const response = await handleVideoConvert(post("old"), { runner: fake.runner, encodeRunner: () => fake.runner });
	const encode = fake.calls.at(-1)!, filter = encode[encode.indexOf("-vf") + 1];
	// Before the picture is scaled, which would mix its lines.
	expect(filter).toBe(`${interlaced ? "bwdif=mode=send_frame:deint=interlaced," : ""}scale=trunc(iw/2)*2:trunc(ih/2)*2`);
	await response.text();
});

test("an empty file, a file without video, a file too large and a missing FFmpeg are refused with their reasons (#1605)", async () => {
	const fake = tools({ pixelFormat: "", video: false });
	expect(await (await handleVideoConvert(post(""), { runner: fake.runner, encodeRunner: () => fake.runner })).json()).toEqual({ error: "The file is empty" });
	const noVideo = await handleVideoConvert(post("wav"), { runner: fake.runner, encodeRunner: () => fake.runner });
	expect(noVideo.status).toBe(422);
	expect(await noVideo.json()).toEqual({ error: "The file has no video to convert" });
	const original = process.env.BOPENCUT_CONVERT_MAX_MB;
	process.env.BOPENCUT_CONVERT_MAX_MB = "1";
	try {
		const large = await handleVideoConvert(post(new Uint8Array(1024 * 1024 + 1)), { runner: fake.runner, encodeRunner: () => fake.runner });
		expect(large.status).toBe(413);
		expect(await large.json()).toEqual({ error: "Videos larger than 1 MB are not converted" });
	} finally {
		if (original === undefined) delete process.env.BOPENCUT_CONVERT_MAX_MB;
		else process.env.BOPENCUT_CONVERT_MAX_MB = original;
	}
	const missing: Runner = async () => {
		throw Object.assign(new Error("spawn ffprobe ENOENT"), { code: "ENOENT" });
	};
	const noTool = await handleVideoConvert(post("shq"), { runner: missing, encodeRunner: () => missing });
	expect(noTool.status).toBe(503);
	const failing: Runner = async () => {
		throw Object.assign(new Error("exit 1"), { stderr: "in: Invalid data found when processing input" });
	};
	const damaged = await handleVideoConvert(post("shq"), { runner: failing, encodeRunner: () => failing });
	expect(damaged.status).toBe(422);
	expect((await damaged.json()).error).toBe("The video could not be converted: ffprobe failed: in: Invalid data found when processing input");
	// The probes run, then the encode finds FFmpeg cannot do it: the setup's fault, said as such (#1607).
	for (const [stderr, exitCode, reason] of [
		["Unknown encoder 'libvpx-vp9'", 8, "FFmpeg on this computer has no VP9 (libvpx-vp9) encoder. Install an FFmpeg build that includes it, then import again."],
		["", 3221225781, "FFmpeg could not start on this computer (exit code 3221225781). Reinstall FFmpeg, or set BOPENCUT_FFMPEG to a working copy."],
	] as const) {
		const fake = tools({ pixelFormat: "yuva444p", alpha: [255, 0] });
		const broken: Runner = async () => {
			throw Object.assign(new Error(`tool exited with code ${exitCode}`), { stderr, exitCode });
		};
		const response = await handleVideoConvert(post("shq"), { runner: fake.runner, encodeRunner: () => broken });
		expect([response.status, (await response.json()).error]).toEqual([503, reason]);
	}
});

test("an upload that stalls is answered 408 before anything runs (#1608)", async () => {
	const fake = tools({ pixelFormat: "yuv420p" });
	let sent = false;
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (sent) return new Promise(() => {});
			sent = true;
			controller.enqueue(new TextEncoder().encode("shq"));
		},
	});
	const request = new Request("http://localhost/api/agent/video-convert", { method: "POST", body, duplex: "half" } as RequestInit);
	const response = await handleVideoConvert(request, { runner: fake.runner, encodeRunner: () => fake.runner, uploadIdleMs: 40 });
	expect([response.status, (await response.json()).error]).toEqual([408, "The upload stopped before it finished. Check the connection, then import the file again."]);
	expect(fake.calls).toEqual([]);
});

test("conversions run one at a time; one cancelled while it waits never starts (#1605)", async () => {
	let release!: () => void;
	const first = tools({ pixelFormat: "yuv420p" });
	const blocked: Runner = async (command, args, signal) => {
		await new Promise<void>((resolve) => { release = resolve; });
		return first.runner(command, args, signal);
	};
	const running = handleVideoConvert(post("a", { "X-Bopencut-Video-Target": "vp9" }), { runner: first.runner, encodeRunner: () => blocked });
	// The second starts once the first encodes, so it waits behind it.
	while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
	const second = tools({ pixelFormat: "yuv420p" });
	const controller = new AbortController();
	let probed!: () => void;
	const probes = new Promise<void>((resolve) => { probed = resolve; });
	const waiting = handleVideoConvert(new Request("http://localhost/api/agent/video-convert", { method: "POST", body: "b", signal: controller.signal }),
		{ runner: async (command, args, signal) => {
			const result = await second.runner(command, args, signal);
			probed();
			return result;
		}, encodeRunner: () => second.runner });
	try {
		await probes;
		await new Promise((resolve) => setTimeout(resolve, 20));
		controller.abort();
		await expect(waiting).rejects.toBeDefined();
	} finally {
		release();
	}
	const response = await running;
	expect(response.status).toBe(200);
	await response.body?.cancel();
	// Only the probe of the cancelled one ran, never its encode.
	expect(second.calls.some((call) => call.includes("-map"))).toBe(false);
});

test("the time limit counts the encode, not the wait for other conversions; an encode over it answers 504 (#1605)", async () => {
	const original = process.env.BOPENCUT_CONVERT_MAX_MINUTES;
	process.env.BOPENCUT_CONVERT_MAX_MINUTES = "0.02"; // 1.2 s
	try {
		const first = tools({ pixelFormat: "yuv420p" });
		const slow: Runner = async (command, args, signal) => {
			await new Promise((resolve) => setTimeout(resolve, 700));
			return first.runner(command, args, signal);
		};
		const queued = tools({ pixelFormat: "yuv420p" });
		const quick: Runner = async (command, args, signal) => {
			await new Promise((resolve) => setTimeout(resolve, 700));
			return queued.runner(command, args, signal);
		};
		// 0.7 s each: the second waits 0.7 s and encodes 0.7 s, over 1.2 s in all, but its encode is not.
		const [one, two] = await Promise.all([
			handleVideoConvert(post("a"), { runner: first.runner, encodeRunner: () => slow }),
			handleVideoConvert(post("b"), { runner: queued.runner, encodeRunner: () => quick }),
		]);
		expect([one.status, two.status]).toEqual([200, 200]);
		await Promise.all([one.body?.cancel(), two.body?.cancel()]);
		const stuck = tools({ pixelFormat: "yuv420p" });
		const hanging: Runner = (_command, _args, signal) => new Promise((_resolve, reject) => {
			signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
		});
		const late = await handleVideoConvert(post("c"), { runner: stuck.runner, encodeRunner: () => hanging });
		expect(late.status).toBe(504);
		expect(await late.json()).toEqual({ error: "The video was not converted within 0.02 minutes" });
	} finally {
		if (original === undefined) delete process.env.BOPENCUT_CONVERT_MAX_MINUTES;
		else process.env.BOPENCUT_CONVERT_MAX_MINUTES = original;
	}
}, 15_000);

test("a conversion with an id reports how far FFmpeg got to whoever listens, then done (#1627)", async () => {
	const fake = tools({ pixelFormat: "yuv420p" });
	const listening = handleConvertProgress(new Request("http://localhost/api/agent/video-convert?progress=convert-test-1"), { pingMs: 60_000 });
	const events = (async () => {
		const reader = listening.body!.getReader();
		let text = "";
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return text;
			text += new TextDecoder().decode(value);
		}
	})();
	let encodeArgs: string[] = [];
	const response = await handleVideoConvert(post("a", { "X-Bopencut-Convert-Id": "convert-test-1", "X-Bopencut-Video-Target": "vp9" }), {
		runner: fake.runner,
		encodeRunner: (onOutput) => async (command, args, signal) => {
			encodeArgs = args;
			// 4 of the 8 s written, in two pieces.
			onOutput("frame=240\nout_time_us=40");
			onOutput("00000\nprogress=continue\n");
			return fake.runner(command, args, signal);
		},
	});
	expect(response.status).toBe(200);
	await response.body?.cancel();
	expect(encodeArgs.join(" ")).toContain("-progress pipe:1 -nostats");
	const text = await events;
	expect(text).toContain('event: progress\ndata: {"stage":"converting","fraction":null,"secondsLeft":null}');
	expect(text).toContain('"fraction":0.5');
	expect(text).toEndWith("event: done\ndata: {}\n\n");
});

test("the route serves a conversion's progress stream", async () => {
	const controller = new AbortController();
	const response = await GET(new Request("http://localhost/api/agent/video-convert?progress=convert-route-1", { signal: controller.signal }), { params: Promise.resolve({ slug: ["video-convert"] }) });
	expect(response.headers.get("Content-Type")).toBe("text/event-stream");
	controller.abort();
	await response.body?.cancel();
});

test("the check before an upload says whether FFmpeg and ffprobe run, and asks found ones only once (#1633)", async () => {
	const check = (ffmpeg: string, runner: Runner, { ffprobe = "ffprobe-ok", timeoutMs }: { ffprobe?: string; timeoutMs?: number } = {}) =>
		handleConvertCheck(new Request("http://localhost/api/agent/video-convert"), { runner, env: { BOPENCUT_FFMPEG: ffmpeg, BOPENCUT_FFPROBE: ffprobe }, timeoutMs });
	const calls: string[][] = [];
	const runner: Runner = async (command, args, signal) => {
		calls.push([command, ...args]);
		if (command.endsWith("-missing")) throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" });
		if (command.endsWith("-broken")) throw Object.assign(new Error("exit 1"), { stderr: "error while loading shared libraries" });
		if (command.endsWith("-silent")) throw Object.assign(new Error("tool exited with code 3221225781"), { stderr: "", exitCode: 3221225781 });
		if (command.endsWith("-slow")) await new Promise((resolve) => signal?.addEventListener("abort", resolve));
		return { stdout: `${command} version 9.0`, stderr: "" };
	};
	const answer = async (response: Response) => [response.status, await response.json()];
	expect(await answer(await check("ffmpeg-missing", runner))).toEqual([503, { error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." }]);
	expect(await answer(await check("ffmpeg-ok", runner, { ffprobe: "ffprobe-missing" }))).toEqual([503, { error: "ffprobe was not found. Install it or set BOPENCUT_FFMPEG." }]);
	expect(await answer(await check("ffmpeg-broken", runner))).toEqual([503, { error: "ffmpeg failed: error while loading shared libraries" }]);
	expect(await answer(await check("ffmpeg-silent", runner))).toEqual([503, { error: "FFmpeg could not start on this computer (exit code 3221225781). Reinstall FFmpeg, or set BOPENCUT_FFMPEG to a working copy." }]);
	// Too slow to answer is not missing: the conversion is tried, and the check asks again next time.
	calls.length = 0;
	expect(await answer(await check("ffmpeg-slow", runner, { timeoutMs: 30 }))).toEqual([200, { ok: true }]);
	expect(await answer(await check("ffmpeg-slow", runner, { timeoutMs: 30 }))).toEqual([200, { ok: true }]);
	expect(calls.filter(([command]) => command === "ffmpeg-slow")).toHaveLength(2);
	calls.length = 0;
	expect((await check("ffmpeg-found", runner)).status).toBe(200);
	expect((await check("ffmpeg-found", runner)).status).toBe(200);
	expect(calls).toEqual([["ffmpeg-found", "-hide_banner", "-version"], ["ffprobe-ok", "-hide_banner", "-version"]]);
});

test("the route answers the check for FFmpeg without a progress id (#1633)", async () => {
	const response = await GET(new Request("http://localhost/api/agent/video-convert"), { params: Promise.resolve({ slug: ["video-convert"] }) });
	// This computer may or may not have FFmpeg: either way the answer is the check's, not the progress stream's.
	expect([200, 503]).toContain(response.status);
	expect(response.headers.get("Content-Type")).toContain("application/json");
});

test("a video too large for the free disk space is refused before it is sent; one that fills the disk is said as such (#1609)", async () => {
	const MIB = 1024 * 1024;
	const scratchRoot = path.join(os.tmpdir(), `convert-scratch-test-${process.pid}-${Date.now()}`);
	const fake = tools({ pixelFormat: "yuv422p" });
	// Five GB declared, three free.
	const refused = await handleVideoConvert(post("shq-bytes", { "content-length": String(5000 * MIB) }), {
		runner: fake.runner, encodeRunner: () => fake.runner, scratchRoot, measure: async () => ({ drive: "C", free: 3000 * MIB }),
	});
	expect(refused.status).toBe(507);
	expect((await refused.json()).error).toBe("Not enough free disk space to convert this file: 7048 MB needed, 3000 MB free. Free some space, then import again.");
	expect(fake.calls).toEqual([]);
	expect(existsSync(scratchRoot)).toBe(false);

	const filling: Runner = async (command, args) => {
		if (args.includes("-progress")) throw Object.assign(new Error("exit 1"), { stderr: "av_interleaved_write_frame(): No space left on device", exitCode: 1 });
		return fake.runner(command, args);
	};
	try {
		const filled = await handleVideoConvert(post("shq-bytes"), { runner: filling, encodeRunner: () => filling, scratchRoot, measure: async () => null });
		expect(filled.status).toBe(507);
		expect((await filled.json()).error).toBe("The disk filled up while the file was converted. Free some space, then import again.");
		expect(await fs.readdir(scratchRoot)).toEqual([]);
	} finally {
		await fs.rm(scratchRoot, { recursive: true, force: true });
	}
});

test("without a setting, a video without alpha converts on the GPU's H.264 encoder; one it fails on falls back to libx264 (#1612)", async () => {
	const original = process.env.BOPENCUT_VIDEO_ENCODER;
	delete process.env.BOPENCUT_VIDEO_ENCODER;
	try {
		const fast = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		const gpu = await handleVideoConvert(post("prores"), { runner: fast.runner, encodeRunner: () => fast.runner });
		expect(gpu.status).toBe(200);
		expect(await gpu.text()).toBe("converted");
		const encode = fast.calls.at(-1)!;
		expect(encode[encode.indexOf("-c:v") + 1]).toBe("h264_nvenc");
		expect(encode[encode.indexOf("-pix_fmt") + 1]).toBe("yuv420p");

		// The GPU's encoder fails on this file: libx264 converts it, from a fresh output.
		const fake = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		const partLeft: boolean[] = [];
		const failing: Runner = async (command, args, signal) => {
			if (args.includes("h264_nvenc") && args.includes("-progress")) {
				writeFileSync(args.at(-1)!, "half");
				throw Object.assign(new Error("exit 1"), { stderr: "OpenEncodeSessionEx failed: out of memory (10)", exitCode: 1 });
			}
			if (args.includes("-progress")) partLeft.push(existsSync(args.at(-1)!));
			return fake.runner(command, args, signal);
		};
		const fallback = await handleVideoConvert(post("prores"), { runner: fake.runner, encodeRunner: () => failing });
		expect(fallback.status).toBe(200);
		expect(await fallback.text()).toBe("converted");
		const encoded = fake.calls.filter((call) => call.includes("-progress")).map((call) => call[call.indexOf("-c:v") + 1]);
		expect(encoded).toEqual(["libx264"]);
		// The GPU's half-written output was gone before libx264 started.
		expect(partLeft).toEqual([false]);

		// For a while, the next file goes straight to libx264.
		const next = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		const after = await handleVideoConvert(post("prores"), { runner: next.runner, encodeRunner: () => next.runner });
		await after.body?.cancel();
		expect(next.calls.at(-1)![next.calls.at(-1)!.indexOf("-c:v") + 1]).toBe("libx264");

		// A file no encoder can read does not turn the GPU off: no second encode, and NVENC stays the choice.
		resetH264Encoders();
		const damaged = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		const unreadable: Runner = async (command, args, signal) => {
			if (args.includes("-progress")) {
				damaged.calls.push([command, ...args]);
				throw Object.assign(new Error("exit 1"), { stderr: "Error while decoding stream #0:0: Invalid data found when processing input", exitCode: 1 });
			}
			return damaged.runner(command, args, signal);
		};
		const refused = await handleVideoConvert(post("prores"), { runner: damaged.runner, encodeRunner: () => unreadable });
		expect(refused.status).toBe(422);
		expect(damaged.calls.filter((call) => call.includes("-progress"))).toHaveLength(1);
		const again = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		await (await handleVideoConvert(post("prores"), { runner: again.runner, encodeRunner: () => again.runner })).body?.cancel();
		expect(again.calls.at(-1)![again.calls.at(-1)!.indexOf("-c:v") + 1]).toBe("h264_nvenc");

		// A setting of libx264 keeps the processor only; a transparent video stays VP9 whatever the GPU has.
		resetH264Encoders();
		process.env.BOPENCUT_VIDEO_ENCODER = "libx264";
		const cpu = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		await (await handleVideoConvert(post("prores"), { runner: cpu.runner, encodeRunner: () => cpu.runner })).body?.cancel();
		expect(cpu.calls.at(-1)![cpu.calls.at(-1)!.indexOf("-c:v") + 1]).toBe("libx264");
		delete process.env.BOPENCUT_VIDEO_ENCODER;
		const clear = tools({ pixelFormat: "yuva444p", alpha: [0, 255], encoders: ["h264_nvenc"] });
		await (await handleVideoConvert(post("shq"), { runner: clear.runner, encodeRunner: () => clear.runner })).body?.cancel();
		expect(clear.calls.at(-1)!.join(" ")).toContain(vp9Args("import").join(" "));
	} finally {
		if (original === undefined) delete process.env.BOPENCUT_VIDEO_ENCODER;
		else process.env.BOPENCUT_VIDEO_ENCODER = original;
	}
});

test("the route sends a conversion to the converter", async () => {
	const response = await POST(post(""), { params: Promise.resolve({ slug: ["video-convert"] }) });
	expect(response.status).toBe(400);
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("ffmpeg itself turns a transparent QuickTime Animation file with sound into VP9 WebM that keeps alpha and sound (#1605)", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "oc-convert-test-"));
	try {
		const source = path.join(root, "source.mov");
		// A 64x36 clear frame with an opaque 16x16 square in the middle, and a sine tone.
		await runProcess("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=black@0:s=64x36:r=30:d=1,format=rgba[bg];color=c=red:s=16x16:r=30:d=1,format=rgba[fg];[bg][fg]overlay=24:10:format=auto",
			"-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "qtrle", "-pix_fmt", "argb", "-c:a", "pcm_s16le", "-shortest", "-y", source]);
		const said: string[] = [];
		const response = await handleVideoConvert(post(await fs.readFile(source)), {
			encodeRunner: (onOutput) => (command, args, signal, filesRoot) => runProcess(command, args, signal, filesRoot, { onStdout: (text) => {
				said.push(text);
				onOutput(text);
			} }),
		});
		// FFmpeg's progress came while it encoded.
		expect(said.join("")).toContain("progress=end");
		expect(response.status).toBe(200);
		expect(response.headers.get("X-Bopencut-Video-Alpha")).toBe("1");
		const converted = path.join(root, "converted.webm");
		await fs.writeFile(converted, new Uint8Array(await response.arrayBuffer()));
		const { stdout } = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name:stream_tags=alpha_mode", "-of", "csv=p=0", converted]);
		expect(stdout.trim().split(/\r?\n/).sort()).toEqual(["opus", "vp9,1"]);
		const alpha = path.join(root, "alpha.gray");
		await runProcess("ffmpeg", ["-v", "error", "-c:v", "libvpx-vp9", "-i", converted, "-frames:v", "1", "-vf", "alphaextract", "-f", "rawvideo", "-pix_fmt", "gray", "-y", alpha]);
		const plane = await fs.readFile(alpha);
		// VP9 codes alpha lossily: clear stays near 0, the square near 255.
		expect(plane[0]).toBeLessThan(8);
		expect(plane[18 * 64 + 32]).toBeGreaterThan(247);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

test("conversions run at low priority unless BOPENCUT_CONVERT_NORMAL_PRIORITY is 1 (#1613)", () => {
	expect(convertLowPriority({})).toBe(true);
	expect(convertLowPriority({ BOPENCUT_CONVERT_NORMAL_PRIORITY: "0" })).toBe(true);
	expect(convertLowPriority({ BOPENCUT_CONVERT_NORMAL_PRIORITY: " 1 " })).toBe(false);
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A run that says `reports` (seconds written, each `everyMs` apart), then ends after `thenMs` or, without it, once it is stopped. */
function reporting(guard: { advanced(seconds: number): void }, reports: number[], { everyMs = 10, thenMs }: { everyMs?: number; thenMs?: number } = {}): Runner {
	return (_command, _args, signal) => new Promise((resolve, reject) => {
		signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
		void (async () => {
			for (const seconds of reports) {
				guard.advanced(seconds);
				await wait(everyMs);
			}
			if (thenMs !== undefined) {
				await wait(thenMs);
				resolve({ stdout: "", stderr: "" });
			}
		})();
	});
}

test("an encode whose written time stops growing is stopped; a slow one, one finishing its file and one not yet reporting are not (#1614)", async () => {
	const guard = encodeStallGuard({ duration: 8, stallMs: 300, checkMs: 10 });
	// Reports 1 s, then the same 1 s (newer FFmpeg keeps reporting while stuck), then nothing.
	const stopped = await guard.wrap(reporting(guard, [1, 1, 1]))("ffmpeg", [], new AbortController().signal).catch((error: unknown) => error);
	expect(stopped).toBeInstanceOf(EncodeStalled);
	expect((stopped as Error).message).toBe("FFmpeg wrote nothing new for 1 minute, so it was stopped");
	// Slow but moving: 0.1 s written every 60 ms, over twice the stall time in all.
	await guard.wrap(reporting(guard, Array.from({ length: 12 }, (_, i) => (i + 1) / 10), { everyMs: 60, thenMs: 0 }))("ffmpeg", []);
	// At 99% of the 8 s FFmpeg finishes the file without writing more video: not a stall.
	await guard.wrap(reporting(guard, [7.95], { thenMs: 600 }))("ffmpeg", []);
	// Each run starts unwatched: the last report of the run before is long past, but this one has not reported yet.
	await guard.wrap(reporting(guard, [2], { thenMs: 0 }))("ffmpeg", []);
	await wait(400);
	await guard.wrap(reporting(guard, [], { thenMs: 600 }))("ffmpeg", []);
});

test("an encode that reports but writes no first frame is stopped too, from its reports (#1614)", async () => {
	const guard = encodeStallGuard({ duration: 8, stallMs: 300, checkMs: 10 });
	const read = ffmpegProgressReader(guard.advanced, guard.reported);
	const noFrame: Runner = (_command, _args, signal) => new Promise((_resolve, reject) => {
		const reports = setInterval(() => read("frame=0\nout_time_us=N/A\nprogress=continue\n"), 20);
		signal?.addEventListener("abort", () => {
			clearInterval(reports);
			reject(new Error("stopped"));
		}, { once: true });
	});
	expect(await guard.wrap(noFrame)("ffmpeg", []).catch((error: unknown) => error)).toBeInstanceOf(EncodeStalled);
});

test("a stall stopped from outside, or the computer sleeping, is not reported as a stall (#1614)", async () => {
	// Stopped by the caller while the stall stops it too: the caller's reason.
	const guard = encodeStallGuard({ duration: 8, stallMs: 100, checkMs: 10 });
	let sawStop = () => {};
	const stopping = new Promise<void>((resolve) => { sawStop = resolve; });
	const slowToStop: Runner = (_command, _args, signal) => new Promise((_resolve, reject) => {
		guard.advanced(1);
		signal?.addEventListener("abort", () => {
			sawStop();
			setTimeout(() => reject(new Error("stopped")), 50);
		}, { once: true });
	});
	const outside = new AbortController();
	const result = guard.wrap(slowToStop)("ffmpeg", [], outside.signal).catch((error: unknown) => error);
	await stopping;
	outside.abort();
	expect(await result).not.toBeInstanceOf(EncodeStalled);

	// Ten seconds asleep between two checks: FFmpeg slept too, so that time is not counted.
	let slept = 0;
	const sleeper = encodeStallGuard({ duration: 8, stallMs: 300, checkMs: 10, now: () => Date.now() + slept });
	const asleep: Runner = async (_command, _args, signal) => {
		sleeper.advanced(1);
		await wait(50);
		slept += 10_000;
		await wait(50);
		sleeper.advanced(2);
		await wait(50);
		signal?.throwIfAborted();
		return { stdout: "", stderr: "" };
	};
	await sleeper.wrap(asleep)("ffmpeg", []);
});

test("a GPU encoder that stalls gives way to libx264; a stalled VP9 encode is answered 422 with the reason (#1614)", async () => {
	const original = process.env.BOPENCUT_VIDEO_ENCODER;
	delete process.env.BOPENCUT_VIDEO_ENCODER;
	try {
		const fake = tools({ pixelFormat: "yuv422p10le", encoders: ["h264_nvenc"] });
		const encodeRunner = (onOutput: (text: string) => void): Runner => (command, args, signal) => {
			if (!args.includes("h264_nvenc") || !args.includes("-progress")) return fake.runner(command, args, signal);
			onOutput("out_time_us=1000000\nprogress=continue\n");
			return new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
		};
		const fallback = await handleVideoConvert(post("prores"), { runner: fake.runner, encodeRunner, stallMs: 80 });
		expect(fallback.status).toBe(200);
		expect(await fallback.text()).toBe("converted");
		expect(fake.calls.filter((call) => call.includes("-progress")).map((call) => call[call.indexOf("-c:v") + 1])).toEqual(["libx264"]);

		const clear = tools({ pixelFormat: "yuva444p", alpha: [0, 255] });
		const hanging = (onOutput: (text: string) => void): Runner => (command, args, signal) => {
			if (!args.includes("-progress")) return clear.runner(command, args, signal);
			onOutput("out_time_us=2000000\nprogress=continue\n");
			return new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
		};
		const refused = await handleVideoConvert(post("shq"), { runner: clear.runner, encodeRunner: hanging, stallMs: 80 });
		expect(refused.status).toBe(422);
		expect(await refused.json()).toEqual({ error: "The video could not be converted: FFmpeg wrote nothing new for 1 minute, so it was stopped" });
	} finally {
		resetH264Encoders();
		if (original === undefined) delete process.env.BOPENCUT_VIDEO_ENCODER;
		else process.env.BOPENCUT_VIDEO_ENCODER = original;
	}
});
