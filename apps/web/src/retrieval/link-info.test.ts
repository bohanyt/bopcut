import { describe, expect, test } from "bun:test";
import { type Runner, handleRetrieve, linkInfoArgs, linkInfoOf, toolsFromEnv } from "./server";

const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1" };

describe("what a link is, for Add from link (#1733)", () => {
	test("yt-dlp prints only the fields for the first video, with the browser's cookies when they are set", () => {
		expect(linkInfoArgs("https://example.com/v", {})).toEqual([
			"--no-playlist", "--playlist-items", "1", "--no-warnings", "-O", "%(.{id,title,channel,uploader,duration,thumbnail,webpage_url,extractor_key,live_status,formats})j", "--", "https://example.com/v",
		]);
		expect(linkInfoArgs("https://example.com/v", { cookiesFromBrowser: "firefox" }).slice(-4)).toEqual(["--cookies-from-browser", "firefox", "--", "https://example.com/v"]);
	});

	test("keeps the title, channel, length, an https thumbnail and a running live; leaves out the rest", () => {
		const read = (fields: Record<string, unknown>) => linkInfoOf(`[info] something\n${JSON.stringify(fields)}\n`);
		expect(read({ title: " A talk ", channel: "Ann", duration: 3725.5, thumbnail: "https://i.example/t.jpg", live_status: "was_live" }))
			.toEqual({ title: "A talk", channel: "Ann", duration: 3725.5, thumbnail: "https://i.example/t.jpg", wasLive: true });
		expect(read({ title: "Live", uploader: "Bo", live_status: "is_live" })).toEqual({ title: "Live", channel: "Bo", live: true });
		expect(read({ title: "", duration: -1, thumbnail: "http://i.example/t.jpg" })).toEqual({});
		expect(read({ thumbnail: "javascript:alert(1)", duration: "long" })).toEqual({});
		expect(read({ title: "x".repeat(500) }).title).toHaveLength(300);
		expect(() => linkInfoOf("nothing to read")).toThrow("yt-dlp could not read this link");
	});

	test("POST {kind:\"info\"} reads it without writing anything; a non-link, a playlist page or a local address is refused", async () => {
		const calls: string[][] = [];
		const runner: Runner = async (_command, args) => {
			calls.push(args);
			return { stdout: JSON.stringify({ title: "A talk", duration: 60 }), stderr: "" };
		};
		const tools = toolsFromEnv({});
		const deps = { filesRoot: "unused-files-root", tools, runner };
		expect(await handleRetrieve({ kind: "info", url: " https://example.com/v " }, { ...deps, env: LAN })).toEqual({ status: 200, body: { title: "A talk", duration: 60 } });
		expect(calls).toHaveLength(1);
		expect(calls[0]).toContain("--no-write-thumbnail");
		expect(calls[0].at(-1)).toBe("https://example.com/v");
		expect(await handleRetrieve({ kind: "info", url: "file:///etc/passwd" }, { ...deps, env: LAN })).toEqual({ status: 400, body: { error: "url must be an http(s) link" } });
		expect((await handleRetrieve({ kind: "info", url: "https://www.youtube.com/playlist?list=PL1" }, { ...deps, env: LAN })).status).toBe(400);
		expect(await handleRetrieve({ kind: "info", url: "http://127.0.0.1:3000/v" }, { ...deps, env: {} })).toEqual({ status: 502, body: { error: expect.stringContaining("local network") } });
		expect(calls).toHaveLength(1);
	});

	test("a thumbnail on this machine or the local network is left out: the editor would load it", async () => {
		const answer = (thumbnail: string): Runner => async () => ({ stdout: JSON.stringify({ title: "A talk", thumbnail }), stderr: "" });
		const deps = { filesRoot: "unused-files-root", tools: toolsFromEnv({}), env: {} };
		// Addresses, not names, so nothing is looked up here.
		const read = async (thumbnail: string) => (await handleRetrieve({ kind: "info", url: "https://93.184.216.34/v" }, { ...deps, runner: answer(thumbnail) })).body;
		expect(await read("https://192.168.1.1/t.jpg")).toEqual({ title: "A talk" });
		expect(await read("https://127.0.0.1/t.jpg")).toEqual({ title: "A talk" });
		expect(await read("https://93.184.216.35/t.jpg")).toEqual({ title: "A talk", thumbnail: "https://93.184.216.35/t.jpg" });
	});
});
