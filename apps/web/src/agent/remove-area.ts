// Removing a still area (a logo, a timestamp, a channel bug) from a video's range or a picture with FFmpeg's
// own filters, so nothing has to be installed: `delogo` fills the area from the pixels around it, `blur`
// blurs it and `pixelate` turns it into large squares. The result is AGENT_FILES_ROOT/cleaned/<name>.mp4,
// with the range's sound and second 0 at the range's start, or cleaned/<name>.png for a picture. The area
// is in pixels of the picture as it shows (square pixels, as the editor draws it). Meant for footage the
// person owns.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const cleanedName = /^[\w-]{1,64}$/;
/** The longest range one run cleans: every frame is encoded again. */
export const MAX_REMOVE_SECONDS = 60 * 60;
export const REMOVE_FILLS = ["delogo", "blur", "pixelate"] as const;
export type RemoveFill = (typeof REMOVE_FILLS)[number];
export const isRemoveFill = (value: unknown): value is RemoveFill => REMOVE_FILLS.includes(value as RemoveFill);
/** The smallest area a side, in pixels: smaller ones are too small to fill or blur. */
export const MIN_AREA_SIDE = 4;

/** A rectangle in pixels of the shown picture: its top-left corner and its size. */
export type RemoveArea = { x: number; y: number; width: number; height: number };

export type RemoveAreaInput = ToolSource & {
	/** Names the file: cleaned/<name>.mp4, or .png for a picture. */
	name: string;
	area: RemoveArea;
	/** delogo (default), blur or pixelate. */
	fill?: string;
	/** Source seconds of a video's range (default: the whole file). A picture has none. */
	start?: number;
	end?: number;
	replace: boolean;
};

/**
 * The part of `area` inside a picture of `width`×`height`, widened to even pixels (so a picture with
 * half-size colour planes lines up), or null when too little of it is inside. delogo needs a pixel of picture on
 * each side to fill from, so its area stays one pixel (here two) off the edges.
 */
export function fitArea(area: RemoveArea, width: number, height: number, fill: RemoveFill): RemoveArea | null {
	const margin = fill === "delogo" ? 2 : 0;
	// Outwards to even pixels, so all of the area is covered.
	const left = Math.max(margin, 2 * Math.floor(area.x / 2));
	const top = Math.max(margin, 2 * Math.floor(area.y / 2));
	// Up to the last pixel: a video's sides are even, and a picture with an odd side keeps none of the area.
	const right = Math.min(width - margin, 2 * Math.ceil((area.x + area.width) / 2));
	const bottom = Math.min(height - margin, 2 * Math.ceil((area.y + area.height) / 2));
	if (right - left < MIN_AREA_SIDE || bottom - top < MIN_AREA_SIDE) return null;
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The FFmpeg filters that remove `area` from a picture whose pixels are already square. */
export function removeFilter(area: RemoveArea, fill: RemoveFill): string {
	const { x, y, width, height } = area;
	if (fill === "delogo") return `delogo=x=${x}:y=${y}:w=${width}:h=${height}`;
	const crop = `crop=${width}:${height}:${x}:${y}`;
	const smaller = Math.min(width, height);
	const covered = fill === "blur"
		? `gblur=sigma=${Math.max(2, Math.round(smaller / 6))}`
		// Squares about an eighth of the area's smaller side, at least 4 pixels.
		: (() => {
			const block = Math.max(4, Math.round(smaller / 8));
			return `scale=${Math.max(1, Math.round(width / block))}:${Math.max(1, Math.round(height / block))}:flags=area,scale=${width}:${height}:flags=neighbor`;
		})();
	return `split[whole][part];[part]${crop},${covered}[covered];[whole][covered]overlay=${x}:${y}`;
}

/** Square pixels at the size they show; a video also gets even sides for H.264. */
const SQUARE_PICTURE = "scale=round(iw*sar):ih,setsar=1";
const SQUARE_VIDEO = "scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1";

type Probed = { width: number; height: number; seconds: number | null; still: boolean };

/**
 * A file's shown picture size (square pixels, turned as a phone recorded it), its length, and whether it
 * is a still picture; null without a picture. FFmpeg turns a picture with a rotation before the filters.
 */
async function probe(ffprobe: string[], file: string, runner: Runner, signal: AbortSignal, filesRoot: string): Promise<Probed | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile() || stat.size === 0) return null;
	let stdout: string;
	try {
		({ stdout } = await runner(ffprobe[0], [...ffprobe.slice(1), "-v", "error", "-select_streams", "v:0",
			"-show_entries", "stream=width,height,sample_aspect_ratio,duration:stream_side_data=rotation:stream_tags=rotate:format=duration,format_name",
			"-of", "json", file], signal, filesRoot));
	} catch (error) {
		if (error instanceof Cancelled || signal.aborted) throw error;
		if ((error as NodeJS.ErrnoException).code === "ENOENT") throw toolFailure(ffprobe[0], error, "ffprobe", "BOPENCUT_FFPROBE");
		return null;
	}
	type Stream = { width?: number; height?: number; sample_aspect_ratio?: string; duration?: string; side_data_list?: { rotation?: number }[]; tags?: { rotate?: string } };
	let info: { streams?: Stream[]; format?: { duration?: string; format_name?: string } };
	try {
		info = JSON.parse(stdout);
	} catch {
		return null;
	}
	const stream = info.streams?.[0];
	if (!stream?.width || !stream.height) return null;
	// ffmpeg reads a still picture through an image demuxer: png_pipe, jpeg_pipe, webp_pipe, image2…
	const still = /(^|,)(image2|\w+_pipe)(,|$)/.test(info.format?.format_name ?? "");
	const [num, den] = (stream.sample_aspect_ratio ?? "").split(":").map(Number);
	const stored = num > 0 && den > 0 ? num / den : 1;
	// A quarter turn (a phone held upright) swaps the sides, and the pixel shape with them.
	const rotation = Number(stream.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0);
	const turned = Math.abs(Math.round(rotation / 90)) % 2 === 1;
	const [wide, high, sar] = turned ? [stream.height, stream.width, 1 / stored] : [stream.width, stream.height, stored];
	const seconds = Number(stream.duration ?? info.format?.duration);
	return {
		// As SQUARE_PICTURE and SQUARE_VIDEO size it.
		width: still ? Math.round(wide * sar) : 2 * Math.trunc(wide * sar / 2),
		height: still ? high : 2 * Math.trunc(high / 2),
		seconds: !still && seconds > 0 ? seconds : null, still,
	};
}

/**
 * Removes `area` from a video's range, or from a picture, with FFmpeg's own filters. A failed or cancelled
 * run leaves an earlier file of the same name as it was.
 */
export async function removeAreaCommand(input: RemoveAreaInput, filesRoot: string, signal: AbortSignal, {
	runner = runProcess, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: { runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}) {
	if (!cleanedName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const fill = input.fill ?? "delogo";
	if (!isRemoveFill(fill)) throw new Error("Pass --fill delogo, blur or pixelate.");
	const { area } = input;
	if (![area.x, area.y, area.width, area.height].every(Number.isFinite) || area.width <= 0 || area.height <= 0) {
		throw new Error("Pass --area X,Y,WIDTH,HEIGHT in pixels of the picture, with a width and a height above 0.");
	}
	const ranged = input.start !== undefined || input.end !== undefined;
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const tooLong = `Remove an area from at most ${MAX_REMOVE_SECONDS / 60} minutes at a time: pass --start and --end.`;
	if (input.end !== undefined && input.end - start > MAX_REMOVE_SECONDS) throw new Error(tooLong);

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "cleaned");

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const run = async (command: string[], args: string[], what: string, settingName: string) => {
			try {
				await runner(command[0], [...command.slice(1), ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(command[0], error, what, settingName);
			}
		};
		const original = await probe(ffprobe, source.file, runner, active, filesRoot);
		if (!original) throw new Error(`No picture in ${source.label}.`);
		if (original.still && ranged) throw new Error(`${source.label} is a picture: leave out --start and --end.`);
		// A whole file longer than one run is refused before anything is encoded.
		if (input.end === undefined && original.seconds !== null && original.seconds - start > MAX_REMOVE_SECONDS) throw new Error(tooLong);
		const fitted = fitArea(area, original.width, original.height, fill);
		if (!fitted) {
			throw new Error(`The area ${area.x},${area.y},${area.width},${area.height} is not inside the ${original.width}x${original.height} picture` +
				` by at least ${MIN_AREA_SIDE} pixels a side${fill === "delogo" ? ", 2 pixels from its edges" : ""}.`);
		}
		const ext = original.still ? "png" : "mp4";
		const target = path.join(folder, `${input.name}.${ext}`);
		if (!input.replace && await exists(target)) {
			throw new Error(`cleaned/${input.name}.${ext} already exists. Pass --replace to make it again, or choose another --name.`);
		}
		const out = path.join(scratch, `cleaned.${ext}`);
		const quiet = ["-nostdin", "-hide_banner", "-loglevel", "error"];
		const filter = removeFilter(fitted, fill);
		if (original.still) {
			await run(ffmpeg, [...quiet, "-i", source.file, "-map", "0:v:0", "-frames:v", "1", "-vf", `${SQUARE_PICTURE},${filter}`, "-y", out],
				"ffmpeg run that removes the area", "BOPENCUT_FFMPEG");
		} else {
			// Until the end of the file when no end is given (it was checked to fit above).
			const span = input.end === undefined ? MAX_REMOVE_SECONDS : input.end - start;
			await run(ffmpeg, [...quiet, "-ss", String(start), "-i", source.file, "-t", String(span),
				"-map", "0:v:0", "-map", `0:a:${source.audioTrack}?`, "-sn", "-dn", "-vf", `${SQUARE_VIDEO},${filter}`,
				"-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-y", out],
			"ffmpeg run that removes the area", "BOPENCUT_FFMPEG");
		}
		const saved = await probe(ffprobe, out, runner, active, filesRoot);
		if (!saved || (!original.still && saved.seconds === null)) {
			throw new Error(`No picture in ${source.label}${ranged ? " in that range" : ""}.`);
		}
		// A file whose length ffprobe did not give is cut at the limit: reaching it means there was more.
		if (input.end === undefined && !original.still && original.seconds === null && saved.seconds! >= MAX_REMOVE_SECONDS - 1) throw new Error(tooLong);
		// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(out, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		const cleaned = relativeOut(base, target);
		const round = (value: number) => Math.round(value * 1000) / 1000;
		return {
			cleaned, source: source.label, fill, area: fitted, width: saved.width, height: saved.height,
			// A video's range in the source; a picture has none.
			...(saved.seconds !== null && { start: round(start), end: round(start + saved.seconds), duration: round(saved.seconds) }),
			asset: { path: cleaned, type: original.still ? "image" as const : "video" as const, name: `${input.name} cleaned` },
		};
	});
}
