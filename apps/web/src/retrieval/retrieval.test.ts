import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type Probe, type Runner, downloadArgs, encoderArgs, fetchFrame, fetchProgressReader, fetchSection, formatSelector, handleRetrieve, splitCommand, toolsFromEnv, vp9Args } from "./server";
import { type FetchProgress, handleConvertProgress } from "@/media/convert-progress";
import { formatTime, linkAt, normalizeFrameRequest, normalizeSectionRequest, parseTime, timeFromUrl } from "./time";
import { assertPublicUrl, fetchPublic, isPrivateAddress, pinnedFetch, publicLookup } from "./net";
import http from "node:http";
import type { lookup } from "node:dns/promises";
import { commandFromSetting, isPlaylistOnly, runTool } from "./server";
import { RetrievalError, ToolCannotRun } from "./server-errors";

/** Tests below fetch nothing real; skip the DNS check for their example links. */
const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1" };

describe("time parsing", () => {
	test("accepts seconds, clock and unit forms", () => {
		expect(parseTime("90")).toBe(90);
		expect(parseTime("90.5")).toBe(90.5);
		expect(parseTime("1:30")).toBe(90);
		expect(parseTime("01:02:03.25")).toBe(3723.25);
		expect(parseTime("1h2m3s")).toBe(3723);
		expect(parseTime("2m")).toBe(120);
		expect(parseTime("45s")).toBe(45);
		expect(parseTime("90:00")).toBe(5400);
		expect(parseTime(12)).toBe(12);
	});
	test("rejects invalid times", () => {
		for (const bad of ["", "abc", "1:75", "1:60:00", "-3", "1::2", "h"]) expect(Number.isNaN(parseTime(bad))).toBe(true);
		expect(Number.isNaN(parseTime(-1))).toBe(true);
		expect(Number.isNaN(parseTime(Number.POSITIVE_INFINITY))).toBe(true);
	});
	test("formats labels", () => {
		expect(formatTime(5)).toBe("0:05");
		expect(formatTime(65)).toBe("1:05");
		expect(formatTime(3723.25)).toBe("1:02:03.3");
		expect(formatTime(59.96)).toBe("1:00");
	});
	test("reads start times from links", () => {
		expect(timeFromUrl("https://www.youtube.com/watch?v=abc&t=754s")).toBe(754);
		expect(timeFromUrl("https://youtu.be/abc?t=1h2m")).toBe(3720);
		expect(timeFromUrl("https://example.com/v.mp4#t=12.5")).toBe(12.5);
		expect(timeFromUrl("https://example.com/watch?v=abc")).toBeUndefined();
		expect(timeFromUrl("not a url")).toBeUndefined();
	});
	test("builds a page link at the start time where the site supports it", () => {
		expect(linkAt("https://www.youtube.com/watch?v=abc", 75.9)).toBe("https://www.youtube.com/watch?v=abc&t=75s");
		expect(linkAt("https://www.youtube.com/watch?v=abc&t=10s", 20)).toBe("https://www.youtube.com/watch?v=abc&t=20s");
		expect(linkAt("https://example.com/v", 20)).toBe("https://example.com/v");
	});
});

describe("request validation", () => {
	test("section: start from the link, end from duration", () => {
		const r = normalizeSectionRequest({ url: "https://www.youtube.com/watch?v=abc&t=100", duration: "20" }, 1800);
		expect(r).toEqual({ ok: true, value: { url: "https://www.youtube.com/watch?v=abc&t=100", start: 100, end: 120 } });
	});
	test("section: explicit times, height and audioOnly", () => {
		const r = normalizeSectionRequest({ url: "https://example.com/v", start: "1:00", end: "1:10.5", height: 720, audioOnly: true }, 1800);
		expect(r).toEqual({ ok: true, value: { url: "https://example.com/v", start: 60, end: 70.5, height: 720, audioOnly: true } });
	});
	test("section: refuses bad links, missing or reversed times and whole videos", () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ url: "file:///etc/passwd", start: 0, end: 1 }, "url"],
			[{ url: "-o x", start: 0, end: 1 }, "url"],
			[{ url: "https://example.com/v", end: 10 }, "start is required"],
			[{ url: "https://example.com/v", start: 10 }, "end or duration"],
			[{ url: "https://example.com/v", start: 10, end: 5 }, "after start"],
			[{ url: "https://example.com/v", start: "x", end: 5 }, "start is not"],
			[{ url: "https://example.com/v", start: 0, end: 4000 }, "limit"],
			[{ url: "https://example.com/v", start: 0, end: 5, height: 99 }, "height"],
			[{ url: "https://example.com/v", start: 0, end: 5, audioOnly: "yes" }, "audioOnly"],
		];
		for (const [input, message] of cases) {
			const r = normalizeSectionRequest(input, 1800);
			expect(r.ok).toBe(false);
			if (!r.ok) expect(r.error).toContain(message);
		}
	});
	test("frame: time from the link or explicit", () => {
		expect(normalizeFrameRequest({ url: "https://youtu.be/abc?t=30" })).toEqual({ ok: true, value: { url: "https://youtu.be/abc?t=30", time: 30 } });
		expect(normalizeFrameRequest({ url: "https://example.com/v", time: "0:05", width: 640 })).toEqual({ ok: true, value: { url: "https://example.com/v", time: 5, width: 640 } });
		expect(normalizeFrameRequest({ url: "https://example.com/v" }).ok).toBe(false);
	});
});

describe("tools", () => {
	test("commands from the environment, with quoted paths", () => {
		const tools = toolsFromEnv({ BOPENCUT_YTDLP: "python -m yt_dlp", BOPENCUT_FFMPEG: '"/opt/my tools/ffmpeg"', BOPENCUT_VIDEO_ENCODER: "h264_nvenc", BOPENCUT_YTDLP_COOKIES_FROM_BROWSER: "firefox", BOPENCUT_RETRIEVE_MAX_SECONDS: "600" });
		expect(tools.ytdlp).toEqual(["python", "-m", "yt_dlp"]);
		expect(tools.ffmpeg).toEqual(["/opt/my tools/ffmpeg"]);
		expect(tools.cookiesFromBrowser).toBe("firefox");
		expect(tools.maxSectionSeconds).toBe(600);
		expect(toolsFromEnv({})).toMatchObject({ ytdlp: ["yt-dlp"], ffmpeg: ["ffmpeg"], videoEncoder: "libx264", defaultHeight: 1080, maxSectionSeconds: 1800 });
		expect(splitCommand("a 'b c' d")).toEqual(["a", "b c", "d"]);
	});
	test("an FFmpeg that cannot start or lacks an encoder is the setup's fault; its complaints about a file are not (#1607)", async () => {
		const failing = (stderr: string, exitCode: number | null = 1): Runner => async () => {
			throw Object.assign(new Error(`tool exited with code ${exitCode}`), { stderr, exitCode });
		};
		const caught = (runner: Runner, label = "ffmpeg") => runTool(runner, ["ffmpeg"], ["-i", "in"], label).then(() => null, (error: unknown) => error as Error);
		// A missing DLL: the copy exits at once without a word.
		const noStart = await caught(failing("", 3221225781));
		expect([noStart instanceof ToolCannotRun, noStart?.message]).toEqual([true, "FFmpeg could not start on this computer (exit code 3221225781). Reinstall FFmpeg, or set BOPENCUT_FFMPEG to a working copy."]);
		// Linux: the loader says why, with the exit code a missing program gets.
		const probe = await caught(failing("ffprobe: error while loading shared libraries: libavdevice.so.61: cannot open shared object file", 127), "ffprobe");
		expect([probe instanceof ToolCannotRun, probe?.message]).toEqual([true, "FFprobe could not start on this computer (exit code 127). Reinstall FFmpeg, or set BOPENCUT_FFPROBE to a working copy."]);
		const noVp9 = await caught(failing("Unknown encoder 'libvpx-vp9'\n"));
		expect([noVp9 instanceof ToolCannotRun, noVp9?.message]).toEqual([true, "FFmpeg on this computer has no VP9 (libvpx-vp9) encoder. Install an FFmpeg build that includes it, then import again."]);
		const other = await caught(failing("Unknown encoder 'h264_nvenc'"));
		expect(other?.message).toBe("FFmpeg on this computer has no h264_nvenc encoder. Install an FFmpeg build that includes it, then import again.");
		// FFmpeg's word about the input stays a failure with that file.
		const damaged = await caught(failing("in: Invalid data found when processing input"));
		expect([damaged instanceof RetrievalError, damaged instanceof ToolCannotRun, damaged?.message]).toEqual([true, false, "ffmpeg failed: in: Invalid data found when processing input"]);
		// Killed or crashed while it ran (the supervisor gives a killed tool exit code 1; a crash on Windows is
		// 0xC0000005): silent too, but not a broken setup. Nor is another tool's silent exit.
		for (const exitCode of [1, 137, 3221225477, null]) {
			const stopped = await caught(failing("", exitCode));
			expect([stopped instanceof ToolCannotRun, stopped?.message]).toEqual([false, `ffmpeg failed: tool exited with code ${exitCode}`]);
		}
		expect((await caught(failing("", 3221225781), "yt-dlp")) instanceof ToolCannotRun).toBe(false);
		// A missing program is still "not found".
		const missing = await caught(async () => { throw Object.assign(new Error("tool exited with code 127"), { stderr: "", exitCode: 127, code: "ENOENT" }); });
		expect([missing instanceof ToolCannotRun, missing?.message]).toEqual([false, "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG."]);
	});
	test("encoder settings", () => {
		expect(encoderArgs("libx264")).toContain("-crf");
		expect(encoderArgs("h264_nvenc")).toEqual(["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "21"]);
		expect(encoderArgs("h264_qsv")).toEqual(["-c:v", "h264_qsv", "-b:v", "12M"]);
	});
	test("VP9 settings thread by rows and tiles for every purpose, and BOPENCUT_VP9_CPU_USED sets the speed (#1611)", () => {
		const at = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
		for (const purpose of ["import", "gif", "cutout"] as const) {
			const args = vp9Args(purpose, { env: {} });
			expect(args.join(" ")).toContain("-row-mt 1 -tile-columns 2");
			expect(at(args, "-c:v")).toBe("libvpx-vp9");
			expect(at(args, "-pix_fmt")).toBe("yuva420p");
			expect(at(vp9Args(purpose, { alpha: false, env: {} }), "-pix_fmt")).toBe("yuv420p");
		}
		expect([at(vp9Args("import", { env: {} }), "-deadline"), at(vp9Args("import", { env: {} }), "-cpu-used")]).toEqual(["realtime", "8"]);
		expect(at(vp9Args("gif", { env: {} }), "-crf")).toBe("18");
		expect(at(vp9Args("cutout", { env: { BOPENCUT_VP9_CPU_USED: " 2 " } }), "-cpu-used")).toBe("2");
		expect(at(vp9Args("gif", { env: { BOPENCUT_VP9_CPU_USED: "0" } }), "-cpu-used")).toBe("0");
		for (const ignored of ["", "9", "-1", "2.5", "fast"]) {
			expect(at(vp9Args("gif", { env: { BOPENCUT_VP9_CPU_USED: ignored } }), "-cpu-used")).toBe("4");
		}
	});
});

describe("yt-dlp arguments", () => {
	const tools = { ...toolsFromEnv({}), ffmpeg: ["/opt/ffmpeg/bin/ffmpeg"], videoEncoder: "h264_nvenc", cookiesFromBrowser: "firefox" };
	const url = "https://example.com/v";
	const output = "out/section.%(ext)s";
	const common = ["--no-playlist", "--playlist-items", "1", "--no-warnings", "--no-progress", "--no-simulate", "-O", "%()j", "--force-overwrites", "--match-filter", "!is_live"];
	const videoFormat = "bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b";
	const target = ["-o", output, "--", url];
	test("video keeps the existing format choice, encoding, cut and browser cookie arguments", () => {
		expect(formatSelector(1080)).toBe(videoFormat);
		expect(downloadArgs({ url, start: 10, end: 30.5, height: 1080, tools, output })).toEqual([
			...common, "--cookies-from-browser", "firefox", "--ffmpeg-location", "/opt/ffmpeg/bin/ffmpeg",
			"-f", videoFormat, "--download-sections", "*10.000-30.500", "--force-keyframes-at-cuts",
			"--downloader-args", "ffmpeg_o:-c:v h264_nvenc -preset p5 -cq 21 -pix_fmt yuv420p -c:a aac -b:a 192k -f mp4 -progress pipe:2 -nostats",
			"--merge-output-format", "mp4", ...target,
		]);
	});
	test("audio keeps the existing section download and m4a extraction arguments", () => {
		expect(downloadArgs({ url, start: 1, end: 2, height: 1080, audioOnly: true, tools: { ...tools, ffmpeg: ["ffmpeg"], cookiesFromBrowser: undefined }, output })).toEqual([
			...common, "-f", "ba[ext=m4a]/ba/b", "--download-sections", "*1.000-2.000", "-x", "--audio-format", "m4a",
			"--downloader-args", "ffmpeg_o:-progress pipe:2 -nostats", ...target,
		]);
	});
});

describe("fetching", () => {
	let root: string;
	let calls: { command: string; args: string[] }[];
	const info: Probe = { title: "Long stream", uploader: "Someone", id: "abc", extractor_key: "Youtube", webpage_url: "https://www.youtube.com/watch?v=abc" };
	const fake = (printed: Probe | null): Runner => async (command, args) => {
		calls.push({ command, args });
		const output = args[args.indexOf("-o") + 1];
		if (args.includes("--download-sections")) {
			if (printed && !printed.is_live) await fs.writeFile(output.replace("%(ext)s", args.includes("-x") ? "m4a" : "mp4"), "media");
			return { stdout: printed ? JSON.stringify(printed) : "", stderr: "" };
		}
		await fs.writeFile(args.at(-1) as string, "jpeg");
		return { stdout: "", stderr: "" };
	};
	const runner = fake(info);
	const tools = { ...toolsFromEnv({}), ytdlp: ["python", "-m", "yt_dlp"], cookiesFromBrowser: "firefox" };

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "retrieve-test-"));
		calls = [];
	});
	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	test("job scratch stays inside the cache folder, so only that folder has to be writable", async () => {
		const outputs: string[] = [];
		const recording: Runner = (command, args, ...rest) => {
			outputs.push(args.includes("-o") ? args[args.indexOf("-o") + 1] : args.at(-1) as string);
			return runner(command, args, ...rest);
		};
		await fetchSection({ url: "https://www.youtube.com/watch?v=abc", start: 754, end: 774 }, { filesRoot: root, tools, runner: recording, env: LAN });
		await fetchFrame({ url: "https://www.youtube.com/watch?v=abc", time: 5 }, { filesRoot: root, tools, runner: recording, env: LAN });
		expect(outputs.length).toBeGreaterThan(2);
		for (const output of outputs) expect(path.relative(path.join(root, "retrieved"), output).startsWith("..")).toBe(false);
		// Nothing is written directly under the files root: it may be read-only while its cache folder is not.
		expect((await fs.readdir(root)).filter((name) => name.startsWith("."))).toEqual([]);
	});

	test("a section is fetched once, saved with its source, and served from the cache after", async () => {
		const first = await fetchSection({ url: "https://www.youtube.com/watch?v=abc", start: 754, end: 774 }, { filesRoot: root, tools, runner, env: LAN });
		expect(first.cached).toBe(false);
		expect(first.type).toBe("video");
		expect(first.path).toMatch(/^retrieved\/[0-9a-f]{16}\.asset\/[0-9a-f]{16}\.mp4$/);
		expect(first.name).toBe("Long stream 12:34-12:54");
		expect(first.source).toMatchObject({ link: "https://www.youtube.com/watch?v=abc&t=754s", title: "Long stream", uploader: "Someone", start: 754, end: 774 });
		expect(await fs.readFile(path.join(root, first.path), "utf8")).toBe("media");
		const call = calls[0];
		expect(call.command).toBe("python");
		expect(call.args.slice(0, 2)).toEqual(["-m", "yt_dlp"]);
		expect(call.args).not.toContain("--ignore-config");
		expect(call.args).toContain("--no-write-info-json");
		expect(call.args).toContain("--cookies-from-browser");
		expect(call.args).toContain("*754.000-774.000");
		expect(call.args.slice(-2)).toEqual(["--", "https://www.youtube.com/watch?v=abc"]);
		const left = await fs.readdir(path.join(root, "retrieved"));
		expect(left.some((f) => f.includes(".part"))).toBe(false);

		const second = await fetchSection({ url: "https://www.youtube.com/watch?v=abc", start: 754, end: 774 }, { filesRoot: root, tools, runner, env: LAN });
		expect(second.cached).toBe(true);
		expect(second.path).toBe(first.path);
		expect(calls).toHaveLength(1);
	});

	test("concurrent identical requests share one fetch", async () => {
		const request = { url: "https://example.com/v", start: 0, end: 3 };
		const [a, b] = await Promise.all([fetchSection(request, { filesRoot: root, tools, runner, env: LAN }), fetchSection(request, { filesRoot: root, tools, runner, env: LAN })]);
		expect(a.path).toBe(b.path);
		expect(calls).toHaveLength(1);
	});

	test("two roots never share an in-flight section", async () => {
		const request = { url: "https://example.com/v", start: 0, end: 3 };
		const other = path.join(root, "other");
		const results = await Promise.all([root, other].map((filesRoot) => fetchSection(request, { filesRoot, tools, runner, env: LAN })));
		await expect(fs.readFile(path.join(root, results[0].path), "utf8")).resolves.toBe("media");
		await expect(fs.readFile(path.join(other, results[1].path), "utf8")).resolves.toBe("media");
		expect(calls).toHaveLength(2);
	});

	test("audio only is saved as m4a", async () => {
		const r = await fetchSection({ url: "https://example.com/v", start: 0, end: 3, audioOnly: true }, { filesRoot: root, tools, runner, env: LAN });
		expect(r.type).toBe("audio");
		expect(r.path.endsWith(".m4a")).toBe(true);
	});

	test("a frame is grabbed as JPEG and its one-second download is removed", async () => {
		const r = await fetchFrame({ url: "https://example.com/v", time: 5 }, { filesRoot: root, tools, runner, env: LAN });
		expect(r.type).toBe("image");
		expect(r.path).toMatch(/^retrieved\/frames\/[0-9a-f]{16}\.asset\/[0-9a-f]{16}\.jpg$/);
				expect(calls[0].args).toContain("*5.000-6.000");
		expect(calls[0].args).toContain(formatSelector(720));
		expect(calls[1].args).toContain("-frames:v");
		await expect(fs.access(calls[1].args[calls[1].args.indexOf("-i") + 1])).rejects.toMatchObject({ code: "ENOENT" });
		const name = r.path.split("/").pop() as string;
		const left = await fs.readdir(path.dirname(path.join(root, r.path)));
		expect(left.sort()).toEqual([name, name.replace(".jpg", ".json")].sort());
	});

	test("live streams that are still running are refused", async () => {
		const live = await handleRetrieve({ kind: "section", url: "https://example.com/live", start: 0, end: 5 }, { filesRoot: root, tools, env: LAN, runner: fake({ ...info, is_live: true }) });
		expect(live.status).toBe(502);
		expect(JSON.stringify(live.body)).toContain("live stream");
		const skipped = await handleRetrieve({ kind: "section", url: "https://example.com/live2", start: 0, end: 5 }, { filesRoot: root, tools, env: LAN, runner: fake(null) });
		expect(skipped.status).toBe(502);
		expect(JSON.stringify(skipped.body)).toContain("nothing was downloaded");
	});

	test("missing tools and tool errors become clear messages; nothing partial is left", async () => {
		const missing: Runner = async () => {
			throw Object.assign(new Error("spawn yt-dlp ENOENT"), { code: "ENOENT" });
		};
		const r1 = await handleRetrieve({ kind: "section", url: "https://example.com/v", start: 0, end: 5 }, { filesRoot: root, tools, env: LAN, runner: missing });
		expect(r1.status).toBe(502);
		expect(JSON.stringify(r1.body)).toContain("BOPENCUT_YTDLP");

		let partial = "";
		const failing: Runner = async (_command, args) => {
			// yt-dlp writes into the job scratch named by -o; a failed download leaves a part file there.
			partial = path.join(path.dirname(args[args.indexOf("-o") + 1]), "section.mp4.part");
			await fs.writeFile(partial, "half");
			// FFmpeg's progress comes on stderr too, also after the error.
			const progress = "frame=30\nbitrate= 883.3kbits/s\ntotal_size=662500\nout_time_us=1000000\nprogress=continue\n";
			throw Object.assign(new Error("exit 1"), { stderr: `size=  1KiB time=00:00:01\n${progress}ERROR: Server returned 403 Forbidden\n${progress}progress=end` });
		};
		const r2 = await handleRetrieve({ kind: "section", url: "https://example.com/v", start: 0, end: 5 }, { filesRoot: root, tools, env: LAN, runner: failing });
		expect(r2.status).toBe(502);
		expect(r2.body).toEqual({ error: "yt-dlp failed: ERROR: Server returned 403 Forbidden" });
		// Nothing but progress: the run's own message says why.
		const stopped: Runner = async () => { throw Object.assign(new Error("tool exited with code 1"), { stderr: "out_time_us=1000000\nprogress=continue\n" }); };
		const r3 = await handleRetrieve({ kind: "section", url: "https://example.com/v2", start: 0, end: 5 }, { filesRoot: root, tools, env: LAN, runner: stopped });
		expect(r3.body).toEqual({ error: "yt-dlp failed: tool exited with code 1" });
		expect(path.relative(path.join(root, "retrieved", ".retrieval-jobs"), partial)).not.toMatch(/^\.\./);
		await expect(fs.access(partial)).rejects.toMatchObject({ code: "ENOENT" });
		expect((await fs.readdir(path.join(root, "retrieved", ".retrieval-jobs"))).length).toBe(0);
	});

	test("a section's fetch reports how far FFmpeg got to whoever listens, then done; a cached one only done", async () => {
		const reporting: Runner = async (command, args, signal, filesRoot, output) => {
			// FFmpeg's reports, in pieces that split a line: 5 s of a 20 s section, then all of it.
			for (const piece of ["frame=1\nout_time_us=N/A\ntotal_size=48\nprogress=continue\nout_ti", "me_us=5000000\ntotal_size=1048576\nprogress=continue\n", "out_time_us=20000000\nprogress=end\n"]) {
				output?.onStderr?.(piece);
			}
			return runner(command, args, signal, filesRoot);
		};
		const listen = (id: string) => {
			const response = handleConvertProgress(new Request(`http://localhost/api/agent/retrieve?progress=${id}`), { pingMs: 60_000 });
			return new Response(response.body).text().then((text) => [...text.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map(([, name, data]) => [name, JSON.parse(data)]));
		};
		const request = { kind: "section", url: "https://www.youtube.com/watch?v=abc", start: 754, end: 774 };
		const events = listen("fetch-progress-1");
		expect((await handleRetrieve(request, { filesRoot: root, tools, env: LAN, runner: reporting, progressId: "fetch-progress-1" })).status).toBe(200);
		expect(await events).toEqual([
			["progress", { stage: "fetching", fraction: null, secondsLeft: null, bytes: 48 }],
			// Changes closer than half a second are sent as the last one.
			["progress", { stage: "fetching", fraction: 1, secondsLeft: null, bytes: null }],
			["done", {}],
		]);
		const cached = listen("fetch-progress-2");
		expect((await handleRetrieve(request, { filesRoot: root, tools, env: LAN, runner: reporting, progressId: "fetch-progress-2" })).status).toBe(200);
		expect(await cached).toEqual([["done", {}]]);
	});

	test("a request that joins a fetch already running hears its progress, also once the first one is cancelled", async () => {
		let release = () => {};
		const gate = new Promise<void>((resolve) => { release = resolve; });
		const slow: Runner = async (command, args, signal, filesRoot, output) => {
			await gate;
			output?.onStderr?.("out_time_us=10000000\nprogress=continue\n");
			return runner(command, args, signal, filesRoot);
		};
		const request = { url: "https://www.youtube.com/watch?v=abc", start: 754, end: 774 };
		const first: FetchProgress[] = [], second: FetchProgress[] = [];
		const cancel = new AbortController();
		const started = fetchSection(request, { filesRoot: root, tools, env: LAN, runner: slow, signal: cancel.signal, onFetchProgress: (p) => first.push(p) });
		const joined = fetchSection(request, { filesRoot: root, tools, env: LAN, runner: slow, onFetchProgress: (p) => second.push(p) });
		await new Promise((resolve) => setTimeout(resolve, 20));
		cancel.abort();
		await expect(started).rejects.toThrow();
		release();
		expect((await joined).cached).toBe(false);
		expect(first).toEqual([]);
		expect(second).toEqual([{ stage: "fetching", fraction: 0.5, secondsLeft: null, bytes: null }]);
	});

	test("FFmpeg's reports become the share of the section written, the time left at the pace since the first one, and the bytes", () => {
		let clock = 0;
		const seen: FetchProgress[] = [];
		const read = fetchProgressReader(100, (progress) => seen.push(progress), () => clock);
		read("out_time_us=N/A\ntotal_size=0\nprogress=continue\n");
		read("out_time_us=0\ntotal_size=1000\nprogress=continue\n");
		clock = 10_000;
		read("out_time_ms=25000000\ntotal_size=2000\nprogress=continue\n");
		// A section longer than the video: the share stops at all of it.
		read("out_time_us=150000000\nprogress=end\n");
		expect(seen).toEqual([
			{ stage: "fetching", fraction: null, secondsLeft: null, bytes: 0 },
			{ stage: "fetching", fraction: 0, secondsLeft: null, bytes: 1000 },
			{ stage: "fetching", fraction: 0.25, secondsLeft: 30, bytes: 2000 },
			{ stage: "fetching", fraction: 1, secondsLeft: null, bytes: null },
		]);
	});

	test("bad requests are 400 and run nothing", async () => {
		expect((await handleRetrieve({ kind: "section", url: "https://example.com/v" }, { filesRoot: root, tools, runner, env: LAN })).status).toBe(400);
		expect((await handleRetrieve({ kind: "other" }, { filesRoot: root, tools, runner, env: LAN })).status).toBe(400);
		expect((await handleRetrieve(null, { filesRoot: root, tools, runner, env: LAN })).status).toBe(400);
		expect(calls).toHaveLength(0);
	});
});

describe("network policy and settings", () => {
	test("private, loopback and link-local addresses are recognised", () => {
		for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:192.168.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
		for (const ip of ["8.8.8.8", "142.250.1.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
	});
	test("an IPv6 address counts by its value, whatever its spelling", () => {
		// How a URL writes [::ffff:127.0.0.1], and other ways to carry a private IPv4 address.
		for (const ip of [
			"::ffff:7f00:1", "::FFFF:7F00:0001", "0:0:0:0:0:ffff:7f00:1", "::ffff:127.0.0.1", "::ffff:c0a8:1", "::ffff:a9fe:a9fe", "::ffff:a00:1",
			"::7f00:1", "::127.0.0.1", "::ffff:0:7f00:1", "64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "64:ff9b:1::1", "2002:7f00:1::1", "2002:c0a8:101::",
			"fec0::1", "fe80::1%eth0", "ff02::1", "fc::1", "2001:db8::1", "::",
		]) expect([ip, isPrivateAddress(ip)]).toEqual([ip, true]);
		for (const ip of ["::ffff:808:808", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1", "2a00:1450:4001:80b::200e", "2001:4860:4860::8888"]) {
			expect([ip, isPrivateAddress(ip)]).toEqual([ip, false]);
		}
	});
	test("a link written with a mapped IPv6 address of this machine is refused", async () => {
		const resolve: typeof lookup = async () => {
			throw new Error("no lookup for a literal");
		};
		await expect(assertPublicUrl("http://[::ffff:127.0.0.1]:3000/x", {}, resolve)).rejects.toThrow("local network");
		await expect(assertPublicUrl("http://[::ffff:7f00:1]:3000/x", {}, resolve)).rejects.toThrow("local network");
	});
	test("the address is checked again when the connection is made", async () => {
		const server = http.createServer((_, res) => res.end("local secret"));
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("Expected a TCP server");
		const { port } = address;
		try {
			// A name that now resolves to this machine, as after a DNS answer changed since the check.
			await expect(pinnedFetch({})(`http://localhost:${port}/`)).rejects.toThrow("local network");
			const refused = await new Promise<NodeJS.ErrnoException | null>((done) => publicLookup({})("localhost", { all: true }, (error) => done(error)));
			expect(refused?.code).toBe("EPRIVATE");
			// Allowed on purpose: the same request goes through, its body streamed.
			const allowed = await pinnedFetch({ BOPENCUT_ALLOW_PRIVATE_URLS: "1" })(`http://localhost:${port}/`);
			expect(allowed.status).toBe(200);
			expect(await allowed.text()).toBe("local secret");
			// fetchPublic makes its requests this way unless given another fetch.
			const viaDefault = await fetchPublic(`http://localhost:${port}/`, { env: { BOPENCUT_ALLOW_PRIVATE_URLS: "1" } });
			expect(await viaDefault.text()).toBe("local secret");
			await expect(fetchPublic(`http://127.0.0.1:${port}/`, { env: {} })).rejects.toThrow("local network");
		} finally {
			server.close();
		}
	});
	test("cancellation interrupts a pending host lookup", async () => {
		const controller = new AbortController();
		const resolve = (() => new Promise((_, reject) => {
			setTimeout(() => reject(new Error("DNS finished late")), 25);
		})) as never;
		const result = assertPublicUrl("https://example.com/media", {}, resolve, controller.signal);
		controller.abort();
		await expect(result).rejects.toThrow(/cancelled during URL lookup/);
	});

	test("host lookups are shared per host, at most two run at once, and one cancelled while waiting never starts", async () => {
		const started: string[] = [];
		const answers = new Map<string, (addresses: { address: string; family: number }[]) => void>();
		const resolve = ((host: string) => {
			started.push(host);
			return new Promise((answer) => answers.set(host, answer));
		}) as never;
		const answer = (host: string) => answers.get(host)!([{ address: "93.184.216.34", family: 4 }]);
		const sameHost = [assertPublicUrl("https://a.example/1", {}, resolve), assertPublicUrl("https://a.example/2", {}, resolve)];
		const b = assertPublicUrl("https://b.example/", {}, resolve);
		const controller = new AbortController();
		const c = assertPublicUrl("https://c.example/", {}, resolve, controller.signal);
		await Bun.sleep(0);
		expect(started).toEqual(["a.example", "b.example"]);
		controller.abort();
		await expect(c).rejects.toThrow(/cancelled during URL lookup/);
		const d = assertPublicUrl("https://d.example/", {}, resolve);
		answer("a.example");
		for (const result of sameHost) await expect(result).resolves.toBeUndefined();
		await Bun.sleep(0);
		// "c" was cancelled before its turn: its lookup never starts, and "d" takes the turn.
		expect(started).toEqual(["a.example", "b.example", "d.example"]);
		answer("b.example");
		answer("d.example");
		await expect(b).resolves.toBeUndefined();
		await expect(d).resolves.toBeUndefined();
		// A cancelled caller stops waiting at once; the lookup it started is reused by the next caller.
		const late = new AbortController();
		const first = assertPublicUrl("https://e.example/", {}, resolve, late.signal);
		late.abort();
		await expect(first).rejects.toThrow(/cancelled during URL lookup/);
		const again = assertPublicUrl("https://e.example/again", {}, resolve);
		answer("e.example");
		await expect(again).resolves.toBeUndefined();
		expect(started.filter((host) => host === "e.example")).toHaveLength(1);
	});

	test("links resolving to this machine or the LAN are refused unless allowed", async () => {
		const resolve = (async (host: string) => (host === "evil.example" ? [{ address: "127.0.0.1", family: 4 }] : [{ address: "93.184.216.34", family: 4 }])) as never;
		await expect(assertPublicUrl("https://evil.example/x", {}, resolve)).rejects.toThrow("local network");
		await expect(assertPublicUrl("http://localhost:8080/x", {}, resolve)).rejects.toThrow("local network");
		await expect(assertPublicUrl("http://192.168.0.5/x", {}, resolve)).rejects.toThrow("local network");
		await expect(assertPublicUrl("https://www.example.com/x", {}, resolve)).resolves.toBeUndefined();
		await expect(assertPublicUrl("http://192.168.0.5/x", { BOPENCUT_ALLOW_PRIVATE_URLS: "1" }, resolve)).resolves.toBeUndefined();
	});
	test("an existing executable path with spaces stays one argument", () => {
		const exists = (p: string) => p === "C:/Program Files/ffmpeg/bin/ffmpeg.exe";
		expect(commandFromSetting("C:/Program Files/ffmpeg/bin/ffmpeg.exe", "ffmpeg", exists)).toEqual(["C:/Program Files/ffmpeg/bin/ffmpeg.exe"]);
		expect(commandFromSetting('"C:/Program Files/ffmpeg/bin/ffmpeg.exe"', "ffmpeg", exists)).toEqual(["C:/Program Files/ffmpeg/bin/ffmpeg.exe"]);
		expect(commandFromSetting("python -m yt_dlp", "yt-dlp", exists)).toEqual(["python", "-m", "yt_dlp"]);
		expect(commandFromSetting(undefined, "yt-dlp", exists)).toEqual(["yt-dlp"]);
	});
	test("playlist pages are refused; a video link with list= is one entry", () => {
		expect(isPlaylistOnly("https://www.youtube.com/playlist?list=PL123")).toBe(true);
		expect(isPlaylistOnly("https://www.youtube.com/watch?v=abc&list=PL123")).toBe(false);
	});
});
