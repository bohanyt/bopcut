// The live chat of a stream that is over, as the site keeps it with the replay (#205): read with yt-dlp, no video
// is downloaded, and nothing is stored. Server only.
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { ChatMessage } from "./chat-moments";
import { Cancelled } from "./jobs";
import { assertPublicUrl } from "./net";
import { withToolScratch } from "./process";
import { defaultRunner, parseInfo, type Probe, type RetrievalDeps, runTool, toolsFromEnv, ytDlpJobArgs } from "./server";
import { RetrievalError } from "./server-errors";

export const NO_CHAT = "This video has no live chat to read. Only the replay of a stream has one, and only when its chat was left on.";
export const CHAT_LATER = "The chat of a stream can be read once the stream is over and its replay is up.";

type Run = { text?: unknown; emoji?: { emojiId?: unknown; shortcuts?: unknown[]; isCustomEmoji?: unknown } };

/** One line of the chat file: the message of a viewer, or null for everything else (joins, deletions, notices). */
export function chatMessageOf(line: string, writer: (id: string) => number): ChatMessage | null {
	let read;
	try {
		read = JSON.parse(line)?.replayChatItemAction;
	} catch {
		return null;
	}
	for (const action of Array.isArray(read?.actions) ? read.actions : []) {
		const item = action?.addChatItemAction?.item;
		const said = item?.liveChatTextMessageRenderer ?? item?.liveChatPaidMessageRenderer;
		// Written while waiting for the stream to start: they all stand at 0.
		if (!said || String(said.timestampText?.simpleText ?? "").startsWith("-")) continue;
		const text = (Array.isArray(said.message?.runs) ? (said.message.runs as Run[]) : []).map((run) =>
			typeof run?.text === "string" ? run.text : String((run?.emoji?.isCustomEmoji ? run.emoji.shortcuts?.[0] : run?.emoji?.emojiId) ?? "")).join("").replace(/\s+/g, " ").replace(/(:[\w-]+:)(?: ?\1)+/g, "$1").trim().slice(0, 300);
		const at = Number(read.videoOffsetTimeMsec) / 1000;
		if (text && Number.isFinite(at) && at >= 0) return { at: Math.round(at * 10) / 10, text, by: writer(String(said.authorExternalChannelId ?? said.authorName?.simpleText ?? "")) };
	}
	return null;
}

/** Every message of the replay's chat, in seconds of the video. */
export async function readChat(url: string, deps: RetrievalDeps & { workspace?: string; progress?: (stage: string) => void }): Promise<{ info: Probe; messages: ChatMessage[] }> {
	await assertPublicUrl(url, deps.env, undefined, deps.signal);
	const tools = deps.tools ?? toolsFromEnv(deps.env);
	deps.progress?.("reading the chat");
	return withToolScratch(deps.signal, deps.filesRoot, async (dir, signal) => {
		const template = path.join(dir, "chat.%(ext)s");
		const stdout = await runTool(deps.runner ?? defaultRunner, tools.ytdlp, [
			...ytDlpJobArgs(), "--skip-download", "--no-playlist", "--playlist-items", "1", "--ignore-no-formats-error", "--no-progress",
			// The chat of a running stream would be followed until it ends.
			"--match-filter", "!is_live & live_status!=?is_upcoming", "--write-subs", "--sub-langs", "live_chat", "--no-simulate",
			"-O", "%(.{id,title,duration,webpage_url,extractor_key})j", "-o", template, "-o", `subtitle:${template}`,
			...(tools.cookiesFromBrowser ? ["--cookies-from-browser", tools.cookiesFromBrowser] : []), "--", url,
		], "yt-dlp", signal, deps.filesRoot, deps.workspace);
		const info = parseInfo(stdout);
		if (!info) throw new RetrievalError(CHAT_LATER);
		const file = path.join(dir, "chat.live_chat.json");
		if (!(await fs.stat(file).then((stat) => stat.isFile(), () => false))) throw new RetrievalError(NO_CHAT);
		const writers = new Map<string, number>();
		const writer = (id: string) => {
			if (!writers.has(id)) writers.set(id, writers.size);
			return writers.get(id)!;
		};
		const messages: ChatMessage[] = [];
		// A long stream's file is hundreds of megabytes: it is read a line at a time.
		for await (const line of createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Number.POSITIVE_INFINITY })) {
			if (signal.aborted) throw new Cancelled("chat");
			const message = chatMessageOf(line, writer);
			if (message) messages.push(message);
		}
		if (!messages.length) throw new RetrievalError(NO_CHAT);
		return { info, messages };
	}, deps.workspace);
}
