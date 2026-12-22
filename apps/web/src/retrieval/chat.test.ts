import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleMcp } from "@/agent/mcp";
import { forgetLinks, handleLinkTranscript, linkTranscriptRequest } from "@/transcription/link-transcript";
import { CHAT_LATER, chatMessageOf, NO_CHAT } from "./chat";
import { busyMoments, type ChatMessage } from "./chat-moments";
import type { Runner } from "./server";

const said = (ms: number, runs: unknown[], more: Record<string, unknown> = {}, kind = "liveChatTextMessageRenderer") => JSON.stringify({ replayChatItemAction: {
	videoOffsetTimeMsec: String(ms), actions: [{ clickTrackingParams: "x", addChatItemAction: { item: { [kind]: { message: { runs }, authorExternalChannelId: "A", timestampText: { simpleText: "0:01" }, ...more } } } }],
} });

test("a line of the chat file is a viewer's message, with emoji as words; notices and the waiting room are left out", () => {
	const writer = () => 7;
	expect(chatMessageOf(said(61_240, [{ text: "no  way " }, { emoji: { emojiId: "🔥" } }]), writer)).toEqual({ at: 61.2, text: "no way 🔥", by: 7 });
	const face = { emoji: { emojiId: "UC/1", isCustomEmoji: true, shortcuts: [":wow:", ":w:"] } };
	expect(chatMessageOf(said(5000, [face, face, face]), writer)?.text).toBe(":wow:");
	expect(chatMessageOf(said(5000, [{ text: "thanks" }], {}, "liveChatPaidMessageRenderer"), writer)?.text).toBe("thanks");
	expect(chatMessageOf(said(0, [{ text: "when does it start" }], { timestampText: { simpleText: "-3:02" } }), writer)).toBeNull();
	expect(chatMessageOf(said(5000, [{ text: "Live chat replay is on" }], {}, "liveChatViewerEngagementMessageRenderer"), writer)).toBeNull();
	for (const broken of ["", "{", "{}", '{"replayChatItemAction":{"actions":[{}]}}']) expect(chatMessageOf(broken, writer)).toBeNull();
});

/** One message every `every` seconds, each by the next of `people` viewers. */
const chatter = (seconds: number, every: number, people: number): ChatMessage[] =>
	Array.from({ length: Math.floor(seconds / every) }, (_, i) => ({ at: i * every, text: `talk ${i}`, by: i % people }));

describe("the busiest moments", () => {
	test("are where many people write at once, in order, with what they wrote most", () => {
		const reaction = (at: number, texts: string[]) => texts.map((text, i) => ({ at: at + i * 0.5, text, by: 1000 + i }));
		const messages = [...chatter(3600, 4, 50),
			...reaction(3000, Array.from({ length: 30 }, (_, i) => (i % 2 ? "LETS GOOOO" : "lets go!!"))),
			...reaction(1200, ["WKWKWKWK", "wkwkwk", "wkwkwkwkw", "he fell again", "WKWKWK", "again", "no way he did that again", "wkwkwkwk", "lol", "lmao", "again?", "bruh"])];
		const moments = busyMoments(messages);
		expect(moments).toHaveLength(2);
		expect(moments[0].start).toBeGreaterThanOrEqual(1185);
		expect(moments[0].start).toBeLessThanOrEqual(1200);
		expect(moments[0].text).toStartWith("WKWKWKWK ×5 · ");
		expect(moments[0].text).toContain("no way he did that again");
		expect(moments[1]).toMatchObject({ people: 35, times: 7 });
		expect(moments[1].text).toStartWith("lets go!! ×30");
	});

	test("one person flooding the chat, an even chat, and an empty one have none", () => {
		const flood = Array.from({ length: 200 }, (_, i) => ({ at: 600 + i / 10, text: "buy now", by: 9999 }));
		expect(busyMoments([...chatter(1800, 4, 50), ...flood])).toEqual([]);
		expect(busyMoments(chatter(1800, 1, 500))).toEqual([]);
		expect(busyMoments([])).toEqual([]);
	});
});

const url = "https://video.example/watch?v=replay";
const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1", BOPENCUT_YTDLP: "yt-dlp" };

describe("the chat behind a link", () => {
	let root: string;
	/** What the site has: the chat's lines, null without one; `running` is a stream not over yet. */
	let chat: string[] | null;
	let running: boolean;
	let runs: string[][];
	const runner: Runner = async (_tool, args) => {
		runs.push(args);
		if (running) return { stdout: "", stderr: "" };
		if (chat) await fs.writeFile(args[args.indexOf("-o") + 1].replace("%(ext)s", "live_chat.json"), chat.join("\n"));
		return { stdout: `${JSON.stringify({ id: "replay", title: "Match", duration: 1800, extractor_key: "Youtube", webpage_url: url })}\n`, stderr: "" };
	};
	const deps = () => ({ workspace: path.join(root, "ws"), filesRoot: path.join(root, "files"), signal: new AbortController().signal, runner, env: LAN });
	const read = async (more: Record<string, unknown> = {}) => (await handleLinkTranscript({ url, chat: true, ...more }, deps())) as { status: number; body: Record<string, any> };
	const line = (at: number, text: string, by: number) => said(at * 1000, [{ text }], { authorExternalChannelId: `viewer-${by}` });

	beforeEach(async () => {
		forgetLinks();
		root = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-chat-"));
		await fs.mkdir(path.join(root, "files"), { recursive: true });
		[running, runs] = [false, []];
		chat = [...Array.from({ length: 180 }, (_, i) => line(i * 10, `talk ${i}`, i % 40)), ...Array.from({ length: 20 }, (_, i) => line(900 + i / 4, "GOAL", 100 + i))];
	});
	afterEach(() => fs.rm(root, { recursive: true, force: true }));

	test("gives the busiest moments, then any part of it without asking the site again; names of viewers are not in it", async () => {
		const { status, body } = await read();
		expect(status).toBe(200);
		expect(body).toMatchObject({ origin: "chat", source: { title: "Match", duration: 1800 }, coverage: [{ start: 0, end: 1800 }] });
		expect(body.cues).toHaveLength(1);
		expect(body.cues[0].text).toStartWith("GOAL ×20");
		expect(JSON.stringify(body)).not.toContain("viewer-");
		expect((await read({ start: 20, end: 45 })).body.cues).toEqual([{ start: 20, end: 20, text: "talk 2" }, { start: 30, end: 30, text: "talk 3" }, { start: 40, end: 40, text: "talk 4" }]);
		expect(runs).toHaveLength(1);
		// Nothing but the chat is fetched, and a stream still running is passed over instead of followed.
		expect(runs[0]).toContain("--skip-download");
		expect(runs[0][runs[0].indexOf("--match-filter") + 1]).toContain("!is_live");
		expect(await fs.readdir(path.join(root, "files"))).toEqual([]);
	});

	test("a running stream, a video without a chat, and a request that cannot be are said", async () => {
		running = true;
		expect(await read()).toEqual({ status: 502, body: { error: CHAT_LATER } });
		running = false;
		chat = null;
		expect((await read()).body.error).toBe(NO_CHAT);
		chat = ["{}"];
		expect((await read()).body.error).toBe(NO_CHAT);
		expect(linkTranscriptRequest({ url, chat: true, last: 60 })).toHaveProperty("error");
		expect(linkTranscriptRequest({ url, chat: "yes" })).toHaveProperty("error");
	});

	test("over MCP, read_link with chat gives lines: the moments, a part, or the messages with some words", async () => {
		const call = async (args: Record<string, unknown>) => {
			const request = new Request("http://127.0.0.1:3117/api/mcp", {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_link", arguments: { url, chat: true, ...args } } }),
			});
			const answer = await (await handleMcp(request, path.join(root, "ws"), { words: { env: LAN }, runner, filesRoot: path.join(root, "files"), jobWaitMs: 5000 })).json();
			return answer.result.structuredContent.result.text as string;
		};
		expect(await call({})).toMatch(/^900-920 2\d people \([\d.]+x usual\): GOAL ×20/);
		expect(await call({ from: 0, to: 15 })).toBe("0 talk 0\n10 talk 1");
		expect(await call({ find: "talk 17" })).toBe("170 talk 17");
		expect(await call({ find: "nothing" })).toBe("No message has these words.");
		// All of it is long: cut at a size, with where to read on.
		chat = Array.from({ length: 2000 }, (_, i) => line(i, `message number ${i}`, i));
		forgetLinks();
		expect(await call({ from: 0 })).toMatch(/\d+ more: read on with from \d+$/);
	});
});
