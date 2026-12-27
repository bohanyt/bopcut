// Removing a still area (a logo, a timestamp, a channel bug) from a video's range or a picture with FFmpeg's
// own filters, so nothing has to be installed: `delogo` fills the area from the pixels around it, `blur`
// blurs it and `pixelate` turns it into large squares. `background` puts what is behind a passer-by in the
// area, from other moments of a shot whose camera stands still (clean-plate). The result is AGENT_FILES_ROOT/cleaned/<name>.mp4,
// with the range's sound and second 0 at the range's start, or cleaned/<name>.png for a picture. The area
// is in pixels of the picture as it shows (square pixels, as the editor draws it). Meant for footage the
// person owns. With `follow`, the area moves with what is under it (moving-area).
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { FILL_NAMES, fitArea, isRemoveFill, MIN_AREA_SIDE, type RemoveArea } from "@/editing/remove-area-fill";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { cleanPlate, momentsFor, pictureBytes, plateStretches, readMomentsArgs, withSurroundings } from "./clean-plate";
import type { GraySource } from "@/reframe/track-through";
import { followArea, MAX_FOLLOW_SECONDS, movingFilter } from "./moving-area";
import { removeFilter } from "./remove-filter";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut } from "./voice";

export const cleanedName = /^[\w-]{1,64}$/;
/** The longest range one run cleans: every frame is encoded again. */
export const MAX_REMOVE_SECONDS = 60 * 60;
export type RemoveAreaInput = ToolSource & {
	/** Names the file: cleaned/<name>.mp4, or .png for a picture. */
	name: string;
	area: RemoveArea;
	/** delogo (default), background, blur or pixelate. */
	fill?: string;
	/** For the fill background: only make cleaned/<name>.png, the background it would put there. */
	preview?: boolean;
	/** The second of the source the area was drawn at: it follows what is under it from there, through the range. */
	follow?: number;
	/** Source seconds of a video's range (default: the whole file). A picture has none. */
	start?: number;
	end?: number;
	replace: boolean;
};

/** Square pixels at the size they show; a video also gets even sides for H.264. */
const SQUARE_PICTURE = "scale=round(iw*sar):ih,setsar=1";
const SQUARE_VIDEO = "scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1";

type Probed = {
	width: number; height: number; seconds: number | null; still: boolean;
	/** By the file's own times, as the editor counts: a recording cut from a stream may start later than 0. Its first moment, and the end of its picture. */
	begins: number; ends: number;
	/** How its colours are written, as a browser takes them: an HD video that does not say is BT.709. */
	matrix: "bt709" | "bt601"; range: "full" | "limited";
	/** The same as the file says it, for a picture put together of two ("" when it says nothing). */
	colours: string;
};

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
			"-show_entries", "stream=width,height,sample_aspect_ratio,start_time,duration,color_space,color_range,color_primaries,color_transfer:stream_side_data=rotation:stream_tags=rotate:format=start_time,duration,format_name",
			"-of", "json", file], signal, filesRoot));
	} catch (error) {
		if (error instanceof Cancelled || signal.aborted) throw error;
		if ((error as NodeJS.ErrnoException).code === "ENOENT") throw toolFailure(ffprobe[0], error, "ffprobe", "BOPENCUT_FFPROBE");
		return null;
	}
	type Stream = { width?: number; height?: number; sample_aspect_ratio?: string; start_time?: string; duration?: string; color_space?: string; color_range?: string; color_primaries?: string; color_transfer?: string; side_data_list?: { rotation?: number }[]; tags?: { rotate?: string } };
	let info: { streams?: Stream[]; format?: { start_time?: string; duration?: string; format_name?: string } };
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
	const begins = Math.max(0, Number(info.format?.start_time) || 0);
	return {
		begins, ends: seconds > 0 ? (Number(stream.start_time) || begins) + seconds : Infinity,
		// As SQUARE_PICTURE and SQUARE_VIDEO size it.
		width: still ? Math.round(wide * sar) : 2 * Math.trunc(wide * sar / 2),
		height: still ? high : 2 * Math.trunc(high / 2),
		seconds: !still && seconds > 0 ? seconds : null, still,
		matrix: /^(bt470bg|smpte170m|smpte240m|fcc)$/.test(stream.color_space ?? "") || (!/^bt/.test(stream.color_space ?? "") && Math.min(wide, high) < 720) ? "bt601" : "bt709",
		range: stream.color_range === "pc" ? "full" : "limited",
		colours: ([["colorspace", stream.color_space], ["range", stream.color_range], ["color_primaries", stream.color_primaries], ["color_trc", stream.color_transfer]] as const)
			.filter(([, value]) => /^[\w-]+$/.test(value ?? "") && value !== "unknown").map(([key, value]) => `${key}=${value}`).join(":"),
	};
}

/**
 * Removes `area` from a video's range, or from a picture, with FFmpeg's own filters. A failed or cancelled
 * run leaves an earlier file of the same name as it was.
 */
export async function removeAreaCommand(input: RemoveAreaInput, filesRoot: string, signal: AbortSignal, {
	runner = runHeavyTool, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
	gray,
}: { runner?: Runner; ffmpeg?: string[]; ffprobe?: string[]; gray?: (file: string) => GraySource } = {}) {
	if (!cleanedName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const fill = input.fill ?? "delogo";
	if (!isRemoveFill(fill)) throw new Error(`Pass --fill ${FILL_NAMES}.`);
	if (input.preview && fill !== "background") throw new Error("--preview shows the background of --fill background only.");
	const { area } = input;
	if (![area.x, area.y, area.width, area.height].every(Number.isFinite) || area.width <= 0 || area.height <= 0) {
		throw new Error("Pass --area X,Y,WIDTH,HEIGHT in pixels of the picture, with a width and a height above 0.");
	}
	const ranged = input.start !== undefined || input.end !== undefined;
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const { follow } = input;
	if (follow !== undefined) {
		if (fill === "background") throw new Error("--follow goes with --fill delogo, blur or pixelate. For the background, pass an area over the whole way it goes.");
		if (!(Number.isFinite(follow) && follow >= start && follow <= (input.end ?? Infinity))) throw new Error("Pass --follow as the second of the source the area is drawn at, inside the range.");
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
		const quiet = ["-nostdin", "-hide_banner", "-loglevel", "error"];
		/** What is behind the area, from other moments: a raw picture (yuva420p) in the scratch folder. */
		const backgroundOf = async (area: RemoveArea) => {
			const picture = { width: original!.width, height: original!.height };
			const part = withSurroundings(area, picture);
			const end = input.end ?? original!.seconds ?? start + MAX_REMOVE_SECONDS;
			const stretches = plateStretches({ start, end, length: original!.seconds, count: momentsFor(part) });
			const out = (index: number) => path.join(scratch, `moments-${index}.yuv`);
			await run(ffmpeg, [...quiet, ...readMomentsArgs({ file: source.file, stretches, filter: `${SQUARE_VIDEO},crop=${part.width}:${part.height}:${part.x}:${part.y},format=yuv420p`, out })],
				"ffmpeg run that reads other moments", "BOPENCUT_FFMPEG");
			const pictures: Uint8Array[] = [], inside: boolean[] = [];
			for (const [index, stretch] of stretches.entries()) {
				const bytes = await fs.readFile(out(index)).catch(() => Buffer.alloc(0));
				for (let at = pictureBytes(part); at <= bytes.length; at += pictureBytes(part)) {
					pictures.push(bytes.subarray(at - pictureBytes(part), at));
					inside.push(stretch.inside);
				}
			}
			if (pictures.length < 3) throw new Error(`No other moments to read the background from in ${source.label}.`);
			const { plate, steady } = await cleanPlate({ pictures, inside, part, area, picture });
			active.throwIfAborted();
			const file = path.join(scratch, "background.yuv");
			await fs.writeFile(file, plate);
			return { file, steady };
		};
		const original = await probe(ffprobe, source.file, runner, active, filesRoot);
		if (!original) throw new Error(`No picture in ${source.label}.`);
		if (original.still && fill === "background") throw new Error(`${source.label} is a picture: it has no other moments to take the background from. Pass another --fill.`);
		if (original.still && ranged) throw new Error(`${source.label} is a picture: leave out --start and --end.`);
		// A whole file longer than one run is refused before anything is encoded.
		if (input.end === undefined && original.seconds !== null && original.seconds - start > MAX_REMOVE_SECONDS) throw new Error(tooLong);
		const fitted = fitArea(area, original.width, original.height, fill);
		if (!fitted) {
			throw new Error(`The area ${area.x},${area.y},${area.width},${area.height} is not inside the ${original.width}x${original.height} picture` +
				` by at least ${MIN_AREA_SIDE} pixels a side${fill === "delogo" ? ", 2 pixels from its edges" : ""}.`);
		}
		if (follow !== undefined && original.still) throw new Error(`${source.label} is a picture: nothing moves in it. Leave out --follow.`);
		// What is followed is found by the file's own times, so the range is taken by them too.
		const from = follow !== undefined && input.start === undefined ? original.begins : start;
		const until = Math.min(input.end ?? Infinity, original.ends);
		if (follow !== undefined && until === Number.POSITIVE_INFINITY) throw new Error(`How long ${source.label} is does not stand in it: pass --end.`);
		if (follow !== undefined && !(until - Math.max(from, original.begins) <= MAX_FOLLOW_SECONDS)) throw new Error(`An area is followed for at most ${MAX_FOLLOW_SECONDS / 60} minutes at a time: pass --start and --end.`);
		if (follow !== undefined && (follow > until || follow < original.begins)) throw new Error(`--follow ${follow} is not in ${source.label}, which goes from ${original.begins} to ${until}.`);
		const ext = original.still || input.preview ? "png" : "mp4";
		const target = path.join(folder, `${input.name}.${ext}`);
		if (!input.replace && await exists(target)) {
			throw new Error(`cleaned/${input.name}.${ext} already exists. Pass --replace to make it again, or choose another --name.`);
		}
		const out = path.join(scratch, `cleaned.${ext}`);
		const plate = fill === "background" ? await backgroundOf(fitted) : null;
		const raw = (size: { width: number; height: number }) => ["-f", "rawvideo", "-pix_fmt", "yuva420p", "-video_size", `${size.width}x${size.height}`];
		const moving = follow === undefined ? null : await followArea({ file: source.file, picture: original, area: fitted, fill, at: follow, start: from, begins: original.begins, end: until, ffmpeg, signal: active, ...(gray && { source: gray(source.file) }) });
		if (follow !== undefined && !moving) throw new Error("There is too little detail in the area to follow it by. Draw it around something with edges or corners, or leave out --follow.");
		const filter = fill === "background" ? "" : moving ? movingFilter(moving, fill) : removeFilter(fitted, fill);
		if (plate && input.preview) {
			await run(ffmpeg, [...quiet, ...raw(fitted), "-i", plate.file, "-frames:v", "1", "-vf", `scale=in_color_matrix=${original.matrix}:in_range=${original.range},format=rgba`, "-y", out],
				"ffmpeg run that writes the background", "BOPENCUT_FFMPEG");
		} else if (original.still) {
			await run(ffmpeg, [...quiet, "-i", source.file, "-map", "0:v:0", "-frames:v", "1", "-vf", `${SQUARE_PICTURE},${filter}`, "-y", out],
				"ffmpeg run that removes the area", "BOPENCUT_FFMPEG");
		} else {
			// Until the end of the file when no end is given (it was checked to fit above).
			const span = input.end === undefined ? MAX_REMOVE_SECONDS : input.end - from;
			await run(ffmpeg, [...quiet, ...(moving ? ["-seek_timestamp", "1"] : []), "-ss", String(from), "-i", source.file,
				// The background lies over every frame; its one picture stays to the end. Without the source's colours on
				// it, FFmpeg changes those of the whole video to put the two together.
				...(plate ? [...raw(fitted), "-framerate", "25", "-i", plate.file] : []), "-t", String(span),
				...(plate ? ["-filter_complex", `[0:v:0]${SQUARE_VIDEO},format=yuv420p[whole];[1:v]${original.colours ? `setparams=${original.colours}` : "null"}[plate];[whole][plate]overlay=${fitted.x}:${fitted.y}:eof_action=repeat[out]`, "-map", "[out]"] : ["-map", "0:v:0"]),
				"-map", `0:a:${source.audioTrack}?`, "-sn", "-dn", ...(plate ? [] : ["-vf", `${SQUARE_VIDEO},${filter}`]),
				"-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-y", out],
			"ffmpeg run that removes the area", "BOPENCUT_FFMPEG");
		}
		const saved = await probe(ffprobe, out, runner, active, filesRoot);
		if (!saved || (!original.still && !input.preview && saved.seconds === null)) {
			throw new Error(`No picture in ${source.label}${ranged ? " in that range" : ""}.`);
		}
		// A file whose length ffprobe did not give is cut at the limit: reaching it means there was more.
		if (input.end === undefined && !original.still && !input.preview && original.seconds === null && saved.seconds! >= MAX_REMOVE_SECONDS - 1) throw new Error(tooLong);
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
			cleaned, source: source.label, fill, area: fitted, width: saved.width, height: saved.height, ...(plate && { steady: plate.steady }), ...(input.preview && { preview: true }),
			// Seconds in which it was not found, so the cover may be in the wrong place then.
			...(moving && { followed: true, lost: moving.lost }),
			// A video's range in the source; a picture has none.
			...(saved.seconds !== null && { start: round(from), end: round(from + saved.ends), duration: round(saved.seconds) }),
			asset: { path: cleaned, type: ext === "png" ? "image" as const : "video" as const, name: `${input.name} cleaned` },
		};
	});
}
