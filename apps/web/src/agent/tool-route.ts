// Separate voice, Cut out subject and Reduce noise from the editor: a clip's source range, run through the
// optional command the server has (BOPENCUT_SEPARATE, BOPENCUT_CUTOUT) into separated/clip-<hash>.voice.wav
// and .background.wav, or cutouts/clip-<hash>.webm, or through FFmpeg (or the voice noise reduction command,
// BOPENCUT_DENOISE_AI, for the strength "ai") into denoised/clip-<hash>-<strength>.wav, under AGENT_FILES_ROOT. The editor then imports the files and lays them beside the clip. A run takes a background job slot, like the server's other FFmpeg work,
// and stops when the editor cancels the request.
import { createHash } from "node:crypto";
import { runBackgroundProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { cutoutCommand, MAX_CUTOUT_SECONDS } from "./cutout";
import { DENOISE_AI, denoiseCommand, isDenoiseChoice, MAX_DENOISE_SECONDS } from "./denoise";
import { MAX_SEPARATE_SECONDS, separateCommand } from "./separate";
import { readJsonLimited, TOO_LARGE } from "./request-body";

const ID = /^[\w-]{1,128}$/;
const TOOLS = {
	separate: { env: "BOPENCUT_SEPARATE", maxSeconds: MAX_SEPARATE_SECONDS, run: separateCommand, failed: "The voice could not be separated." },
	cutout: { env: "BOPENCUT_CUTOUT", maxSeconds: MAX_CUTOUT_SECONDS, run: cutoutCommand, failed: "The subject could not be cut out." },
	// FFmpeg's own filter: always there. Its "ai" strength runs BOPENCUT_DENOISE_AI.
	denoise: { env: null, maxSeconds: MAX_DENOISE_SECONDS, run: denoiseCommand, failed: "The noise could not be reduced." },
};
/** The voice noise reduction command, for Reduce noise's "ai" strength. */
const DENOISE_AI_ENV = "BOPENCUT_DENOISE_AI";
export type EditorTool = keyof typeof TOOLS;

/**
 * Whether the tool's command is set (the editor shows its menu item only then); FFmpeg's tools always are.
 * Reduce noise also says whether its "ai" strength is set up (`ai`, from BOPENCUT_DENOISE_AI).
 */
export function handleToolGet(tool: EditorTool, setting = envOf(tool), aiSetting = process.env[DENOISE_AI_ENV]): Response {
	return Response.json({
		available: TOOLS[tool].env === null || Boolean(setting?.trim()),
		...(tool === "denoise" && { ai: Boolean(aiSetting?.trim()) }),
	}, { headers: { "Cache-Control": "no-store" } });
}

const envOf = (tool: EditorTool) => {
	const name = TOOLS[tool].env;
	return name === null ? undefined : process.env[name];
};

/** The same range of the same media gets the same name: running it again replaces its files. */
export function clipOutputName(projectId: string, mediaId: string, start: number, end: number): string {
	return `clip-${createHash("sha256").update(`${projectId}\n${mediaId}\n${start}\n${end}`).digest("hex").slice(0, 16)}`;
}

/** `{projectId, mediaId, start, end}` (source seconds) to the CLI's answer for the tool, or `{error}`. */
export async function handleToolPost(req: Request, tool: EditorTool, { filesRoot, setting = tool === "denoise" ? process.env[DENOISE_AI_ENV] : envOf(tool), runner, ffmpeg, ffprobe }: {
	/** The tool's command; for Reduce noise, the "ai" strength's (BOPENCUT_DENOISE_AI). */
	filesRoot: string; setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[];
}): Promise<Response> {
	const { maxSeconds, run, failed } = TOOLS[tool];
	// Four short fields.
	const read = await readJsonLimited(req, 64 * 1024);
	const body: unknown = read === TOO_LARGE ? null : read;
	const { projectId, mediaId, start, end, strength } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	if (typeof projectId !== "string" || !ID.test(projectId) || typeof mediaId !== "string" || !ID.test(mediaId) ||
		typeof start !== "number" || !(start >= 0) || typeof end !== "number" || !(end > start) || end - start > maxSeconds) {
		return Response.json({ error: "Pass projectId, mediaId, and start and end in seconds of the source." }, { status: 400 });
	}
	if (tool === "denoise" ? !isDenoiseChoice(strength) : strength !== undefined) {
		return Response.json({ error: "Pass a strength of light, medium, strong or ai for Reduce noise only." }, { status: 400 });
	}
	if (tool === "denoise" && strength === DENOISE_AI && !setting?.trim()) {
		return Response.json({ error: "Set BOPENCUT_DENOISE_AI to a voice noise reduction command first (see AGENT.md, noise reduction)." }, { status: 400 });
	}
	// Each strength is its own file, so trying another does not replace the one on the timeline.
	const name = clipOutputName(projectId, mediaId, start, end) + (tool === "denoise" ? `-${strength as string}` : "");
	const background: Runner = (command, args, signal, root) => runBackgroundProcess(command, args, signal ?? req.signal, root ?? filesRoot);
	try {
		const result = await run({ name, projectId, media: mediaId, start, end, replace: true, ...(isDenoiseChoice(strength) && { strength }) },
			filesRoot, req.signal, { setting, runner: runner ?? background, ...(ffmpeg && { ffmpeg }), ...(ffprobe && { ffprobe }) });
		return Response.json(result, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (req.signal.aborted) return Response.json({ error: "Cancelled." }, { status: 499 });
		return Response.json({ error: error instanceof Error ? error.message : failed }, { status: 400 });
	}
}
