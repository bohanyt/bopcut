import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { forgetLive, pickFormats, readPlaylist, segmentsFor } from "./live";
import { type RetrievedFile, type Runner, handleRetrieve, toolsFromEnv } from "./server";

/** Nothing real is fetched: the DNS check of the example links is skipped. */
const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1" };
const url = "https://video.example/watch?v=live";
const HOST = "https://r1.googlevideo.com";
const format = (id: string, more: Record<string, unknown>) => ({ format_id: id, protocol: "m3u8_native", url: `${HOST}/${id}/index.m3u8`, http_headers: { "User-Agent": "UA", Cookie: "no" }, ...more });
const sound = format("234", { vcodec: "none", acodec: null });
const picture = (height: number, more: Record<string, unknown> = {}) => format(`v${height}`, { vcodec: "avc1.4D401F", acodec: "none", width: height * 16 / 9, height, fps: 30, ...more });
const formats = [format("233", { vcodec: "none" }), sound, picture(360), picture(720), picture(1080), { ...picture(1080), format_id: "vp9", vcodec: "vp9" }, { url: `${HOST}/x.mp4`, protocol: "https", vcodec: "avc1", height: 1080 }];
const stream = { id: "live", title: "Match", channel: "Ann", extractor_key: "Youtube", webpage_url: url, live_status: "is_live", formats };

const playlist = ({ first = 100, count = 12, length = "5.0", extra = "" } = {}) =>
	`#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:${first}\n${extra}${Array.from({ length: count }, (_, i) => `#EXTINF:${length},\nsq/${first + i}/seg.ts\n`).join("")}`;

describe("a running stream's playlist", () => {
	test("its segments are in seconds from the stream's start, by their numbers", () => {
		const read = readPlaylist(playlist(), `${HOST}/234/index.m3u8`);
		expect(read.window).toEqual({ start: 500, end: 560 });
		expect(read.segments[1]).toEqual({ url: `${HOST}/234/sq/101/seg.ts`, start: 505, end: 510 });
		expect(read.ended).toBe(false);
		// Twitch says how long the stream has run.
		expect(readPlaylist(playlist({ length: "2.0", extra: "#EXT-X-TWITCH-ELAPSED-SECS:7200.5\n" }), HOST).window).toEqual({ start: 7200.5, end: 7224.5 });
		expect(readPlaylist(playlist({ extra: '#EXT-X-MAP:URI="init.mp4"\n' }), `${HOST}/v/index.m3u8`).segments[0].init).toBe(`${HOST}/v/init.mp4`);
		expect(readPlaylist(playlist() + "#EXT-X-ENDLIST\n", HOST).ended).toBe(true);
	});

	test("what cannot be read is said", () => {
		expect(() => readPlaylist("<html>", HOST)).toThrow("no playlist");
		expect(() => readPlaylist("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\na.m3u8\n", HOST)).toThrow("no playlist");
		expect(() => readPlaylist(playlist({ extra: '#EXT-X-KEY:METHOD=AES-128,URI="k"\n' }), HOST)).toThrow("encrypted");
		expect(() => readPlaylist("#EXTM3U\n", HOST)).toThrow("nothing to fetch yet");
	});

	test("a section takes the segments it touches; outside what the stream still has, it says what there is", () => {
		const read = readPlaylist(playlist(), HOST);
		expect(segmentsFor(read, 512, 521).map(({ start }) => start)).toEqual([510, 515, 520]);
		expect(() => segmentsFor(read, 490, 510)).toThrow("the live stream no longer goes back to 8:10; it can give 8:20 to 9:20 now, and the rest once its replay is available");
		expect(() => segmentsFor(read, 550, 570)).toThrow("the live stream has not reached 9:30 yet; it can give 8:20 to 9:20 now");
	});

	test("the largest picture up to the size, H.264 first, with its sound; sound alone when only that is wanted", () => {
		const ids = (picked: ReturnType<typeof pickFormats>) => [picked.picture, picked.sound].map((each) => (each as { format_id?: string } | undefined)?.format_id);
		expect(ids(pickFormats(formats, { size: 1080 }))).toEqual(["v1080", "234"]);
		expect(ids(pickFormats(formats, { size: 800 }))).toEqual(["v720", "234"]);
		expect(ids(pickFormats(formats, { size: 100 }))).toEqual(["v360", "234"]);
		expect(ids(pickFormats(formats, { size: 1080, soundOnly: true }))).toEqual([undefined, "234"]);
		// Another site: the picture carries its sound.
		const muxed = [360, 720].map((height) => picture(height, { acodec: "mp4a.40.2" }));
		expect(ids(pickFormats(muxed, { size: 1080 }))).toEqual(["v720", undefined]);
		expect(ids(pickFormats(muxed, { size: 1080, soundOnly: true }))).toEqual([undefined, "v360"]);
		expect(pickFormats([{ url: `${HOST}/x.mp4`, protocol: "https" }], { size: 1080 })).toEqual({});
	});
});

describe("a section of a running stream (#205)", () => {
	let root: string, fetched: string[], runs: { tool: string; args: string[]; input: string[] }[], answered: Record<string, unknown> | null, over: boolean;
	const tools = { ...toolsFromEnv({}), ytdlp: ["yt-dlp"], ffmpeg: ["ffmpeg"], cookiesFromBrowser: undefined };
	/** YouTube's newest segment is number 111, and starts 0.2 s later than its number says. */
	const head = { "X-Head-Seqnum": "111", "X-Head-Time-Millis": "555200" };
	const stamp = (seconds: number) => {
		const clock = Buffer.alloc(8);
		clock.writeBigUInt64BE(BigInt(Math.round(seconds * 90_000)));
		return Buffer.concat([Buffer.from("ID3\u0004\0\0\0\0\0\u003fPRIV\0\0\0\u0035\0\0com.apple.streaming.transportStreamTimestamp\0", "latin1"), clock]);
	};
	const fetchImpl = (async (address: string, init: RequestInit) => {
		const { pathname } = new URL(address);
		const headers = new Headers(init.headers);
		fetched.push(pathname + (headers.get("range") ? ` ${headers.get("range")}` : ""));
		expect([headers.get("user-agent"), headers.get("cookie")]).toEqual(["UA", null]);
		if (over) return new Response("gone", { status: 403 });
		if (pathname.endsWith(".m3u8")) return new Response(playlist());
		if (headers.has("range")) return new Response("x", { status: 206, headers: head });
		const number = Number(/sq\/(\d+)/.exec(pathname)?.[1]);
		return new Response(pathname.startsWith("/234/") ? new Uint8Array(Buffer.concat([stamp(number * 5 + 0.21), Buffer.from(`[s${number}]`)])) : `[v${number}]`);
	}) as unknown as typeof fetch;
	const runner: Runner = async (tool, args) => {
		const files = args.flatMap((arg, index) => (args[index - 1] === "-i" ? [arg] : []));
		runs.push({ tool, args, input: await Promise.all(files.map((file) => fs.readFile(file, "latin1"))) });
		if (tool === "yt-dlp") return { stdout: args.includes("--match-filter") || !answered ? "" : JSON.stringify(answered), stderr: "" };
		if (tool === "ffmpeg") {
			await fs.writeFile(args.at(-1) as string, "media");
			return { stdout: "", stderr: "" };
		}
		// The picture's first packet, on a clock that has started over once.
		return { stdout: `${(Number(/v(\d+)/.exec(await fs.readFile(args.at(-1) as string, "latin1"))?.[1]) * 5 + 0.2 - 2 ** 33 / 90_000).toFixed(6)}\n`, stderr: "" };
	};
	const retrieve = (body: Record<string, unknown>) => handleRetrieve(body, { filesRoot: root, tools, env: { ...LAN, BOPENCUT_FFPROBE: "ffprobe" }, runner, fetchImpl });
	const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "live-test-"));
		[fetched, runs, answered, over] = [[], [], stream, false];
		forgetLive();
	});
	afterEach(() => fs.rm(root, { recursive: true, force: true }));

	test("only the segments of the range are read, and it is cut at its exact times", async () => {
		const { status, body } = await retrieve({ kind: "section", url, start: 512, end: 521 });
		expect(status).toBe(200);
		const file = body as RetrievedFile;
		expect(file).toMatchObject({ type: "video", name: "Match 8:32-8:41", source: { start: 512, end: 521, title: "Match", uploader: "Ann" }, cached: false });
		expect(await fs.readFile(path.join(root, file.path), "utf8")).toBe("media");
		expect(fetched.filter((each) => each.endsWith("seg.ts")).sort()).toEqual(["/234/sq/102/seg.ts", "/234/sq/103/seg.ts", "/234/sq/104/seg.ts", "/v1080/sq/102/seg.ts", "/v1080/sq/103/seg.ts", "/v1080/sq/104/seg.ts"]);
		const cut = runs.at(-1)!;
		expect(cut.input[0]).toBe("[v102][v103][v104]");
		expect(cut.input[1].match(/\[s\d+\]/g)).toEqual(["[s102]", "[s103]", "[s104]"]);
		// The picture starts at 510.2 s on the stream's clock, the sound 10 ms later.
		expect(Number(after(cut.args, "-ss"))).toBeCloseTo(1.8, 3);
		expect(after(cut.args, "-t")).toBe("9.000");
		expect(Number(after(cut.args, "-itsoffset"))).toBeCloseTo(0.01, 4);
		expect(cut.args).toContain("1:a:0?");
		// The segments are gone, and the same range is not fetched again.
		expect((await fs.readdir(path.join(root, "retrieved"))).filter((name) => !name.endsWith(".asset") && name !== ".retrieval-jobs")).toEqual([]);
		const before = runs.length;
		expect((await retrieve({ kind: "section", url, start: 512, end: 521 })).body).toMatchObject({ cached: true });
		expect(runs).toHaveLength(before);
	});

	test("its last seconds, and what of it can be fetched now; yt-dlp is asked once", async () => {
		expect((await retrieve({ kind: "info", url })).body).toEqual({ title: "Match", channel: "Ann", live: true, window: { start: 500.2, end: 560.2 } });
		const { body } = await retrieve({ kind: "section", url, last: "30", audioOnly: true });
		expect(body).toMatchObject({ type: "audio", source: { start: 530, end: 560 } });
		expect(runs.filter(({ tool }) => tool === "yt-dlp")).toHaveLength(1);
		// More than the stream still has: what there is.
		expect((await retrieve({ kind: "section", url, last: 300 })).body).toMatchObject({ source: { start: 501, end: 560 } });
		expect(await retrieve({ kind: "section", url, last: 30, start: 5 })).toEqual({ status: 400, body: { error: "give last, or start and end" } });
		expect((await retrieve({ kind: "section", url, last: "soon" })).status).toBe(400);
	});

	test("a range it cannot give, a stream that ended and a link without video say so", async () => {
		expect(await retrieve({ kind: "section", url, start: 10, end: 20 })).toEqual({ status: 502, body: { error: expect.stringContaining("no longer goes back to 0:10") } });
		over = true;
		expect(await retrieve({ kind: "section", url, start: 512, end: 521 })).toEqual({ status: 502, body: { error: "nothing was downloaded: the link has no video that can be fetched" } });
		expect(await retrieve({ kind: "section", url, last: 30 })).toEqual({ status: 502, body: { error: "the live stream is over; use it once its replay is available" } });
		forgetLive();
		answered = { ...stream, live_status: "was_live" };
		expect((await retrieve({ kind: "section", url, last: 30 })).body).toEqual({ error: "last needs a live stream that is still running; give start and end" });
	});

	test("a channel's link gives today's stream, not the same range of an earlier one", async () => {
		const channel = "https://video.example/somechannel";
		const asked = { kind: "section", url: channel, start: 512, end: 521 };
		await retrieve({ kind: "info", url: channel });
		expect((await retrieve(asked)).body).toMatchObject({ name: "Match 8:32-8:41", cached: false });
		expect((await retrieve(asked)).body).toMatchObject({ cached: true });
		await retrieve({ kind: "frame", url: channel, time: 512 });
		forgetLive();
		answered = { ...stream, id: "next-day", title: "Second match" };
		await retrieve({ kind: "info", url: channel });
		expect((await retrieve(asked)).body).toMatchObject({ name: "Second match 8:32-8:41", cached: false });
		expect((await retrieve({ kind: "frame", url: channel, time: 512 })).body).toMatchObject({ name: "Second match 8:32", cached: false });
	});

	test("a frame of it comes from its one second", async () => {
		const { status, body } = await retrieve({ kind: "frame", url, time: 512 });
		expect([status, (body as RetrievedFile).type]).toEqual([200, "image"]);
		expect(fetched.filter((each) => each.endsWith("seg.ts")).sort()).toEqual(["/234/sq/102/seg.ts", "/v720/sq/102/seg.ts"]);
	});
});
