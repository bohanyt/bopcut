import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { importChain } from "@/__tests__/import-chain";
import { handleMcp } from "@/agent/mcp";
import { forgetLive } from "@/retrieval/live";
import type { Runner } from "@/retrieval/server";
import { addHeard, partsToHear, wordsIn } from "./heard-spans";
import { forgetLinks, handleLinkTranscript, NEEDS_KEY, transcriptWords } from "./link-transcript";

const word = (text: string, start: number, end = start + 0.4) => ({ text, start, end });

describe("parts of a stream heard one after another", () => {
	test("only what is new is heard, a little into what is known on each side", () => {
		const nothing = { spans: [], words: [] };
		expect(partsToHear(nothing, { start: 100, end: 160 })).toEqual([{ part: { start: 100, end: 160 }, hear: { start: 100, end: 160 } }]);
		const known = { spans: [{ start: 100, end: 160 }, { start: 200, end: 210 }], words: [] };
		expect(partsToHear(known, { start: 110, end: 150 })).toEqual([]);
		expect(partsToHear(known, { start: 90, end: 220 })).toEqual([
			{ part: { start: 90, end: 100 }, hear: { start: 90, end: 102 } },
			{ part: { start: 160, end: 200 }, hear: { start: 158, end: 202 } },
			{ part: { start: 210, end: 220 }, hear: { start: 208, end: 220 } },
		]);
		// Never outside what was asked for: a stream may not go back that far any more.
		expect(partsToHear(known, { start: 159.5, end: 170 })).toEqual([{ part: { start: 160, end: 170 }, hear: { start: 159.5, end: 170 } }]);
	});

	test("a word cut at the end of one part is taken from the next, and none comes twice", () => {
		const first = addHeard({ spans: [], words: [] }, { part: { start: 0, end: 10 }, hear: { start: 0, end: 10 } }, [word("one", 1), word("two", 8.2), word("thr", 9.8, 10)]);
		const both = addHeard(first, { part: { start: 10, end: 20 }, hear: { start: 8, end: 20 } }, [word("two", 8.2), word("three", 9.8, 10.3), word("four", 15)]);
		expect(both.spans).toEqual([{ start: 0, end: 20 }]);
		expect(both.words.map(({ text }) => text)).toEqual(["one", "two", "three", "four"]);
		expect(wordsIn(both.words, { start: 8, end: 12 }).map(({ text }) => text)).toEqual(["two", "three"]);
	});
});

const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1", BOPENCUT_YTDLP: "yt-dlp", BOPENCUT_FFMPEG: "ffmpeg", BOPENCUT_FFPROBE: "ffprobe" };
const KEY = { ...LAN, GROQ_API_KEY: "fake-key" };
const url = "https://video.example/watch?v=1";
const HOST = "https://stream.example";
const live = {
	id: "live", title: "Match", extractor_key: "Youtube", webpage_url: url, live_status: "is_live",
	formats: [{ protocol: "m3u8_native", url: `${HOST}/a/index.m3u8`, vcodec: "none", acodec: "mp4a" }],
};
const video = {
	id: "v1", title: "Talk", extractor_key: "Youtube", webpage_url: url, duration: 60, language: "en", live_status: "not_live",
	automatic_captions: { en: [{ ext: "json3", data: "x" }] },
};
const captions = { events: [
	{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "We" }, { utf8: " won", tOffsetMs: 500 }] },
	{ tStartMs: 30000, dDurationMs: 2000, segs: [{ utf8: "Good" }, { utf8: " night", tOffsetMs: 500 }] },
] };

describe("what is said behind a link", () => {
	let root: string;
	let info: Record<string, unknown>;
	/** The stream has run this many 5-second segments; it keeps the last 60. */
	let segments: number;
	let runs: string[][];
	/** The ranges whose sound was fetched, and what the service was asked. */
	let heard: { start: number; length: number }[];
	let asked: { language: unknown; prompt: unknown }[];

	const runner: Runner = async (tool, args) => {
		if (tool === "yt-dlp") {
			runs.push(args);
			if (args.includes("--load-info-json")) {
				await fs.writeFile(args[args.lastIndexOf("-o") + 1].replace("subtitle:", "").replace("%(ext)s", "en.json3"), JSON.stringify(captions));
				return { stdout: "", stderr: "" };
			}
			const downloads = args.includes("--match-filter");
			// A section of a video that is not live: yt-dlp writes it itself, and says what it got.
			if (downloads && info !== live) await fs.writeFile(args[args.indexOf("-o") + 1].replace("%(ext)s", "m4a"), "media");
			return { stdout: downloads && info === live ? "" : JSON.stringify(info), stderr: "" };
		}
		if (tool === "ffmpeg") await fs.writeFile(args.at(-1) as string, args.join(" "));
		return { stdout: "", stderr: "" };
	};
	const fetchImpl = (async (address: string) => {
		if (!address.endsWith(".m3u8")) return new Response("sound");
		const first = Math.max(0, segments - 60);
		return new Response(`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${first}\n${Array.from({ length: segments - first }, (_, i) => `#EXTINF:5.0,\n${first + i}.ts\n`).join("")}`);
	}) as unknown as typeof fetch;
	/** One word is said every 10 seconds of the stream: its second. The range heard is the last one read. */
	const hearImpl = (async (_url: string, init: RequestInit) => {
		const form = init.body as FormData;
		asked.push({ language: form.get("language"), prompt: form.get("prompt") });
		const { start, length } = heard.at(-1)!;
		const words = [];
		for (let at = Math.ceil(start / 10) * 10; at < start + length; at += 10) words.push({ word: `at${at}`, start: at - start, end: at - start + 0.5 });
		return Response.json({ words });
	}) as unknown as typeof fetch;
	let deps: Parameters<typeof handleLinkTranscript>[1];
	const read = async (body: Record<string, unknown>, env: Record<string, string> = KEY) => {
		const { status, body: answer } = await handleLinkTranscript({ url, ...body }, { ...deps, env });
		return { status, ...(answer as { error?: string; origin?: string; live?: true; language?: string; coverage?: { start: number; end: number }[]; cues?: { text: string; start: number; end: number }[] }) };
	};

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "link-transcript-"));
		[info, segments, runs, heard, asked] = [live, 100, [], [], []];
		forgetLinks();
		forgetLive();
		deps = {
			workspace: path.join(root, "ws"), filesRoot: path.join(root, "files"), signal: new AbortController().signal, runner, fetchImpl, hearImpl,
			encode: async (file) => {
				const args = await fs.readFile(file, "utf8");
				if (args === "media") {
					const [, from, to] = /\*([\d.]+)-([\d.]+)/.exec(runs.at(-1)!.join(" "))!.map(Number);
					heard.push({ start: from, length: to - from });
				}
				return { audio: new Uint8Array([1]), silences: [] };
			},
		};
	});
	afterEach(() => fs.rm(root, { recursive: true, force: true }));
	/** The stream's range that is fetched is known from the call, not from the made-up sound. */
	const hearing = (start: number, end: number) => heard.push({ start, length: end - start });

	test("a running stream is heard, in its own seconds; reading on sends only what is new", async () => {
		hearing(440, 500);
		const first = await read({ last: 60, language: "id" });
		expect(first).toMatchObject({ status: 200, origin: "heard", live: true, language: "id", coverage: [{ start: 440, end: 500 }] });
		expect(first.cues!.map(({ text, start }) => [text, start])).toEqual([["at440", 440], ["at450", 450], ["at460", 460], ["at470", 470], ["at480", 480], ["at490", 490]]);
		expect(asked).toEqual([{ language: "id", prompt: null }]);

		// The same part costs nothing more; 30 seconds later, only those are new.
		expect((await read({ start: 450, end: 470, language: "id" })).cues!.map(({ text }) => text)).toEqual(["at450", "at460"]);
		expect(asked).toHaveLength(1);
		segments = 106;
		hearing(498, 530);
		const on = await read({ start: 440, language: "id" });
		expect(on.coverage).toEqual([{ start: 440, end: 530 }]);
		expect(on.cues!.map(({ text }) => text)).toEqual(["at440", "at450", "at460", "at470", "at480", "at490", "at500", "at510", "at520"]);
		expect(asked).toHaveLength(2);
		// Nothing is left in the person's folder.
		expect(await fs.readdir(path.join(root, "files")).catch(() => [])).toEqual([]);
	});

	test("without a key it says which are needed, before anything is fetched", async () => {
		expect(await read({ last: 60 }, LAN)).toEqual({ status: 409, error: NEEDS_KEY });
		expect(runs).toEqual([]);
		// Found to be live on the way: the same answer.
		expect(await read({}, LAN)).toEqual({ status: 409, error: NEEDS_KEY });
	});

	test("a video's captions are read once and need no key; without captions a part of it is heard", async () => {
		info = video;
		const whole = await read({}, LAN);
		expect(whole).toMatchObject({ status: 200, origin: "auto", language: "en" });
		expect(whole.live).toBeUndefined();
		expect(whole.cues!.map(({ text }) => text)).toEqual(["We won", "Good night"]);
		const asks = runs.length;
		expect((await read({ start: 20, end: 40 }, LAN)).cues!.map(({ text }) => text)).toEqual(["Good night"]);
		expect(runs).toHaveLength(asks);

		forgetLinks();
		info = { ...video, automatic_captions: {} };
		expect((await read({})).error).toContain("captions unavailable");
		expect((await read({ start: 5, end: 35 }, LAN)).error).toContain("speech-to-text key");
		expect(asked).toEqual([]);
		const part = await read({ start: 5, end: 35 });
		expect(part).toMatchObject({ status: 200, origin: "heard", coverage: [{ start: 5, end: 35 }] });
		expect(part.live).toBeUndefined();
		expect(part.cues!.map(({ text }) => text)).toEqual(["at10", "at20", "at30"]);
	});

	test("what cannot be asked is refused", async () => {
		expect((await read({ last: 60, start: 5 })).error).toBe("give last, or start and end");
		expect((await read({ last: 7200 })).status).toBe(400);
		expect((await read({ start: 30, end: 20 })).status).toBe(400);
		expect((await read({ url: "file:///x" })).status).toBe(400);
		expect((await read({ projectId: "../x" })).status).toBe(400);
		expect((await read({ start: 0, end: 5000 })).error).toBe("At most an hour can be heard at once. Pass a shorter part.");
		forgetLive();
		info = video;
		expect((await read({ last: 60 })).error).toContain("last needs a live stream");
	});

	test("over MCP, read_link gives the lines, or only where something is said", async () => {
		info = video;
		const call = async (args: Record<string, unknown>) => {
			const request = new Request("http://127.0.0.1:3117/api/mcp", {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_link", arguments: { url, ...args } } }),
			});
			return (await (await handleMcp(request, deps.workspace, { words: { env: LAN }, runner, filesRoot: deps.filesRoot, jobWaitMs: 5000 })).json()).result;
		};
		const { structuredContent } = await call({});
		expect(structuredContent).toMatchObject({ kind: "link", status: "done", result: { title: "Talk", origin: "auto", duration: 60 } });
		expect(structuredContent.message).toContain("submit_draft");
		expect(structuredContent.result.text).toContain("We won");
		expect((await call({ find: "night" })).structuredContent.result.text).toContain("1 exact");
		expect((await call({ from: 20 })).structuredContent.result.text).not.toContain("We won");
		expect((await call({ find: "!" })).isError).toBe(true);
	});
});

test("a caption without word times has them spread over it", () => {
	expect(transcriptWords({ cues: [{ text: "a b", start: 2, end: 4 }] })).toEqual([{ text: "a", start: 2, end: 3 }, { text: "b", start: 3, end: 4 }]);
});

test("the CLI's transcript command does not load the editor's wasm", () => {
	expect(importChain("transcription/link-transcript.ts", ["opencut-wasm", "core/index.ts"])).toBeNull();
});
