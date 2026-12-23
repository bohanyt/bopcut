// Subject cutout through an optional matting tool the person installs (BOPENCUT_CUTOUT). bopcut ships no
// model. ffmpeg cuts the chosen range of a video to an MP4, the command writes a matte video of the same
// length (white where the subject is, black where the background is), and ffmpeg joins the picture and
// the matte into a WebM with transparency: AGENT_FILES_ROOT/cutouts/<name>.webm, lined up with the range
// (second 0 is the range's start). On a track above the original clip, it keeps the subject in front of
// the text and graphics placed between the two. A picture is cut out the same way, into cutouts/<name>.png
// at its own size.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, fileProbeCommand, type Runner, toolsFromEnv, vp9Args } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, probePicture, type Probed, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { fitUpscaled, SQUARE_PICTURE } from "./upscale";
import { agentFilesFolder, relativeOut } from "./voice";

export const cutoutName = /^[\w-]{1,64}$/;
/** The longest range one run cuts out (matting runs on every frame). */
export const MAX_CUTOUT_SECONDS = 30 * 60;
/** How far the matte's length may be from the range's before it would not line up. */
export const CUTOUT_LENGTH_SLACK = 0.1;

export type CutoutInput = ToolSource & {
	/** Names the file: cutouts/<name>.webm, or .png for a picture. */
	name: string;
	/** Source seconds of a video's range (default: the whole file). A picture has none. */
	start?: number;
	end?: number;
	replace: boolean;
};

/** Makes the matte of a video in place of the command; `still` is a picture held for a second. */
export type MatteMaker = (files: { range: string; matte: string; still: boolean }, signal: AbortSignal) => Promise<void>;

/** A picture is cut out at no more than this on its long side; its matte is scaled up to a larger one. */
const MAX_PICTURE_SIDE = { long: 1920, short: 1920 };
/**
 * A picture goes to the command as a second of video. Tools that learn over frames settle in the first
 * ones, so the matte is taken from the middle of it.
 */
const HELD = { fps: 25, seconds: 1, matteAt: 0.5 };

/**
 * Cuts the subject out of a range of a video, or out of a picture, with the configured command (BOPENCUT_CUTOUT), called as
 * `<BOPENCUT_CUTOUT> --in IN.mp4 --matte MATTE.mp4` (a picture as a second of video). A failed, cancelled or timed-out run leaves an
 * earlier file of the same name as it was. A `maker` makes the matte in place of the command (character-cutout.ts).
 */
export async function cutoutCommand(input: CutoutInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_CUTOUT, runner = runHeavyTool, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]), maker, maxSeconds = MAX_CUTOUT_SECONDS,
}: { maker?: MatteMaker; maxSeconds?: number; setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) {
	if (!cutoutName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = !maker && setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!maker && !tool[0]) throw new Error("Set BOPENCUT_CUTOUT to a subject cutout command first (see AGENT.md, subject cutout).");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const ranged = input.start !== undefined || input.end !== undefined;
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const tooLong = `Cut out at most ${maxSeconds / 60} minutes at a time: pass --start and --end.`;
	if (input.end !== undefined && input.end - start > maxSeconds) throw new Error(tooLong);

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "cutouts");

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const run = async (command: string[], args: string[], what: string, settingName: string) => {
			try {
				await runner(command[0], [...command.slice(1), ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(command[0], error, what, settingName);
			}
		};
		const quiet = ["-nostdin", "-hide_banner", "-loglevel", "error"];
		const original = await probePicture(ffprobe, source.file, runner, active, filesRoot);
		if (!original || (!original.still && original.seconds === null)) throw new Error(`No picture in ${source.label}.`);
		if (original.still && ranged) throw new Error(`${source.label} is a picture: leave out --start and --end.`);
		// A whole file longer than one run is refused before anything is encoded.
		if (input.end === undefined && original.seconds !== null && original.seconds - start > maxSeconds) throw new Error(tooLong);
		const ext = original.still ? "png" : "webm";
		const target = path.join(folder, `${input.name}.${ext}`);
		if (!input.replace && await exists(target)) {
			throw new Error(`cutouts/${input.name}.${ext} already exists. Pass --replace to make it again, or choose another --name.`);
		}
		const range = path.join(scratch, "in.mp4"), matte = path.join(scratch, "matte.mp4"), whole = path.join(scratch, "whole.png"), out = path.join(scratch, `cutout.${ext}`);
		const length = input.end === undefined ? maxSeconds : input.end - start;
		// Even sizes for H.264; the tool and the cutout get the same picture.
		const h264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p"];
		let still: Probed | null = null;
		if (original.still) {
			await run(ffmpeg, [...quiet, "-i", source.file, "-map", "0:v:0", "-frames:v", "1", "-vf", SQUARE_PICTURE, "-y", whole], "ffmpeg run that reads the picture", "BOPENCUT_FFMPEG");
			still = await probePicture(ffprobe, whole, runner, active, filesRoot);
			if (!still) throw new Error(`No picture in ${source.label}.`);
			const size = fitUpscaled(still.width, still.height, MAX_PICTURE_SIDE);
			await run(ffmpeg, [...quiet, "-f", "image2", "-pattern_type", "none", "-loop", "1", "-framerate", String(HELD.fps), "-i", whole, "-t", String(HELD.seconds),
				"-vf", `scale=${size.width}:${size.height}`, ...h264, "-y", range], "ffmpeg run that reads the picture", "BOPENCUT_FFMPEG");
		} else {
			await run(ffmpeg, [...quiet, "-ss", String(start), "-i", source.file, "-t", String(length),
				"-map", "0:v:0", "-an", "-sn", "-dn", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", ...h264, "-y", range], "ffmpeg run that reads the range", "BOPENCUT_FFMPEG");
		}
		const picture = await probePicture(ffprobe, range, runner, active, filesRoot);
		if (!picture || picture.seconds === null) throw new Error(`No picture in ${source.label}${ranged ? " in that range" : ""}.`);
		if (maker) await maker({ range, matte, still: original.still }, active);
		else await run(tool, ["--in", range, "--matte", matte], "subject cutout command", "BOPENCUT_CUTOUT");
		const made = await probePicture(ffprobe, matte, runner, active, filesRoot);
		if (!made || made.seconds === null) throw new Error("The subject cutout command finished without writing a video to --matte.");
		const round2 = (value: number) => Math.round(value * 100) / 100;
		if (Math.abs(made.seconds - picture.seconds) > CUTOUT_LENGTH_SLACK) {
			throw new Error(`The subject cutout command wrote ${round2(made.seconds)} s of matte for ${round2(picture.seconds)} s of video: the cutout would not line up with the source.`);
		}
		// The matte's brightness becomes the picture's opacity: a PNG at the picture's own size, where what was clear
		// stays clear, or a VP9 WebM with transparency.
		if (still) await run(ffmpeg, [...quiet, "-i", whole, "-ss", String(HELD.matteAt), "-i", matte, "-filter_complex",
			`[0:v]format=rgba,split[picture][own];[own]alphaextract[clear];[1:v]scale=${still.width}:${still.height},format=gray,setpts=PTS-STARTPTS[matte];` +
			"[clear][matte]blend=all_mode=multiply[shape];[picture][shape]alphamerge[cutout]", "-map", "[cutout]", "-frames:v", "1", "-y", out],
		"ffmpeg run that makes the cutout", "BOPENCUT_FFMPEG");
		else await run(ffmpeg, [...quiet, "-i", range, "-i", matte, "-filter_complex",
			`[1:v]scale=${picture.width}:${picture.height},format=gray[matte];[0:v][matte]alphamerge,format=yuva420p[cutout]`, "-map", "[cutout]", "-an",
			...vp9Args("cutout"), "-y", out],
		"ffmpeg run that makes the cutout", "BOPENCUT_FFMPEG");
		if (!await probePicture(ffprobe, out, runner, active, filesRoot)) throw new Error("ffmpeg finished without writing the cutout.");
		// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(out, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		const cutout = relativeOut(base, target);
		const round = (value: number) => Math.round(value * 1000) / 1000;
		const asset = { path: cutout, type: still ? "image" as const : "video" as const, name: `${input.name} cutout` };
		if (still) return { cutout, source: source.label, width: still.width, height: still.height, asset };
		return {
			cutout, source: source.label, start: round(start), end: round(start + picture.seconds), duration: round(picture.seconds),
			width: picture.width, height: picture.height,
			asset,
		};
	});
}
