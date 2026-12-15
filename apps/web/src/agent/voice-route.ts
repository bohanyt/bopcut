// Read aloud from the editor (#1716): a text clip's words, spoken by the text-to-speech command the server has
// (BOPENCUT_TTS, as `agent voice` uses), into voice/speech-<hash>.wav under AGENT_FILES_ROOT, with its word times
// when the command reports them. The editor then imports the file and lays it under the text. A run takes a
// background job slot, like the server's other tools, and stops when the editor cancels the request.
import { createHash } from "node:crypto";
import { runBackgroundProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { voiceCommand } from "./voice";

/** The most text one clip sends: a caption or a title, not a script (the agent's `voice` takes those). */
export const MAX_READ_ALOUD_TEXT = 5000;
const noStore = { "Cache-Control": "no-store" };

/** Whether the server has a text-to-speech command (the editor shows Read aloud only then). */
export function handleVoiceGet(setting = process.env.BOPENCUT_TTS): Response {
	return Response.json({ available: Boolean(setting?.trim()) }, { headers: noStore });
}

/** The same text gets the same file: reading it again replaces it. */
export function speechName(text: string): string {
	return `speech-${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
}

/** `{text}` to `{path, duration, words?}` of the spoken file, or `{error}`. */
export async function handleVoicePost(req: Request, { filesRoot, setting = process.env.BOPENCUT_TTS, runner }: {
	filesRoot: string; setting?: string; runner?: Runner;
}): Promise<Response> {
	const read = await readJsonLimited(req, 64 * 1024);
	const body = read === TOO_LARGE || !read || typeof read !== "object" ? {} : (read as Record<string, unknown>);
	const text = typeof body.text === "string" ? body.text.trim() : "";
	if (!text || text.length > MAX_READ_ALOUD_TEXT) {
		return Response.json({ error: `Pass the text to read, up to ${MAX_READ_ALOUD_TEXT} characters.` }, { status: 400 });
	}
	if (!setting?.trim()) return Response.json({ error: "Set BOPENCUT_TTS to a text-to-speech command first (see AGENT.md, voice)." }, { status: 400 });
	const background: Runner = (command, args, signal, root) => runBackgroundProcess(command, args, signal ?? req.signal, root ?? filesRoot);
	try {
		const result = await voiceCommand({ name: speechName(text), text, replace: true }, filesRoot, req.signal, setting, runner ?? background);
		return Response.json({
			path: result.path, duration: result.duration,
			...(result.asset.words && { words: result.asset.words }),
			...(result.warnings && { warnings: result.warnings }),
		}, { headers: noStore });
	} catch (error) {
		if (req.signal.aborted) return Response.json({ error: "Cancelled." }, { status: 499 });
		return Response.json({ error: error instanceof Error ? error.message : "The text could not be read aloud." }, { status: 400 });
	}
}
