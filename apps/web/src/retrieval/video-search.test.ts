import { describe, expect, test } from "bun:test";
import { type Runner, handleRetrieve } from "./server";

/** yt-dlp's flat search answer (`--flat-playlist --dump-single-json`), as it lists YouTube results. */
const answer = {
	_type: "playlist", id: "red panda", title: "red panda",
	entries: [
		{
			_type: "url", ie_key: "Youtube", id: "abcDEF12345", url: "https://www.youtube.com/watch?v=abcDEF12345", title: "Red pandas at play",
			channel: "Zoo Channel", duration: 312.0, view_count: 120345, live_status: null,
			thumbnails: [{ url: "https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg", width: 480, height: 360 }, { url: "https://i.ytimg.com/vi/abcDEF12345/mqdefault.jpg", width: 320, height: 180 }],
		},
		{ _type: "url", ie_key: "Youtube", id: "liveNOW0001", url: "https://www.youtube.com/watch?v=liveNOW0001", title: "Panda cam LIVE", live_status: "is_live" },
		{ _type: "url", ie_key: "Youtube", id: "soonSOON001", url: "https://www.youtube.com/watch?v=soonSOON001", title: "Premiere", live_status: "is_upcoming" },
		{ _type: "url", ie_key: "Youtube", id: "replay00001", title: "Last night's stream", uploader: "A Streamer", duration: 10800, live_status: "was_live", thumbnails: [{ url: "http://insecure.example/t.jpg" }] },
		{ _type: "url", id: "../bad", title: "Not a video id" },
	],
};

describe("videos found by keywords (#13)", () => {
	test("search lists videos by relevance, without running or upcoming live streams, and downloads nothing", async () => {
		const calls: string[][] = [];
		const runner: Runner = async (_command, args) => {
			calls.push(args);
			return { stdout: JSON.stringify(answer), stderr: "" };
		};
		const { status, body } = await handleRetrieve({ kind: "search", query: "red panda", limit: 5 }, { filesRoot: ".", runner, env: {} });
		expect(status).toBe(200);
		expect(body).toEqual({
			results: [
				{
					url: "https://www.youtube.com/watch?v=abcDEF12345", id: "abcDEF12345", title: "Red pandas at play", channel: "Zoo Channel",
					duration: 312, views: 120345, thumbnail: "https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
				},
				{ url: "https://www.youtube.com/watch?v=replay00001", id: "replay00001", title: "Last night's stream", channel: "A Streamer", duration: 10800, wasLive: true },
			],
			skippedLive: 2,
		});
		const args = calls[0];
		expect(args).toContain("--flat-playlist");
		expect(args).toContain("--dump-single-json");
		expect(args.at(-1)).toBe("ytsearch5:red panda");
		expect(args.at(-2)).toBe("--");
	});

	test("bad requests and an unreadable answer say why", async () => {
		const runner: Runner = async () => ({ stdout: "not json", stderr: "" });
		const deps = { filesRoot: ".", runner, env: {} };
		expect(await handleRetrieve({ kind: "search", query: "  " }, deps)).toEqual({ status: 400, body: { error: "query must be 1 to 200 characters" } });
		expect(await handleRetrieve({ kind: "search", query: "cats", limit: 31 }, deps)).toEqual({ status: 400, body: { error: "limit must be a whole number from 1 to 30" } });
		expect(await handleRetrieve({ kind: "search", query: "cats" }, deps)).toEqual({ status: 502, body: { error: "yt-dlp gave no search results to read; check that it is up to date" } });
		const missing: Runner = async () => { throw Object.assign(new Error("spawn yt-dlp ENOENT"), { code: "ENOENT" }); };
		expect((await handleRetrieve({ kind: "search", query: "cats" }, { ...deps, runner: missing })).body).toEqual({ error: expect.stringContaining("yt-dlp was not found") });
	});
});
