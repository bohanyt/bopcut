// Upscaling through an optional tool the person installs (BOPENCUT_UPSCALE). bopcut ships no model. For a
// video, ffmpeg cuts the chosen range to an MP4 (with its sound), the command writes the same range 2 or 4
// times as large, and ffmpeg puts the range's sound back: AGENT_FILES_ROOT/upscaled/<name>.mp4, lined up
// with the range (second 0 is the range's start). For a picture, the command gets a PNG and the result is
// upscaled/<name>.png. Results larger than the editor can play smoothly are scaled down to fit (4K UHD for
// video), so a 4x of a 1080p video gives 4K.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const upscaleName = /^[\w-]{1,64}$/;
/** The longest range one run upscales (the model runs on every frame). */
export const MAX_UPSCALE_SECONDS = 10 * 60;
/** How far the result's length may be from the range's before it would not line up. */
export const UPSCALE_LENGTH_SLACK = 0.1;
/** How far the result's shape may be from the source's (as a share of its width to height). */
export const UPSCALE_SHAPE_SLACK = 0.01;
export const UPSCALE_FACTORS = [2, 4] as const;
export type UpscaleFactor = (typeof UPSCALE_FACTORS)[number];
export const isUpscaleFactor = (value: unknown): value is UpscaleFactor => UPSCALE_FACTORS.includes(value as UpscaleFactor);
/** The largest video an upscale keeps (long and short side): bigger results are scaled down to fit. */
export const MAX_UPSCALED_VIDEO = { long: 3840, short: 2160 };
/** The largest picture an upscale keeps: room to zoom in on it in a 4K export. */
export const MAX_UPSCALED_IMAGE = { long: 8192, short: 8192 };

export type UpscaleInput = ToolSource & {
	/** Names the file: upscaled/<name>.mp4, or .png for a picture. */
	name: string;
	/** Source seconds of a video's range (default: the whole file). A picture has none. */
	start?: number;
	end?: number;
	/** 2 (default) or 4. */
	scale?: number;
	replace: boolean;
};

/**
 * Pixels as wide as they are tall, at the size they show: a source with wide pixels (an anamorphic DVD
 * capture) goes to the command at its shown shape, so the result keeps it. A video also gets even sides
 * for H.264.
 */
const SQUARE_PICTURE = "scale=round(iw*sar):ih,setsar=1";
const SQUARE_VIDEO = "scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1";

type Probed = { width: number; height: number; seconds: number | null; still: boolean };

/** A file's picture size, its length, and whether it is a still picture; null when it has no picture. */
async function probe(ffprobe: string[], file: string, runner: Runner, signal: AbortSignal, filesRoot: string): Promise<Probed | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile() || stat.size === 0) return null;
	let stdout: string;
	try {
		({ stdout } = await runner(ffprobe[0], [...ffprobe.slice(1), "-v", "error", "-select_streams", "v:0",
			"-show_entries", "stream=width,height,duration:format=duration,format_name", "-of", "json", file], signal, filesRoot));
	} catch (error) {
		if (error instanceof Cancelled || signal.aborted) throw error;
		if ((error as NodeJS.ErrnoException).code === "ENOENT") throw toolFailure(ffprobe[0], error, "ffprobe", "BOPENCUT_FFPROBE");
		return null;
	}
	let info: { streams?: { width?: number; height?: number; duration?: string }[]; format?: { duration?: string; format_name?: string } };
	try {
		info = JSON.parse(stdout);
	} catch {
		return null;
	}
	const stream = info.streams?.[0];
	if (!stream?.width || !stream.height) return null;
	// ffmpeg reads a still picture through an image demuxer: png_pipe, jpeg_pipe, webp_pipe, image2…
	const still = /(^|,)(image2|\w+_pipe)(,|$)/.test(info.format?.format_name ?? "");
	const seconds = Number(stream.duration ?? info.format?.duration);
	return { width: stream.width, height: stream.height, seconds: !still && seconds > 0 ? seconds : null, still };
}

/** The size that fits `width`×`height` inside `box` (either way round), keeping its shape; even sides. */
export function fitUpscaled(width: number, height: number, box: { long: number; short: number }) {
	const landscape = width >= height;
	const factor = Math.min(1, (landscape ? box.long : box.short) / width, (landscape ? box.short : box.long) / height);
	const even = (side: number) => Math.max(2, Math.round((side * factor) / 2) * 2);
	return { width: even(width), height: even(height) };
}

/**
 * Upscales a video's range, or a picture, with the configured command (BOPENCUT_UPSCALE), called as
 * `<BOPENCUT_UPSCALE> --in IN --out OUT --scale 2|4` (IN and OUT are both .mp4 for a video, .png for a
 * picture). A failed, cancelled or timed-out run leaves an earlier file of the same name as it was.
 */
export async function upscaleCommand(input: UpscaleInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_UPSCALE, runner = runProcess, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: { setting?: string; runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) {
	if (!upscaleName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!tool[0]) throw new Error("Set BOPENCUT_UPSCALE to an upscaling command first (see AGENT.md, upscaling).");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const scale = input.scale ?? 2;
	if (!isUpscaleFactor(scale)) throw new Error("Pass --scale 2 or 4.");
	const ranged = input.start !== undefined || input.end !== undefined;
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const tooLong = `Upscale at most ${MAX_UPSCALE_SECONDS / 60} minutes at a time: pass --start and --end.`;
	if (input.end !== undefined && input.end - start > MAX_UPSCALE_SECONDS) throw new Error(tooLong);

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "upscaled");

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
		const original = await probe(ffprobe, source.file, runner, active, filesRoot);
		if (!original) throw new Error(`No picture in ${source.label}.`);
		if (original.still && ranged) throw new Error(`${source.label} is a picture: leave out --start and --end.`);
		// A whole file longer than one run is refused before anything is encoded.
		if (input.end === undefined && original.seconds !== null && original.seconds - start > MAX_UPSCALE_SECONDS) throw new Error(tooLong);
		const box = original.still ? MAX_UPSCALED_IMAGE : MAX_UPSCALED_VIDEO;
		const largest = fitUpscaled(original.width * scale, original.height * scale, box);
		if (largest.width <= original.width && largest.height <= original.height) {
			throw new Error(`${source.label} is already ${original.width}x${original.height}: upscaled, it would not be larger than ${box.long}x${box.short}.`);
		}
		const ext = original.still ? "png" : "mp4";
		const target = path.join(folder, `${input.name}.${ext}`);
		if (!input.replace && await exists(target)) {
			throw new Error(`upscaled/${input.name}.${ext} already exists. Pass --replace to make it again, or choose another --name.`);
		}
		const from = path.join(scratch, `in.${ext}`), made = path.join(scratch, `up.${ext}`), out = path.join(scratch, `upscaled.${ext}`);
		let length: number | null = null;
		if (original.still) {
			await run(ffmpeg, [...quiet, "-i", source.file, "-map", "0:v:0", "-frames:v", "1", "-vf", SQUARE_PICTURE, "-y", from], "ffmpeg run that reads the picture", "BOPENCUT_FFMPEG");
		} else {
			const span = input.end === undefined ? MAX_UPSCALE_SECONDS : input.end - start;
			// The range keeps the sound the clip plays, for the result.
			await run(ffmpeg, [...quiet, "-ss", String(start), "-i", source.file, "-t", String(span),
				"-map", "0:v:0", "-map", `0:a:${source.audioTrack}?`, "-sn", "-dn", "-vf", SQUARE_VIDEO,
				"-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k", "-y", from],
			"ffmpeg run that reads the range", "BOPENCUT_FFMPEG");
		}
		const picture = await probe(ffprobe, from, runner, active, filesRoot);
		if (!picture || (!original.still && picture.seconds === null)) {
			throw new Error(`No picture in ${source.label}${ranged ? " in that range" : ""}.`);
		}
		if (!original.still) {
			length = picture.seconds!;
			// A file whose length ffprobe did not give is cut at the limit: reaching it means there was more.
			if (input.end === undefined && original.seconds === null && length >= MAX_UPSCALE_SECONDS - 1) throw new Error(tooLong);
		}
		await run(tool, ["--in", from, "--out", made, "--scale", String(scale)], "upscaling command", "BOPENCUT_UPSCALE");
		const result = await probe(ffprobe, made, runner, active, filesRoot);
		const what = original.still ? "a picture" : "a video";
		if (!result || (!original.still && result.seconds === null)) throw new Error(`The upscaling command finished without writing ${what} to --out.`);
		const round2 = (value: number) => Math.round(value * 100) / 100;
		if (length !== null && Math.abs(result.seconds! - length) > UPSCALE_LENGTH_SLACK) {
			throw new Error(`The upscaling command wrote ${round2(result.seconds!)} s of video for ${round2(length)} s: it would not line up with the source.`);
		}
		const shape = picture.width / picture.height;
		if (Math.abs(result.width / result.height - shape) / shape > UPSCALE_SHAPE_SLACK) {
			throw new Error(`The upscaling command wrote ${result.width}x${result.height} for ${picture.width}x${picture.height}: the shape changed.`);
		}
		if (result.width <= picture.width) {
			throw new Error(`The upscaling command wrote ${result.width}x${result.height}, no larger than ${picture.width}x${picture.height}.`);
		}
		const size = fitUpscaled(result.width, result.height, box);
		const scaleTo = ["-vf", `scale=${size.width}:${size.height}:flags=lanczos`];
		if (original.still) {
			await run(ffmpeg, [...quiet, "-i", made, "-map", "0:v:0", "-frames:v", "1", ...scaleTo, "-y", out], "ffmpeg run that saves the picture", "BOPENCUT_FFMPEG");
		} else {
			// The command's picture with the range's sound, in H.264 every browser plays.
			await run(ffmpeg, [...quiet, "-i", made, "-i", from, "-map", "0:v:0", "-map", "1:a?", ...scaleTo,
				"-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", "-y", out],
			"ffmpeg run that saves the video", "BOPENCUT_FFMPEG");
		}
		const saved = await probe(ffprobe, out, runner, active, filesRoot);
		if (!saved) throw new Error(`ffmpeg finished without writing the upscaled ${original.still ? "picture" : "video"}.`);
		// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(out, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		const upscaled = relativeOut(base, target);
		const round = (value: number) => Math.round(value * 1000) / 1000;
		return {
			upscaled, source: source.label, scale, width: saved.width, height: saved.height,
			// A video's range in the source; a picture has none.
			...(length !== null && { start: round(start), end: round(start + length), duration: round(length) }),
			asset: { path: upscaled, type: original.still ? "image" as const : "video" as const, name: `${input.name} upscaled` },
		};
	});
}
