// Small grey frames of a part of a stored video, read with ffmpeg, so the server can follow a face without
// a browser (the editor reads them with WebCodecs: read-frames). Node only.
import { spawn } from "node:child_process";
import { toolsFromEnv } from "@/retrieval/server";
import { withJobSlot } from "@/services/jobs/job-gate";
import type { FrameRequest } from "./follow-trace";
import type { GrayFrame } from "./point-track";

const fraction = (value: number) => Math.min(1, Math.max(0, value));
/**
 * How much earlier than the first time decoding starts (seconds), so the frame shown at that time is read
 * too, and the first frame kept says whether the seek landed in time.
 */
const LEAD = 0.25;
/**
 * How much earlier each new try starts when a seek landed after the first time (seconds); then the start of
 * the file. A seek into a file without an index (MPEG-TS) can land on a key frame after the time asked for.
 */
const EARLIER = [5, 30];

/**
 * The `crop` part of the video at each of `times` (source seconds), at most `width` pixels wide, as the
 * editor reads it. The times are read in one pass at the spacing of the first two (a follow reads them
 * evenly): each time gets the frame nearest to it (the clip's very end, the last frame), and a time before
 * the first frame or past the end of the picture a flat frame, which the tracker treats as lost. Times are
 * the file's own timestamps, as the editor's decoder gives them (a file can start after 0, as MPEG-TS
 * does), so ffmpeg seeks by them (`-seek_timestamp`), and the first frame's own time (from `showinfo`)
 * places the rest. `media` is the picture's size as the project stores it.
 */
export async function ffmpegGrayFrames({ file, media, crop, times, width = 240, signal, onProgress, ffmpeg = toolsFromEnv().ffmpeg }: FrameRequest & {
	file: string;
	media: { width: number; height: number };
	width?: number;
	ffmpeg?: string[];
}): Promise<GrayFrame[]> {
	if (!times.length) return [];
	const x = fraction(crop.x), y = fraction(crop.y);
	const cropWidth = Math.min(fraction(crop.width), 1 - x), cropHeight = Math.min(fraction(crop.height), 1 - y);
	const rectWidth = Math.max(2, Math.round(cropWidth * media.width)), rectHeight = Math.max(2, Math.round(cropHeight * media.height));
	const outWidth = Math.min(width, rectWidth);
	const outHeight = Math.max(2, Math.round((outWidth * rectHeight) / rectWidth));
	const first = Math.max(0, times[0]);
	const step = times.length > 1 && times[1] > times[0] ? times[1] - times[0] : 0.1;
	const frame = { first, last: Math.max(...times), step, outWidth, outHeight };
	// Each try starts earlier than the one before, down to the start of the file.
	const starts = [LEAD, ...EARLIER].map((earlier) => Math.max(0, first - earlier)).concat(0)
		.filter((from, index, all) => index === 0 || from < all[index - 1]);
	for (const from of starts) {
		const read = await readFrom({ ...frame, file, from, crop: { x, y, width: cropWidth, height: cropHeight }, signal, onProgress, ffmpeg });
		if (!read) continue;
		const frameBytes = outWidth * outHeight;
		const decoded = Math.floor(read.raw.length / frameBytes);
		return times.map((time) => {
			const wanted = Math.round((time - read.start) / step);
			// ffmpeg gives no frame for the very end of the picture: one step past the last frame is still nearest to it.
			const index = wanted === decoded ? decoded - 1 : wanted;
			const data = index >= 0 && index < decoded ? new Uint8Array(read.raw.subarray(index * frameBytes, (index + 1) * frameBytes)) : new Uint8Array(frameBytes);
			return { time, width: outWidth, height: outHeight, data };
		});
	}
	throw new Error("ffmpeg could not read the clip's first frame");
}

/**
 * The frames from one ffmpeg run that starts decoding at `from`, one per step from the first time on (or
 * from where the picture starts, when that is later), and the time of the first (seconds of the file); or
 * null when its seek landed after the first time, and an earlier start must be tried. Frames decoded before
 * the first time are not kept, so a run from far earlier holds no more than the times asked for.
 */
async function readFrom({ file, from, first, last, step, crop, outWidth, outHeight, signal, onProgress, ffmpeg }: {
	file: string; from: number; first: number; last: number; step: number;
	crop: { x: number; y: number; width: number; height: number };
	outWidth: number; outHeight: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void; ffmpeg: string[];
}): Promise<{ raw: Buffer; start: number } | null> {
	const count = Math.round((last - from) / step) + 1;
	const wanted = Math.round((last - first) / step) + 1;
	const filters = [
		// Frame times from the first time on, so the steps fall on the times asked for (decoding starts
		// before it), and the step nearest to each frame gets it.
		`setpts=PTS-${(first - from).toFixed(6)}/TB`,
		`fps=fps=${(1 / step).toFixed(6)}:round=near`,
		`crop=w=iw*${crop.width}:h=ih*${crop.height}:x=iw*${crop.x}:y=ih*${crop.y}`,
		`scale=${outWidth}:${outHeight}:flags=area`,
		"format=gray",
		// The time of each step, on stderr: only the first one's is used (where decoding started).
		"showinfo",
		// Only the steps from the first time on are written out.
		`select=gte(t\\,${(-step / 2).toFixed(6)})`,
	];
	const [exe, ...args] = ffmpeg;
	const frameBytes = outWidth * outHeight;
	const stop = new AbortController();
	let start: number | null = null;
	let late = false;
	const raw = await withJobSlot(signal, () => new Promise<Buffer>((resolve, reject) => {
		const child = spawn(exe, [
			...args, "-hide_banner", "-nostats", "-loglevel", "info", "-seek_timestamp", "1", "-ss", String(from), "-i", file,
			"-t", String(count * step), "-an", "-sn", "-dn", "-vf", filters.join(","), "-fps_mode", "passthrough", "-frames:v", String(wanted),
			"-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
		], { windowsHide: true, signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, stdio: ["ignore", "pipe", "pipe"] });
		const chunks: Buffer[] = [];
		let received = 0, lines = "", errors = "";
		// Progress counts the times asked for; those before the picture starts count as read.
		const report = (done = Math.floor(received / frameBytes) + Math.max(0, Math.round((start! - first) / step))) => {
			if (start !== null && !late) onProgress?.(Math.min(wanted, done), wanted);
		};
		child.stdout.on("data", (chunk: Buffer) => {
			chunks.push(chunk);
			received += chunk.length;
			report();
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			lines += chunk;
			const end = lines.lastIndexOf("\n");
			if (end < 0) return;
			for (const line of lines.slice(0, end).split("\n")) {
				// One line per frame ("n: 3 pts: … pts_time:0.1 …"); its other lines (side data) have no frame number.
				const shown = line.includes("showinfo") ? /\bn:\s*\d+\s.*?pts_time:\s*(\S+)/.exec(line) : null;
				if (shown && start === null) {
					start = first + (Number.isFinite(Number(shown[1])) ? Number(shown[1]) : 0);
					// No frame read at or near the first time: the seek went past it.
					if (from > 0 && start > first + step / 2) {
						late = true;
						stop.abort();
					}
				} else if (!shown && line.trim() && !line.includes("showinfo")) errors = (errors + line + "\n").slice(-4000);
			}
			lines = lines.slice(end + 1);
		});
		child.on("error", (error: NodeJS.ErrnoException) => {
			if (late) return resolve(Buffer.alloc(0));
			reject(new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message));
		});
		child.on("close", (code) => {
			if (late) return resolve(Buffer.alloc(0));
			if (code !== 0) return reject(new Error(`ffmpeg failed: ${errors.trim().split(/\r?\n/).at(-1) ?? `exit code ${code}`}`));
			// The times past the end of the picture are read too (flat frames).
			report(wanted);
			resolve(Buffer.concat(chunks));
		});
	}));
	// No frame at all: a seek without an index can land past the last key frame, so an earlier start is
	// tried; from the start of the file, there is no picture at these times (flat frames).
	if (late || (start === null && from > 0)) return null;
	// The first frame written out: the first time, or where the picture starts when that is later.
	return { raw, start: start !== null && start > first + step / 2 ? start : first };
}
