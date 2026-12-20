// A stored clip's picture read with ffmpeg, for the server's first guess of a screen's color (the editor
// reads it with WebCodecs: clip-picture). Node only.
import { spawn } from "node:child_process";
import { toolsFromEnv } from "@/retrieval/server";
import { ffmpegShare, inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";
import type { Picture } from "./key-color";

/** A video this tall whose file does not say which color matrix it uses has the HD one (Rec. 709) to the browser. */
const HD_HEIGHT = 720;

/** Pixels ffmpeg made with the SD matrix (Rec. 601, its choice when the file names none), as the HD one gives them. */
function asHd(data: Uint8Array): void {
	const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)));
	for (let at = 0; at < data.length; at += 4) {
		const luma = 0.299 * data[at] + 0.587 * data[at + 1] + 0.114 * data[at + 2];
		const cb = (data[at + 2] - luma) / 1.772, cr = (data[at] - luma) / 1.402;
		data[at] = byte(luma + 1.5748 * cr);
		data[at + 1] = byte(luma - 0.1873 * cb - 0.4681 * cr);
		data[at + 2] = byte(luma + 1.8556 * cb);
	}
}

/**
 * The picture `seconds` into the file (0 for an image), about `width` pixels wide, in the colors the editor
 * shows. `media` is its size as the project stores it.
 */
export async function ffmpegPicture({ file, media, video, seconds, width = 320, signal, ffmpeg = toolsFromEnv().ffmpeg }: {
	file: string; media: { width: number; height: number }; video: boolean; seconds: number; width?: number; signal?: AbortSignal; ffmpeg?: string[];
}): Promise<Picture> {
	const outWidth = Math.max(2, Math.min(width, media.width));
	const outHeight = Math.max(2, Math.round((outWidth * media.height) / media.width));
	const [exe, ...args] = ffmpeg;
	let matrix: string | undefined;
	const data = await withJobSlot(signal, () => new Promise<Buffer>((resolve, reject) => {
		const child = inBackground(spawn(exe, [
			...args, "-hide_banner", "-nostats", "-loglevel", "info", ...ffmpegShare(), ...(seconds > 0 ? ["-ss", String(seconds)] : []), "-i", file, "-an", "-sn", "-dn",
			// `showinfo` says which color matrix the file names.
			"-vf", `showinfo,scale=${outWidth}:${outHeight}:flags=area`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1",
		], { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] }));
		const chunks: Buffer[] = [];
		let errors = "";
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			errors = (errors + chunk).slice(-4000);
			matrix ??= /color_space:(\w+)/.exec(errors)?.[1];
		});
		child.on("error", reject);
		child.on("close", (code) => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg failed: ${errors.trim().split("\n").slice(-3).join(" ") || `exit code ${code}`}`)));
	}));
	if (data.length < outWidth * outHeight * 4) throw new Error("ffmpeg read no picture at that moment");
	const pixels = new Uint8Array(data.buffer, data.byteOffset, outWidth * outHeight * 4);
	if (video && matrix === "unknown" && media.height >= HD_HEIGHT) asHd(pixels);
	return { width: outWidth, height: outHeight, data: pixels };
}
