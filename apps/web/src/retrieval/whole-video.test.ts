import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FetchProgress } from "@/media/convert-progress";
import { type Runner, handleRetrieve, toolsFromEnv } from "./server";
import { type WholeVideo, fetchWholeVideo, largerVersion, videoProgressReader, wholeVideoArgs } from "./whole-video";

const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1" };
const url = "https://example.com/v";

describe("the larger version of a video", () => {
	const formats = [
		{ width: 320, height: 180, vcodec: "none" },
		{ vcodec: "none" },
		{ width: 640, height: 360, fps: 30, vcodec: "avc1.42001E" },
		{ width: 1920, height: 1080, fps: 60, vcodec: "vp9" },
		{ width: 1920, height: 1080, fps: 30, vcodec: "avc1.64002A" },
		{ width: 3840, height: 2160, fps: 60, vcodec: "vp9" },
	];
	test("is the largest up to the full size, H.264 first, as yt-dlp picks it", () => {
		expect(largerVersion({ requested_formats: [{ width: 640, height: 360, vcodec: "avc1" }, { vcodec: "none" }], formats }, 1080)).toEqual({ width: 1920, height: 1080, fps: 30 });
		// One file with picture and sound has no requested_formats.
		expect(largerVersion({ width: 640, height: 360, vcodec: "avc1", formats }, 2160)).toEqual({ width: 3840, height: 2160, fps: 60 });
	});
	test("counts an upright video by its shorter side", () => {
		const upright = [{ width: 360, height: 640, vcodec: "avc1" }, { width: 1080, height: 1920, fps: 30, vcodec: "avc1" }];
		expect(largerVersion({ ...upright[0], formats: upright }, 1080)).toEqual({ width: 1080, height: 1920, fps: 30 });
	});
	test("is none when the light copy is the largest there is", () => {
		expect(largerVersion({ width: 640, height: 360, vcodec: "avc1", formats: formats.slice(0, 3) }, 1080)).toBeUndefined();
		expect(largerVersion({ width: 640, height: 360, vcodec: "avc1" }, 1080)).toBeUndefined();
		expect(largerVersion({ formats }, 1080)).toBeUndefined();
	});
});

describe("progress", () => {
	const line = (progress: object, format: object) => `bopcut-progress ${JSON.stringify(progress)} ${JSON.stringify(format)}\n`;
	test("runs over the picture and then the sound, in any pieces, and never back", () => {
		const seen: FetchProgress[] = [];
		let clock = 0;
		const read = videoProgressReader(0.75, (progress) => { seen.push(progress); clock += 5000; }, () => clock);
		const picture = { vcodec: "avc1", acodec: "none" }, sound = { vcodec: "none", acodec: "mp4a" };
		const text = `[youtube] something else\n${line({ status: "downloading", downloaded_bytes: 50, total_bytes: 100 }, picture)}${line({ status: "finished", downloaded_bytes: 100, total_bytes: 100 }, picture)}${line({ status: "downloading", downloaded_bytes: 10, total_bytes_estimate: 20 }, sound)}`;
		read(text.slice(0, 60));
		read(text.slice(60));
		expect(seen).toEqual([
			{ stage: "fetching", fraction: 0.375, bytes: 50, secondsLeft: null },
			{ stage: "fetching", fraction: 0.75, bytes: 100, secondsLeft: 3 },
			{ stage: "fetching", fraction: 0.875, bytes: 110, secondsLeft: 3 },
		]);
	});
	test("one file is the whole, a size not known has no share, and a broken line is passed over", () => {
		const seen: FetchProgress[] = [];
		const read = videoProgressReader(0.95, (progress) => seen.push(progress));
		read(`bopcut-progress {"status": {"vcodec"\n`);
		read(line({ status: "downloading", downloaded_bytes: 5 }, {}));
		read(line({ status: "downloading", downloaded_bytes: 25, total_bytes: 100 }, { vcodec: "avc1", acodec: "mp4a" }));
		expect(seen.map(({ fraction, bytes }) => [fraction, bytes])).toEqual([[null, 5], [0.25, 25]]);
	});
});

describe("fetching", () => {
	let root: string;
	let calls: string[][];
	const tools = { ...toolsFromEnv({}), ytdlp: ["yt-dlp"], cookiesFromBrowser: "firefox" };
	const info = { title: "A trip", uploader: "Someone", webpage_url: url, duration: 90, width: 640, height: 360, vcodec: "avc1", formats: [{ width: 1920, height: 1080, fps: 30, vcodec: "avc1" }] };
	const fake = (printed: object | null, prints = ""): Runner => async (_command, args, _signal, _root, output) => {
		calls.push(args);
		output?.onStdout?.(prints);
		if (printed) await fs.writeFile(args[args.indexOf("-o") + 1].replace("%(ext)s", "mp4"), "media");
		return { stdout: prints + (printed ? `${JSON.stringify(printed)}\n` : "") + prints, stderr: "" };
	};
	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "whole-video-test-"));
		calls = [];
	});
	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	test("asks for the largest picture up to the size, as the site has it, and never a running stream", () => {
		const args = wholeVideoArgs({ url, size: 360, maxSeconds: 1800, tools, output: "out/video.%(ext)s" });
		const at = (flag: string) => args[args.indexOf(flag) + 1];
		expect(at("-S")).toBe("res:360,vcodec:h264,acodec:aac");
		expect(at("--match-filter")).toBe("!is_live & duration<=?1800");
		expect(at("--cookies-from-browser")).toBe("firefox");
		expect(args.slice(-2)).toEqual(["--", url]);
		// Nothing is encoded again: that is what makes the light copy quick.
		expect(args.join(" ")).not.toMatch(/libx264|force-keyframes|download-sections/);
	});

	test("the light copy says what the full quality will be; both are kept apart and fetched once", async () => {
		const deps = { filesRoot: root, tools, runner: fake(info, `bopcut-progress ${JSON.stringify({ status: "downloading", downloaded_bytes: 1, total_bytes: 2 })} {}\n`), env: LAN };
		const heard: FetchProgress[] = [];
		const light = await fetchWholeVideo({ url, quality: "light" }, { ...deps, onFetchProgress: (progress) => heard.push(progress) });
		expect(light).toMatchObject({ type: "video", mime: "video/mp4", name: "A trip", duration: 90, larger: { width: 1920, height: 1080, fps: 30 }, cached: false, source: { title: "A trip", link: url, start: 0, end: 90 } });
		expect(await fs.readFile(path.join(root, light.path), "utf8")).toBe("media");
		expect(heard).toEqual([{ stage: "fetching", fraction: 0.5, bytes: 1, secondsLeft: null }]);
		expect((await fetchWholeVideo({ url, quality: "light" }, deps)).cached).toBe(true);
		const full = await fetchWholeVideo({ url, quality: "full" }, { ...deps, runner: fake({ ...info, width: 1920, height: 1080 }) });
		expect(full.larger).toBeUndefined();
		expect(full.path).not.toBe(light.path);
		expect(calls.map((args) => args[args.indexOf("-S") + 1].split(",")[0])).toEqual(["res:360", "res:1080"]);
	});

	test("over the API: checks the request, and says why nothing came", async () => {
		const post = (body: object, runner: Runner = fake(info)) => handleRetrieve({ kind: "video", ...body }, { filesRoot: root, tools, runner, env: LAN });
		expect(await post({ url, quality: "small" })).toMatchObject({ status: 400 });
		expect(await post({ url: "file:///etc/passwd", quality: "light" })).toMatchObject({ status: 400 });
		expect(await post({ url: "https://www.youtube.com/playlist?list=PL1", quality: "light" })).toMatchObject({ status: 400 });
		expect(calls).toHaveLength(0);
		const none = await post({ url, quality: "light" }, fake(null));
		expect([none.status, (none.body as { error: string }).error]).toEqual([502, "nothing was downloaded: the link has no video, is a live stream that is still running, or is longer than 30:00"]);
		const got = await post({ url, quality: "light" });
		expect([got.status, (got.body as WholeVideo).duration]).toEqual([200, 90]);
	});
});
