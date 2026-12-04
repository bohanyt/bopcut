import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseCaptions } from "./transcript-cues";
import { getTranscript } from "./transcript";
import { runWithPrivateCookies } from "./yt-dlp-cookies";
import type { Runner } from "./server";

const url = "https://www.youtube.com/watch?v=example_id1";
const json3 = { ext: "json3", data: "fixture" };
const vttFormat = { ext: "vtt", data: "fixture" };
const captions = { en: [json3], es: [vttFormat] };
const timed = JSON.stringify({ events: [
	{ tStartMs: 1000, dDurationMs: 3300, segs: [{ utf8: "We go", tOffsetMs: 200 }, { utf8: " now", tOffsetMs: 950 }] },
	{ tStartMs: 1800, dDurationMs: 300, aAppend: 1, segs: [{ utf8: "\n" }] },
	{ tStartMs: 3500, dDurationMs: 1500, segs: [{ utf8: "We go" }, { utf8: " again", tOffsetMs: 500 }] },
	{ tStartMs: 5000, dDurationMs: 500, segs: [{ utf8: "[Music] ♪" }] },
	{ tStartMs: 5500, dDurationMs: 500, segs: [{ utf8: " " }] },
	{ tStartMs: 6000, dDurationMs: 500, segs: [{ utf8: "[Laughter] Keep going" }] },
] });
const vtt = "WEBVTT\n\n1\n00:01.000 --> 00:02.000 align:start\n<c>Uno &amp; dos</c>\n";
let workspace: string;
let calls: string[][];
let metadata: Record<string, unknown>;
let captionData: string | undefined;
let runner: Runner;
let scratch: string | undefined;

beforeEach(async () => {
	workspace = await mkdtemp(path.join(tmpdir(), "transcript-test-"));
	calls = [];
	scratch = undefined;
	metadata = { id: "example_id1", title: "Example video", extractor_key: "Youtube", webpage_url: url,
		duration: 12, language: "en", subtitles: captions, automatic_captions: captions };
	captionData = undefined;
	runner = async (_command, args) => {
		calls.push(args);
		if (!args.includes("--load-info-json")) return { stdout: JSON.stringify(metadata), stderr: "" };
		const infoFile = args[args.indexOf("--load-info-json") + 1];
		const info = JSON.parse(await readFile(infoFile, "utf8"));
		scratch = path.dirname(infoFile);
		const tracks = info.subtitles ?? info.automatic_captions;
		const [lang] = Object.keys(tracks);
		const ext = tracks[lang][0].ext;
		if (captionData !== "") await writeFile(path.join(scratch, `captions.${lang}.${ext}`), captionData ?? (ext === "vtt" ? vtt : timed));
		return { stdout: "", stderr: "" };
	};
});
afterEach(async () => { await rmdir(workspace); });

const get = (options: Partial<Parameters<typeof getTranscript>[0]> = {}, signal?: AbortSignal, run = runner, allowPrivate = "1") =>
	getTranscript({ url, ...options }, { workspace, runner: run, signal,
		env: { BOPENCUT_ALLOW_PRIVATE_URLS: allowPrivate, BOPENCUT_YTDLP: "fixture --proxy proxy", BOPENCUT_YTDLP_COOKIES_FROM_BROWSER: "firefox" } });

test("creator beats auto, original language beats track order, and --lang selects a VTT track", async () => {
	metadata.language = "es";
	expect(await get()).toMatchObject({ origin: "creator", language: "es",
		cues: [{ text: "Uno & dos", start: 1, end: 2 }] });
	const english = await get({ language: "en" });
	expect(english).toMatchObject({ origin: "creator", language: "en" });
	expect(english.cues[0].end).toBe(4.3);
	const spanish = await get({ language: "es" });
	expect(spanish.cues[0]).not.toHaveProperty("words");
	await expect(get({ language: "de" })).rejects.toThrow("captions unavailable");
});

test("an explicit original automatic track reports the plain language code", async () => {
	metadata.automatic_captions = { "en-orig": [json3] };
	expect(await get({ language: "EN" })).toMatchObject({ origin: "creator", language: "en" });
	expect(await get({ language: "en-orig" })).toMatchObject({ origin: "auto", language: "en" });
});

test("an explicit original track beats a generic language field", async () => {
	metadata.language = "es";
	metadata.subtitles = {};
	metadata.automatic_captions = { es: [json3], "en-orig": [json3] };
	expect(await get()).toMatchObject({ origin: "auto", language: "en" });
	// A marker without a usable base language must not override the metadata.
	metadata.automatic_captions = { en: [json3], es: [json3], "-orig": [json3] };
	expect(await get()).toMatchObject({ origin: "auto", language: "es" });
});

test("automatic JSON3 ignores append events and uses offsets and the next cue boundary", async () => {
	metadata.subtitles = {};
	metadata.automatic_captions = { en: [vttFormat, json3] };
	const result = await get();
	expect(calls[1]).toContain("json3");
	expect(result).toMatchObject({ origin: "auto", coverage: [{ start: 0, end: 12 }] });
	expect(result.cues).toEqual([
		{ text: "We go now", start: 1, end: 3.5, words: [{ text: "We go", start: 1.2, end: 1.95 }, { text: "now", start: 1.95, end: 3.5 }] },
		// The first segment has no offset, as YouTube writes it: it starts with the cue.
		{ text: "We go again", start: 3.5, end: 5, words: [{ text: "We go", start: 3.5, end: 4 }, { text: "again", start: 4, end: 5 }] },
		{ text: "[Music] ♪", start: 5, end: 5.5 },
		{ text: "[Laughter] Keep going", start: 6, end: 6.5 },
	]);
	expect(result.warnings).toEqual([
		"Dropped 1 empty caption cues.", "Kept 1 music or sound-effect-only caption cues.", expect.stringContaining("verify openings"),
	]);
});

test("automatic VTT is requested only when JSON3 is absent", async () => {
	metadata.subtitles = {};
	metadata.automatic_captions = { en: [vttFormat, json3] };
	captionData = "";
	await expect(get()).rejects.toThrow("captions unavailable");
	expect(calls).toHaveLength(2);
	expect(calls[1]).toContain("json3");
});

test("a caption track whose host is refused is named with the host and the reason", async () => {
	metadata.subtitles = {};
	metadata.automatic_captions = { en: [{ ext: "json3", url: "http://127.0.0.1:8080/captions" }] };
	// A public IP literal needs no DNS lookup, so the video link passes without network access.
	const run = get({ url: "https://93.184.216.34/watch?v=example_id1" }, undefined, runner, "0");
	await expect(run).rejects.toThrow(
		/captions unavailable.*The automatic captions in en were not read: links to this machine or the local network are not fetched .*\(127\.0\.0\.1\)\./,
	);
	expect(calls).toHaveLength(1);
});

test("a caption track over 32 MB is named in the unavailable message", async () => {
	const realStat = fs.stat.bind(fs);
	const stat = spyOn(fs, "stat").mockImplementation(async (target) => {
		const real = await realStat(target);
		return /captions\./.test(String(target)) ? Object.assign(Object.create(Object.getPrototypeOf(real)), real, { size: 33 * 1024 * 1024 }) : real;
	});
	try {
		await expect(get()).rejects.toThrow(/captions unavailable.*larger than 32 MB/);
	} finally {
		stat.mockRestore();
	}
});

test("ranges overlap half-open edges and preserve full cue times", async () => {
	const result = await get({ range: { start: 4.3, end: 5 } });
	expect(result.cues).toMatchObject([{ text: "We go again", start: 3.5, end: 5 }]);
	expect((await get({ range: { start: 11, end: 12 } })).cues).toEqual([]);
});

test("a capped cue at the start of a range retains its text", async () => {
	metadata.subtitles = {};
	captionData = JSON.stringify({ events: ["First", "Second"].map((utf8) => ({
		tStartMs: 5000, dDurationMs: 2000, segs: [{ utf8 }],
	})) });
	expect((await get({ range: { start: 5, end: 6 } })).cues).toEqual([
		{ start: 5, end: 5, text: "First" }, { start: 5, end: 7, text: "Second" },
	]);
	expect((await get({ range: { start: 4, end: 5 } })).cues).toEqual([]);
});

test("creator VTT is tried if JSON3 is unusable and keeps inline word times", async () => {
	metadata.subtitles = { en: [json3, vttFormat] };
	const run: Runner = async (command, args, signal) => {
		captionData = args.includes("vtt")
			? "WEBVTT\n\n00:01.000 --> 00:03.000\nSay<00:00:01.500><c> hello</c>\n" : "";
		return runner(command, args, signal);
	};
	const result = await get({}, undefined, run);
	expect(result.cues).toEqual([{ text: "Say hello", start: 1, end: 3,
		words: [{ text: "Say", start: 1, end: 1.5 }, { text: "hello", start: 1.5, end: 3 }] }]);
	expect(result.origin).toBe("creator");
	metadata.subtitles = { en: [{ ext: "json3", url: "http://127.0.0.1/track" }, vttFormat] };
	expect((await get({ url: "https://192.0.2.1/video" }, undefined, run, "0")).cues).toEqual(result.cues);
});

test("VTT accepts variable hours, fraction length, and numeric character references", () => {
	const data = [
		"WEBVTT",
		"1:05:00.000 --> 1:06:30.500\nit&#39;s &#x41; &amp;#39; &#0; &#x110000;",
		"00:01.5 --> 00:02.25\nSay<00:01.5>more<00:02.25>end",
		"1:05:00.000 --> 1:06:30.500\nHello<1:05:01.5> there",
	].join("\n\n");
	expect(parseCaptions(data, "vtt", false).cues).toEqual([
		{ start: 3900, end: 3990.5, text: "it's A &#39; &#0; &#x110000;" },
		{ start: 1.5, end: 2.25, text: "Saymoreend",
			words: [{ text: "Say", start: 1.5, end: 1.5 }, { text: "more", start: 1.5, end: 2.25 }, { text: "end", start: 2.25, end: 2.25 }] },
		{ start: 3900, end: 3990.5, text: "Hello there",
			words: [{ text: "Hello", start: 3900, end: 3901.5 }, { text: "there", start: 3901.5, end: 3990.5 }] },
	]);
});

test("JSON3 as YouTube writes it: the first segment of a cue starts with the cue", () => {
	const data = JSON.stringify({ wireMagic: "pb3", events: [
		{ tStartMs: 0, dDurationMs: 9000, id: 1, wpWinPosId: 1, wsWinStyleId: 1 },
		{ tStartMs: 1200, dDurationMs: 4000, wWinId: 1, segs: [{ utf8: "oke" }, { utf8: " kita", tOffsetMs: 280 }, { utf8: " mulai", tOffsetMs: 640 }] },
		{ tStartMs: 2900, dDurationMs: 2300, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
		{ tStartMs: 2910, dDurationMs: 3000, wWinId: 1, segs: [{ utf8: "lagi" }, { utf8: " lagi", tOffsetMs: 400 }] },
		// One segment without an offset: a single word, or a whole line; no word times are made up.
		{ tStartMs: 6000, dDurationMs: 1000, wWinId: 1, segs: [{ utf8: "[musik]" }] },
		// An offset that goes back in time is still refused.
		{ tStartMs: 7000, dDurationMs: 1000, wWinId: 1, segs: [{ utf8: "satu" }, { utf8: " dua", tOffsetMs: 300 }, { utf8: " tiga", tOffsetMs: 100 }] },
	] });
	const { cues, warnings } = parseCaptions(data, "json3", true);
	expect(cues).toEqual([
		{ text: "oke kita mulai", start: 1.2, end: 2.91, words: [
			{ text: "oke", start: 1.2, end: 1.48 }, { text: "kita", start: 1.48, end: 1.84 }, { text: "mulai", start: 1.84, end: 2.91 }] },
		{ text: "lagi lagi", start: 2.91, end: 5.91, words: [{ text: "lagi", start: 2.91, end: 3.31 }, { text: "lagi", start: 3.31, end: 5.91 }] },
		{ text: "[musik]", start: 6, end: 7 },
		{ text: "satu dua tiga", start: 7, end: 8 },
	]);
	expect(warnings).toContain("Omitted invalid word times in 1 caption cues.");
});

test("automatic VTT keeps repeated lines and reports malformed timed blocks", async () => {
	metadata.subtitles = {};
	metadata.automatic_captions = { en: [vttFormat] };
	captionData = [
		"WEBVTT", "NOTE ignored", "00:00.000 --> 00:02.000\nSay this",
		"00:01.000 --> 00:01.010\nSay this",
		"00:01.010 --> 00:02.000\nSay this\nagain",
		"bad time --> 00:03.000\nWrong timestamp",
		"bad-id\n00:03.000 --> 00:02.000\nBackwards",
		"00:03.000 --> 00:04.000\nSay this",
	].join("\n\n");
	const result = await get();
	expect(result.cues).toEqual([
		{ start: 0, end: 2, text: "Say this" },
		{ start: 1, end: 1.01, text: "Say this" },
		{ start: 1.01, end: 2, text: "Say this\nagain" },
		{ start: 3, end: 4, text: "Say this" },
	]);
	expect(result.warnings).toContain("automatic VTT captions can repeat lines");
	expect(result.warnings).toContain("Dropped 2 caption cues with invalid timing.");
});

test("each call reads the source and leaves the workspace and scratch empty", async () => {
	expect((await get()).source.duration).toBe(12);
	expect(scratch).toBeDefined();
	await expect(readdir(scratch!)).rejects.toMatchObject({ code: "ENOENT" });
	metadata.duration = 24;
	expect((await get()).source.duration).toBe(24);
	expect(calls).toHaveLength(4);
	expect(await readdir(workspace)).toEqual([]);
	await expect(readdir(scratch!)).rejects.toMatchObject({ code: "ENOENT" });
});

test("live streams and unavailable captions are refused before downloading a track", async () => {
	metadata.is_live = true;
	await expect(get()).rejects.toThrow(/live stream.*replay/);
	metadata.is_live = false;
	metadata.subtitles = metadata.automatic_captions = {};
	await expect(get()).rejects.toThrow(/captions unavailable.*configured command/);
	expect(calls).toHaveLength(2);
});

test("cancellation waits for the runner and removes its partial captions", async () => {
	const controller = new AbortController();
	const run: Runner = async (command, args, signal) => {
		const result = await runner(command, args, signal);
		if (scratch) controller.abort();
		return result;
	};
	await expect(get({}, controller.signal, run)).rejects.toThrow(/cancelled/);
	expect(scratch).toBeDefined();
	await expect(readdir(scratch!)).rejects.toMatchObject({ code: "ENOENT" });
	expect(await readdir(workspace)).toEqual([]);
});

test("both yt-dlp stages skip media and accept the existing private cookie integration", async () => {
	const marker = path.join(workspace, "cookie-state");
	await writeFile(marker, "copy");
	try {
		await get({}, undefined, async (command, args, signal) => {
			expect(args).toContain("--skip-download");
			expect(args).not.toContain("--download");
			expect(args).not.toContain("--download-sections");
			expect(args.slice(0, 2)).toEqual(["--proxy", "proxy"]);
			expect(args[args.indexOf("--cookies-from-browser") + 1]).toBe("firefox");
			return runWithPrivateCookies(args, workspace, signal ?? new AbortController().signal, (privateArgs) => {
				expect(privateArgs).toContain("BopencutJobCookies");
				return runner(command, privateArgs, signal);
			});
		});
		expect(calls).toHaveLength(2);
	} finally {
		await unlink(marker);
	}
});
