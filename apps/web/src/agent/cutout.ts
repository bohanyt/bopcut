// Subject cutout through an optional matting tool the person installs (BOPENCUT_CUTOUT). bopcut ships no
// model. ffmpeg cuts the chosen range of a video to an MP4, the command writes a matte video of the same
// length (white where the subject is, black where the background is), and ffmpeg joins the picture and
// the matte into a WebM with transparency: AGENT_FILES_ROOT/cutouts/<name>.webm, lined up with the range
// (second 0 is the range's start). On a track above the original clip, it keeps the subject in front of
// the text and graphics placed between the two.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, fileProbeCommand, type Runner, toolsFromEnv, vp9Args } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const cutoutName = /^[\w-]{1,64}$/;
/** The longest range one run cuts out (matting runs on every frame). */
export const MAX_CUTOUT_SECONDS = 30 * 60;
/** How far the matte's length may be from the range's before it would not line up. */
export const CUTOUT_LENGTH_SLACK = 0.1;

export type CutoutInput = ToolSource & {
	/** Names the file: cutouts/<name>.webm. */
	name: string;
	/** Source seconds of the range (default: the whole file). */
	start?: number;
	end?: number;
	replace: boolean;
};

type Picture = { seconds: number; width: number; height: number };

/** A video's length and size, or null when the file is missing or has no picture. */
async function probePicture(ffprobe: string[], file: string, runner: Runner, signal: AbortSignal, filesRoot: string): Promise<Picture | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile() || stat.size === 0) return null;
	let stdout: string;
	try {
		({ stdout } = await runner(ffprobe[0], [...ffprobe.slice(1), "-v", "error", "-select_streams", "v:0",
			"-show_entries", "stream=width,height,duration:format=duration", "-of", "json", file], signal, filesRoot));
	} catch (error) {
		if (error instanceof Cancelled || signal.aborted) throw error;
		if ((error as NodeJS.ErrnoException).code === "ENOENT") throw toolFailure(ffprobe[0], error, "ffprobe", "BOPENCUT_FFPROBE");
		return null;
	}
	let info: { streams?: { width?: number; height?: number; duration?: string }[]; format?: { duration?: string } };
	try {
		info = JSON.parse(stdout);
	} catch {
		return null;
	}
	const stream = info.streams?.[0];
	// WebM keeps the length on the file, MP4 on the stream too.
	const seconds = Number(stream?.duration ?? info.format?.duration);
	if (!stream?.width || !stream.height || !(seconds > 0)) return null;
	return { seconds, width: stream.width, height: stream.height };
}

/**
 * Cuts the subject out of a range of a video with the configured command (BOPENCUT_CUTOUT), called as
 * `<BOPENCUT_CUTOUT> --in IN.mp4 --matte MATTE.mp4`. A failed, cancelled or timed-out run leaves an
 * earlier file of the same name as it was.
 */
export async function cutoutCommand(input: CutoutInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_CUTOUT, runner = runProcess, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: { setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) {
	if (!cutoutName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!tool[0]) throw new Error("Set BOPENCUT_CUTOUT to a subject cutout command first (see AGENT.md, subject cutout).");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const tooLong = `Cut out at most ${MAX_CUTOUT_SECONDS / 60} minutes at a time: pass --start and --end.`;
	if (input.end !== undefined && input.end - start > MAX_CUTOUT_SECONDS) throw new Error(tooLong);

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "cutouts");
	const target = path.join(folder, `${input.name}.webm`);
	if (!input.replace && await exists(target)) {
		throw new Error(`cutouts/${input.name}.webm already exists. Pass --replace to make it again, or choose another --name.`);
	}

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const run = async (command: string[], args: string[], what: string, settingName: string) => {
			try {
				await runner(command[0], [...command.slice(1), ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(command[0], error, what, settingName);
			}
		};
		const original = await probePicture(ffprobe, source.file, runner, active, filesRoot);
		if (!original) throw new Error(`No picture in ${source.label}.`);
		// A whole file longer than one run is refused before anything is encoded.
		if (input.end === undefined && original.seconds - start > MAX_CUTOUT_SECONDS) throw new Error(tooLong);
		const range = path.join(scratch, "in.mp4"), matte = path.join(scratch, "matte.mp4"), out = path.join(scratch, "cutout.webm");
		const length = input.end === undefined ? MAX_CUTOUT_SECONDS : input.end - start;
		// Even sizes for H.264; the tool and the cutout get the same picture.
		await run(ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error", "-ss", String(start), "-i", source.file, "-t", String(length),
			"-map", "0:v:0", "-an", "-sn", "-dn", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12",
			"-pix_fmt", "yuv420p", "-y", range], "ffmpeg run that reads the range", "BOPENCUT_FFMPEG");
		const picture = await probePicture(ffprobe, range, runner, active, filesRoot);
		if (!picture) throw new Error(`No picture in ${source.label}${input.start !== undefined || input.end !== undefined ? " in that range" : ""}.`);
		await run(tool, ["--in", range, "--matte", matte], "subject cutout command", "BOPENCUT_CUTOUT");
		const made = await probePicture(ffprobe, matte, runner, active, filesRoot);
		if (!made) throw new Error("The subject cutout command finished without writing a video to --matte.");
		const round2 = (value: number) => Math.round(value * 100) / 100;
		if (Math.abs(made.seconds - picture.seconds) > CUTOUT_LENGTH_SLACK) {
			throw new Error(`The subject cutout command wrote ${round2(made.seconds)} s of matte for ${round2(picture.seconds)} s of video: the cutout would not line up with the source.`);
		}
		// The matte's brightness becomes the picture's opacity, kept in a VP9 WebM with transparency.
		await run(ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error", "-i", range, "-i", matte, "-filter_complex",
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
		return {
			cutout, source: source.label, start: round(start), end: round(start + picture.seconds), duration: round(picture.seconds),
			width: picture.width, height: picture.height,
			asset: { path: cutout, type: "video" as const, name: `${input.name} cutout` },
		};
	});
}
