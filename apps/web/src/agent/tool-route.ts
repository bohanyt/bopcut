// Separate voice, Cut out subject, Upscale, Make 3D model, Add a skeleton and Reduce noise from the editor: a
// clip's source range (or a picture or 3D model), run through the optional command the server has (BOPENCUT_SEPARATE,
// BOPENCUT_CUTOUT, BOPENCUT_UPSCALE, BOPENCUT_IMAGE_TO_3D, BOPENCUT_AUTO_RIG) into separated/clip-<hash>.voice.wav and .background.wav,
// cutouts/clip-<hash>.webm (.png), upscaled/clip-<hash>-x<scale>.mp4 (.png) or models/clip-<hash>.glb, or through FFmpeg (or the voice noise reduction command,
// BOPENCUT_DENOISE_AI, for the strength "ai") into denoised/clip-<hash>-<strength>.wav, or, for Remove a logo or text, into
// cleaned/clip-<hash>-<fill>-<area>.mp4 (.png; the preview of a background: clip-<hash>-background.png), or, for Reverse, into
// reversed/clip-<hash>.mp4, or, for Stabilize, into stabilized/clip-<hash>-<strength>[-edges].mp4, under AGENT_FILES_ROOT. The editor then imports the files and lays them beside the clip. A run takes a background job slot, like the server's other FFmpeg work,
// and stops when the editor cancels the request.
import { createHash } from "node:crypto";
import { runBackgroundProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { autoRigCommand } from "./auto-rig";
import { cutoutCommand, MAX_CUTOUT_SECONDS } from "./cutout";
import { DENOISE_AI, denoiseCommand, type DenoiseChoice, isDenoiseChoice, MAX_DENOISE_SECONDS } from "./denoise";
import { imageTo3dCommand } from "./image-to-3d";
import { MAX_SEPARATE_SECONDS, separateCommand } from "./separate";
import { FILL_NAMES, isRemoveFill } from "@/editing/remove-area-fill";
import { MAX_REMOVE_SECONDS, removeAreaCommand } from "./remove-area";
import { isUpscaleFactor, MAX_UPSCALE_SECONDS, upscaleCommand } from "./upscale";
import { MAX_REVERSE_SECONDS, reverseCommand } from "./reverse";
import { isStabilizeStrength, MAX_STABILIZE_SECONDS, stabilizeCommand, type StabilizeStrength } from "./stabilize";
import { readJsonLimited, TOO_LARGE } from "./request-body";

const ID = /^[\w-]{1,128}$/;
const TOOLS = {
	// Without its command, bopcut parts them itself (see pause-separate).
	separate: { env: "BOPENCUT_SEPARATE", builtIn: true, maxSeconds: MAX_SEPARATE_SECONDS, run: separateCommand, failed: "The voice could not be separated." },
	cutout: { env: "BOPENCUT_CUTOUT", maxSeconds: MAX_CUTOUT_SECONDS, run: cutoutCommand, failed: "The subject could not be cut out." },
	upscale: { env: "BOPENCUT_UPSCALE", maxSeconds: MAX_UPSCALE_SECONDS, run: upscaleCommand, failed: "The clip could not be upscaled." },
	// A picture only: no range.
	model3d: { env: "BOPENCUT_IMAGE_TO_3D", maxSeconds: 0, run: imageTo3dCommand, failed: "The 3D model could not be made." },
	// A 3D model only: no range.
	rig: { env: "BOPENCUT_AUTO_RIG", maxSeconds: 0, run: autoRigCommand, failed: "The skeleton could not be added." },
	// FFmpeg's own filter: always there. Its "ai" strength runs BOPENCUT_DENOISE_AI.
	denoise: { env: null, maxSeconds: MAX_DENOISE_SECONDS, run: denoiseCommand, failed: "The noise could not be reduced." },
	"remove-area": { env: null, maxSeconds: MAX_REMOVE_SECONDS, run: removeAreaCommand, failed: "The area could not be taken out." },
	reverse: { env: null, maxSeconds: MAX_REVERSE_SECONDS, run: reverseCommand, failed: "The clip could not be reversed." },
	stabilize: { env: null, maxSeconds: MAX_STABILIZE_SECONDS, run: stabilizeCommand, failed: "The clip could not be steadied." },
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
		available: TOOLS[tool].env === null || "builtIn" in TOOLS[tool] || Boolean(setting?.trim()),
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

/**
 * `{projectId, mediaId, start, end}` (source seconds) to the CLI's answer for the tool, or `{error}`. Reduce
 * noise also takes a `strength`; Stabilize a `strength` (light, medium or strong) and `crop` (false keeps the whole picture); Upscale takes a `scale` (2 or 4); Remove a logo or text takes the area and a `fill`, and with the fill background a `preview`;
 * Cut out subject, Upscale and Remove a logo or text take no range for a picture; Make 3D model
 * takes a picture and Add a skeleton a 3D model, never a range.
 */
export async function handleToolPost(req: Request, tool: EditorTool, { filesRoot, setting = tool === "denoise" ? process.env[DENOISE_AI_ENV] : envOf(tool), runner, ffmpeg, ffprobe }: {
	/** The tool's command; for Reduce noise, the "ai" strength's (BOPENCUT_DENOISE_AI). */
	filesRoot: string; setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[];
}): Promise<Response> {
	const { maxSeconds, run, failed } = TOOLS[tool];
	// A few short fields.
	const read = await readJsonLimited(req, 64 * 1024);
	const body: unknown = read === TOO_LARGE ? null : read;
	const { projectId, mediaId, start, end, strength, scale, x, y, width, height, fill, preview, follow, crop } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	// A picture has no range to cut out, to upscale or to make a model of, and a 3D model none to give a skeleton.
	const picture = (tool === "cutout" || tool === "upscale" || tool === "remove-area" || tool === "model3d" || tool === "rig") && start === undefined && end === undefined;
	if (tool === "model3d" && !picture) return Response.json({ error: "Pass projectId and mediaId of a picture, with no range." }, { status: 400 });
	if (tool === "rig" && !picture) return Response.json({ error: "Pass projectId and mediaId of a 3D model, with no range." }, { status: 400 });
	if (typeof projectId !== "string" || !ID.test(projectId) || typeof mediaId !== "string" || !ID.test(mediaId) || (!picture &&
		(typeof start !== "number" || !(start >= 0) || typeof end !== "number" || !(end > start)))) {
		return Response.json({ error: "Pass projectId, mediaId, and start and end in seconds of the source." }, { status: 400 });
	}
	if (!picture && (end as number) - (start as number) > maxSeconds) {
		return Response.json({ error: `This runs on at most ${maxSeconds / 60} minutes at a time: split the clip first.` }, { status: 400 });
	}
	if (tool === "stabilize" ? !isStabilizeStrength(strength) || (crop !== undefined && typeof crop !== "boolean") : crop !== undefined) {
		return Response.json({ error: "Pass a strength of light, medium or strong, and crop as true or false, for Stabilize only." }, { status: 400 });
	}
	if (tool === "denoise" ? !isDenoiseChoice(strength) : tool !== "stabilize" && strength !== undefined) {
		return Response.json({ error: "Pass a strength of light, medium, strong or ai for Reduce noise only." }, { status: 400 });
	}
	if (tool === "upscale" ? !isUpscaleFactor(scale) : scale !== undefined) {
		return Response.json({ error: "Pass a scale of 2 or 4 for Upscale only." }, { status: 400 });
	}
	const sides = [x, y, width, height];
	const removes = tool === "remove-area";
	if (removes ? !sides.every((side) => typeof side === "number" && side >= 0) || !isRemoveFill(fill) : [...sides, fill].some((value) => value !== undefined)) {
		return Response.json({ error: "Pass x, y, width and height in pixels and a fill of " + FILL_NAMES + " for Remove a logo or text only." }, { status: 400 });
	}
	if (preview !== undefined && !(typeof preview === "boolean" && fill === "background")) {
		return Response.json({ error: "Pass preview as true or false with the fill background only." }, { status: 400 });
	}
	if (follow !== undefined && !(removes && !picture && typeof follow === "number" && follow >= 0)) {
		return Response.json({ error: "Pass follow in seconds of the source, for Remove a logo or text of a video only." }, { status: 400 });
	}
	if (tool === "denoise" && strength === DENOISE_AI && !setting?.trim()) {
		return Response.json({ error: "Set BOPENCUT_DENOISE_AI to a voice noise reduction command first (see AGENT.md, noise reduction)." }, { status: 400 });
	}
	// Each strength, scale or area is its own file, so trying another does not replace the one on the timeline. A
	// preview is looked at once: the next one of the clip takes its place.
	const name = clipOutputName(projectId, mediaId, picture ? -1 : start as number, picture ? -1 : end as number) +
		(tool === "denoise" ? `-${strength as string}` : tool === "stabilize" ? `-${strength as string}${crop === false ? "-edges" : ""}` : tool === "upscale" ? `-x${scale as number}` : preview ? "-background" : removes ? `-${fill as string}-${sides.map((side) => Math.round(side as number)).join("-")}${follow === undefined ? "" : `-from-${Math.round((follow as number) * 1000)}`}` : "");
	const background: Runner = (command, args, signal, root) => runBackgroundProcess(command, args, signal ?? req.signal, root ?? filesRoot);
	try {
		const result = await run({
			name, projectId, media: mediaId, ...(!picture && { start: start as number, end: end as number }), replace: true,
			// Checked above for the tool that reads it: Reduce noise's strengths, or Stabilize's (the same, without ai).
			...(isDenoiseChoice(strength) && { strength: strength as Extract<DenoiseChoice, StabilizeStrength> }), ...(tool === "upscale" && { scale: scale as number }), ...(crop === false && { crop }),
			area: { x: x as number, y: y as number, width: width as number, height: height as number }, ...(isRemoveFill(fill) && { fill }), ...(preview === true && { preview }), ...(follow !== undefined && { follow: follow as number }),
		}, filesRoot, req.signal, { setting, runner: runner ?? background, ...(ffmpeg && { ffmpeg }), ...(ffprobe && { ffprobe }) });
		return Response.json(result, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (req.signal.aborted) return Response.json({ error: "Cancelled." }, { status: 499 });
		return Response.json({ error: error instanceof Error ? error.message : failed }, { status: 400 });
	}
}
