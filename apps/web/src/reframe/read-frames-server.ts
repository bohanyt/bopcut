// Small grey frames of a part of a stored video, read with ffmpeg, so the server can follow a face without
// a browser (the editor reads them with WebCodecs: read-frames). Node only.
import { spawn } from "node:child_process";
import { toolsFromEnv } from "@/retrieval/server";
import { withJobSlot } from "@/services/jobs/job-gate";
import type { FrameRequest } from "./follow-trace";
import type { GrayFrame } from "./point-track";

const fraction = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The `crop` part of the video at each of `times` (source seconds), at most `width` pixels wide, as the
 * editor reads it. The times are read in one pass at the spacing of the first two (a follow reads them
 * evenly): each time gets the frame nearest to it (the clip's very end, the last frame), and a time past
 * the end of the picture a flat frame, which the tracker treats as lost. `media` is the picture's size as
 * the project stores it.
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
	const count = Math.round((Math.max(...times) - first) / step) + 1;
	const filters = [
		`fps=fps=${(1 / step).toFixed(6)}:round=near`,
		`crop=w=iw*${cropWidth}:h=ih*${cropHeight}:x=iw*${x}:y=ih*${y}`,
		`scale=${outWidth}:${outHeight}:flags=area`,
		"format=gray",
	];
	const [exe, ...args] = ffmpeg;
	const frameBytes = outWidth * outHeight;
	const raw = await withJobSlot(signal, () => new Promise<Buffer>((resolve, reject) => {
		const child = spawn(exe, [
			...args, "-hide_banner", "-nostats", "-loglevel", "error", "-ss", String(first), "-i", file,
			"-t", String(count * step), "-an", "-sn", "-dn", "-vf", filters.join(","), "-frames:v", String(count),
			"-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
		], { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] });
		const chunks: Buffer[] = [];
		let received = 0, errors = "";
		child.stdout.on("data", (chunk: Buffer) => {
			chunks.push(chunk);
			received += chunk.length;
			onProgress?.(Math.min(count, Math.floor(received / frameBytes)), count);
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => { errors = (errors + chunk).slice(-4000); });
		child.on("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message)));
		child.on("close", (code) => {
			if (code !== 0) return reject(new Error(`ffmpeg failed: ${errors.trim().split(/\r?\n/).at(-1) ?? `exit code ${code}`}`));
			resolve(Buffer.concat(chunks));
		});
	}));
	const decoded = Math.floor(raw.length / frameBytes);
	return times.map((time) => {
		const wanted = Math.round((time - first) / step);
		// ffmpeg gives no frame for the very end of the picture: one step past the last frame is still nearest to it.
		const index = wanted === decoded ? decoded - 1 : wanted;
		const data = index >= 0 && index < decoded ? new Uint8Array(raw.subarray(index * frameBytes, (index + 1) * frameBytes)) : new Uint8Array(frameBytes);
		return { time, width: outWidth, height: outHeight, data };
	});
}
