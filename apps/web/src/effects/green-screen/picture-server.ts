// A stored clip's picture read with ffmpeg, for the server's first guess of a screen's color (the editor
// reads it with WebCodecs: clip-picture). Node only.
import { spawn } from "node:child_process";
import { toolsFromEnv } from "@/retrieval/server";
import { withJobSlot } from "@/services/jobs/job-gate";
import type { Picture } from "./key-color";

/** The picture `seconds` into the file (0 for an image), about `width` pixels wide. `media` is its size as the project stores it. */
export async function ffmpegPicture({ file, media, seconds, width = 320, signal, ffmpeg = toolsFromEnv().ffmpeg }: {
	file: string; media: { width: number; height: number }; seconds: number; width?: number; signal?: AbortSignal; ffmpeg?: string[];
}): Promise<Picture> {
	const outWidth = Math.max(2, Math.min(width, media.width));
	const outHeight = Math.max(2, Math.round((outWidth * media.height) / media.width));
	const [exe, ...args] = ffmpeg;
	const data = await withJobSlot(signal, () => new Promise<Buffer>((resolve, reject) => {
		const child = spawn(exe, [
			...args, "-hide_banner", "-loglevel", "error", ...(seconds > 0 ? ["-ss", String(seconds)] : []), "-i", file, "-an", "-sn", "-dn",
			"-vf", `scale=${outWidth}:${outHeight}:flags=area`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1",
		], { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] });
		const chunks: Buffer[] = [];
		let errors = "";
		child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => { errors = (errors + chunk).slice(-2000); });
		child.on("error", reject);
		child.on("close", (code) => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg failed: ${errors.trim() || `exit code ${code}`}`)));
	}));
	if (data.length < outWidth * outHeight * 4) throw new Error("ffmpeg read no picture at that moment");
	return { width: outWidth, height: outHeight, data: new Uint8Array(data.buffer, data.byteOffset, outWidth * outHeight * 4) };
}
