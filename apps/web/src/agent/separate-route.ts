// Separate voice from the editor: a clip's source range, split by the voice separation command
// (BOPENCUT_SEPARATE) into separated/clip-<hash>.voice.wav and .background.wav under AGENT_FILES_ROOT.
// The editor then imports both parts and lays them under the clip. The run takes a background job slot,
// like the server's other FFmpeg work, and stops when the editor cancels the request.
import { createHash } from "node:crypto";
import { runBackgroundProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { MAX_SEPARATE_SECONDS, separateCommand } from "./separate";

const ID = /^[\w-]{1,128}$/;

/** Whether a voice separation command is set (the editor shows Separate voice only then). */
export function handleSeparateGet(setting = process.env.BOPENCUT_SEPARATE): Response {
	return Response.json({ available: Boolean(setting?.trim()) }, { headers: { "Cache-Control": "no-store" } });
}

/** The same range of the same media gets the same name: separating it again replaces its files. */
export function separatedName(projectId: string, mediaId: string, start: number, end: number): string {
	return `clip-${createHash("sha256").update(`${projectId}\n${mediaId}\n${start}\n${end}`).digest("hex").slice(0, 16)}`;
}

/** `{projectId, mediaId, start, end}` (source seconds) to the CLI's separate answer, or `{error}`. */
export async function handleSeparatePost(req: Request, { filesRoot, setting = process.env.BOPENCUT_SEPARATE, runner, ffmpeg }: {
	filesRoot: string; setting?: string; runner?: Runner; ffmpeg?: string[];
}): Promise<Response> {
	const body: unknown = await req.json().catch(() => null);
	const { projectId, mediaId, start, end } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	if (typeof projectId !== "string" || !ID.test(projectId) || typeof mediaId !== "string" || !ID.test(mediaId) ||
		typeof start !== "number" || !(start >= 0) || typeof end !== "number" || !(end > start) || end - start > MAX_SEPARATE_SECONDS) {
		return Response.json({ error: "Pass projectId, mediaId, and start and end in seconds of the source." }, { status: 400 });
	}
	const background: Runner = (command, args, signal, root) => runBackgroundProcess(command, args, signal ?? req.signal, root ?? filesRoot);
	try {
		const result = await separateCommand({ name: separatedName(projectId, mediaId, start, end), projectId, media: mediaId, start, end, replace: true },
			filesRoot, req.signal, { setting, runner: runner ?? background, ...(ffmpeg && { ffmpeg }) });
		return Response.json(result, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (req.signal.aborted) return Response.json({ error: "Cancelled." }, { status: 499 });
		return Response.json({ error: error instanceof Error ? error.message : "The voice could not be separated." }, { status: 400 });
	}
}
