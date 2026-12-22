// Read aloud from the editor (#1716): a text clip's words or typed ones, spoken by the text-to-speech command the
// server has (BOPENCUT_TTS, as `agent voice` uses) or the service of the key saved in Setup, into
// voice/speech-<hash>.wav under AGENT_FILES_ROOT, with its word times when there are any. The editor then imports
// the file and lays it on the timeline. A command takes a background job slot, like the server's other tools, and
// a run stops when the editor cancels the request.
import { createHash } from "node:crypto";
import { runBackgroundProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { VOICE_NOT_SET_UP, voiceCommand, type VoiceTool, voiceTool } from "./voice";
import { ownVoices } from "./own-voices";
import type { VoiceAvailability } from "./voice-options";

/** The most text one clip sends: a caption or a title, not a script (the agent's `voice` takes those). */
export const MAX_READ_ALOUD_TEXT = 5000;
const noStore = { "Cache-Control": "no-store" };

/** Whether the server can read aloud, and by what (the editor shows Read aloud only then). */
export function handleVoiceGet(tool: VoiceTool | undefined = voiceTool()): Response {
	const by = typeof tool === "string" ? (tool.trim() ? "command" : undefined) : tool?.service;
	return Response.json({ available: by !== undefined, ...(by && { by }) } satisfies VoiceAvailability, { headers: noStore });
}

/** The voices a command of the person's own offers, for the Voice tab: asked only there, since the command may be slow to answer. */
export async function handleOwnVoicesGet(req: Request, tool: VoiceTool | undefined = voiceTool()): Promise<Response> {
	const own = typeof tool === "string" && tool.trim() ? await ownVoices(tool, req.signal).catch(() => null) : null;
	return Response.json(own ?? { voices: [], speed: false }, { headers: noStore });
}

/** The same text in the same voice gets the same file: reading it again replaces it. */
export function speechName(text: string, voice?: string, style?: string, speed?: number): string {
	return `speech-${createHash("sha256").update(voice || style || speed ? JSON.stringify([text, voice, style, ...(speed ? [speed] : [])]) : text).digest("hex").slice(0, 16)}`;
}

/** `{text, voice?, style?, speed?}` to `{path, duration, words?}` of the spoken file, or `{error}`. */
export async function handleVoicePost(req: Request, { filesRoot, tool = voiceTool(), runner, ...hosted }: {
	filesRoot: string; tool?: VoiceTool; runner?: Runner;
} & Omit<NonNullable<Parameters<typeof voiceCommand>[4]>, "runner">): Promise<Response> {
	const read = await readJsonLimited(req, 64 * 1024);
	const body = read === TOO_LARGE || !read || typeof read !== "object" ? {} : (read as Record<string, unknown>);
	const text = typeof body.text === "string" ? body.text.trim() : "";
	if (!text || text.length > MAX_READ_ALOUD_TEXT) {
		return Response.json({ error: `Pass the text to read, up to ${MAX_READ_ALOUD_TEXT} characters.` }, { status: 400 });
	}
	if (!tool || (typeof tool === "string" && !tool.trim())) return Response.json({ error: VOICE_NOT_SET_UP }, { status: 400 });
	let voice = typeof body.voice === "string" ? body.voice : undefined;
	let speed = typeof tool === "string" && typeof body.speed === "number" && body.speed !== 1 ? body.speed : undefined;
	if (typeof tool === "string" && (voice !== undefined || speed !== undefined)) {
		// What the editor remembers may be of another command: this one then speaks in its own voice.
		const own = await ownVoices(tool, req.signal).catch(() => null);
		if (!own?.voices.some(({ id }) => id === voice)) voice = undefined;
		if (!own?.speed) speed = undefined;
	}
	const style = typeof tool === "object" && typeof body.style === "string" ? body.style.trim() : undefined;
	const background: Runner = (command, args, signal, root) => runBackgroundProcess(command, args, signal ?? req.signal, root ?? filesRoot);
	try {
		const result = await voiceCommand({ name: speechName(text, voice, style, speed), text, replace: true, voice, style, speed }, filesRoot, req.signal, tool, { runner: runner ?? background, ...hosted });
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
