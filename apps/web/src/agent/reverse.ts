// Playing a clip backwards: FFmpeg writes the range of a video backwards into AGENT_FILES_ROOT/reversed/<name>.mp4,
// its sound backwards too, so second 0 of the file is the range's last frame. FFmpeg's `reverse` keeps every frame
// it reverses in memory, so the picture goes in slices of a few seconds (each about 200 MB of frames at most),
// each written backwards and then joined last slice first. The sound is small and goes backwards in one piece.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const reversedName = /^[\w-]{1,64}$/;
/** The longest range one run reverses: every frame is written again, and the sound is held whole. */
export const MAX_REVERSE_SECONDS = 10 * 60;
/** About how many bytes of frames one slice holds while FFmpeg reverses it. */
const SLICE_BYTES = 200 * 1024 * 1024;

export type ReverseInput = ToolSource & {
	/** Names the file: reversed/<name>.mp4. */
	name: string;
	/** Source seconds of the range (default: the whole file). */
	start?: number;
	end?: number;
	/** false writes the reversed picture without sound (default: the sound goes backwards too). */
	sound?: boolean;
	replace: boolean;
};

/** Seconds of video in one slice: as many frames as fit in SLICE_BYTES, from half a second to ten. */
export function sliceSeconds({ width, height, fps }: { width: number; height: number; fps: number }): number {
	// Decoded frames are 4:2:0, a byte and a half a pixel.
	const frames = SLICE_BYTES / (width * height * 1.5);
	return Math.min(10, Math.max(0.5, Math.floor((frames / Math.max(1, fps)) * 10) / 10));
}

/** The slices of `[0, span)`, as `[from, length]` in seconds after the range's start, last one first. */
export function reversedSlices(span: number, slice: number): [number, number][] {
	const slices: [number, number][] = [];
	for (let from = 0; from < span - 1e-6; from += slice) slices.push([round(from), round(Math.min(slice, span - from))]);
	return slices.reverse();
}

const round = (value: number) => Math.round(value * 1000) / 1000;
/** Square pixels, and even sides for H.264. */
const SQUARE_VIDEO = "scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1";

type Probed = { width: number; height: number; fps: number; seconds: number | null; still: boolean; sound: boolean };

async function probe(ffprobe: string[], file: string, audioTrack: number, runner: Runner, signal: AbortSignal, filesRoot: string): Promise<Probed | null> {
	let stdout: string;
	try {
		({ stdout } = await runner(ffprobe[0], [...ffprobe.slice(1), "-v", "error",
			"-show_entries", "stream=codec_type,width,height,avg_frame_rate,r_frame_rate:format=duration,format_name", "-of", "json", file], signal, filesRoot));
	} catch (error) {
		if (error instanceof Cancelled || signal.aborted) throw error;
		if ((error as NodeJS.ErrnoException).code === "ENOENT") throw toolFailure(ffprobe[0], error, "ffprobe", "BOPENCUT_FFPROBE");
		return null;
	}
	type Stream = { codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string };
	let info: { streams?: Stream[]; format?: { duration?: string; format_name?: string } };
	try {
		info = JSON.parse(stdout);
	} catch {
		return null;
	}
	const video = info.streams?.find((stream) => stream.codec_type === "video" && stream.width && stream.height);
	if (!video) return null;
	const rate = (text?: string) => {
		const [num, den] = (text ?? "").split("/").map(Number);
		return num > 0 && den > 0 ? num / den : 0;
	};
	const seconds = Number(info.format?.duration);
	return {
		width: video.width!, height: video.height!,
		fps: Math.min(240, rate(video.avg_frame_rate) || rate(video.r_frame_rate) || 30),
		seconds: seconds > 0 ? seconds : null,
		still: /(^|,)(image2|\w+_pipe)(,|$)/.test(info.format?.format_name ?? ""),
		sound: (info.streams?.filter((stream) => stream.codec_type === "audio").length ?? 0) > audioTrack,
	};
}

/** Writes a video's range backwards, its sound too. A failed or cancelled run leaves an earlier file of the same name as it was. */
export async function reverseCommand(input: ReverseInput, filesRoot: string, signal: AbortSignal, {
	runner = runHeavyTool, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]), slice,
}: { runner?: Runner; ffmpeg?: string[]; ffprobe?: string[]; /** Seconds per slice (default: sliceSeconds). */ slice?: number } = {}) {
	if (!reversedName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const tooLong = `Reverse at most ${MAX_REVERSE_SECONDS / 60} minutes at a time: split the clip, or pass --start and --end.`;
	if (input.end !== undefined && input.end - start > MAX_REVERSE_SECONDS) throw new Error(tooLong);

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "reversed");
	const target = path.join(folder, `${input.name}.mp4`);
	if (!input.replace && await exists(target)) throw new Error(`reversed/${input.name}.mp4 already exists. Pass --replace to make it again, or choose another --name.`);

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const run = async (args: string[], what: string) => {
			try {
				await runner(ffmpeg[0], [...ffmpeg.slice(1), "-nostdin", "-hide_banner", "-loglevel", "error", ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(ffmpeg[0], error, what, "BOPENCUT_FFMPEG");
			}
		};
		const original = await probe(ffprobe, source.file, source.audioTrack, runner, active, filesRoot);
		if (!original) throw new Error(`No video in ${source.label}.`);
		if (original.still) throw new Error(`${source.label} is a picture: a picture looks the same backwards.`);
		const end = Math.min(input.end ?? Infinity, original.seconds ?? Infinity);
		if (!Number.isFinite(end)) throw new Error(`The length of ${source.label} is not known: pass --start and --end.`);
		const span = end - start;
		if (!(span > 0)) throw new Error(`${source.label} has nothing after ${start} s.`);
		if (span > MAX_REVERSE_SECONDS) throw new Error(tooLong);

		const slices = reversedSlices(span, slice ?? sliceSeconds(original));
		const list: string[] = [];
		for (const [index, [from, length]] of slices.entries()) {
			const part = path.join(scratch, `part-${index}.mp4`);
			// -t before the input: only the slice goes into the filter (after it, it would only cut what comes out).
			await run(["-ss", String(round(start + from)), "-t", String(length), "-i", source.file, "-map", "0:v:0", "-an", "-sn", "-dn",
				"-vf", `${SQUARE_VIDEO},reverse`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-y", part],
			"ffmpeg run that reverses the picture");
			list.push(`file '${part.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`);
		}
		const listFile = path.join(scratch, "parts.txt");
		await fs.writeFile(listFile, list.join("\n") + "\n");
		const picture = path.join(scratch, "picture.mp4");
		await run(["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-y", picture], "ffmpeg run that joins the reversed picture");
		const out = path.join(scratch, "reversed.mp4");
		const withSound = original.sound && input.sound !== false;
		if (withSound) {
			const sound = path.join(scratch, "sound.m4a");
			await run(["-ss", String(start), "-t", String(round(span)), "-i", source.file, "-map", `0:a:${source.audioTrack}`, "-vn", "-sn", "-dn",
				"-af", "areverse", "-c:a", "aac", "-b:a", "256k", "-y", sound], "ffmpeg run that reverses the sound");
			await run(["-i", picture, "-i", sound, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", "-y", out], "ffmpeg run that puts the picture and sound together");
		} else {
			await run(["-i", picture, "-map", "0:v:0", "-c", "copy", "-movflags", "+faststart", "-y", out], "ffmpeg run that writes the reversed video");
		}
		// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(out, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		const reversed = relativeOut(base, target);
		return {
			reversed, source: source.label, start: round(start), end: round(end), duration: round(span), sound: withSound,
			asset: { path: reversed, type: "video" as const, name: `${input.name} reversed` },
		};
	});
}
