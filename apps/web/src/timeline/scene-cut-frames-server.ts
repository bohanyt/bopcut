// The shot detector's frames of a stored video, read with ffmpeg, so the server can split a clip into its
// shots without a browser (the editor reads them with WebCodecs: scene-cut-frames). Node only.
import { spawn } from "node:child_process";
import { toolsFromEnv } from "@/retrieval/server";
import { withJobSlot } from "@/services/jobs/job-gate";
import { SCENE_FRAME_WIDTH, sceneSignalBuilder, type SceneSignal } from "./scene-cuts";

/** How far before the first time decoding starts (seconds), so the frame shown then is among those read. */
const LEAD = 0.25;

/**
 * What the shot detector needs of the video at each of `times` (source seconds, in order), as the editor
 * reads it: for each time, the last frame that starts at or before it. ffmpeg decodes every frame from a
 * little before the first time, and each frame's own time (from `showinfo`) picks the times it is shown
 * at, so a cut lands on the same frame as in the editor. A time before the first frame or after the last
 * gets a black frame. `media` is the picture's size as the project stores it.
 */
export async function ffmpegSceneSignal({ file, media, times, signal, ffmpeg = toolsFromEnv().ffmpeg }: {
	file: string;
	media: { width: number; height: number };
	times: number[];
	signal?: AbortSignal;
	ffmpeg?: string[];
}): Promise<SceneSignal> {
	const builder = sceneSignalBuilder();
	if (!times.length) return builder.done();
	const width = Math.max(2, Math.min(SCENE_FRAME_WIDTH, media.width));
	const height = Math.max(2, Math.round((width * media.height) / media.width));
	const frameBytes = width * height;
	const from = Math.max(0, times[0] - LEAD);
	const span = times[times.length - 1] - from + LEAD;
	const black = new Uint8Array(frameBytes);
	let next = 0;
	let shown: Uint8Array | null = null;
	// Each decoded frame and its time arrive on two streams: paired in order as both come in.
	const pictures: Uint8Array[] = [];
	const starts: number[] = [];
	const take = () => {
		while (pictures.length && starts.length) {
			const picture = pictures.shift()!, start = from + starts.shift()!;
			// The times before this frame starts showed the one before it.
			for (; next < times.length && times[next] < start - 1e-6; next++) builder.add(shown ?? black, width, height);
			shown = picture;
		}
	};
	const [exe, ...args] = ffmpeg;
	await withJobSlot(signal, () => new Promise<void>((resolve, reject) => {
		const child = spawn(exe, [
			...args, "-hide_banner", "-nostats", "-loglevel", "info", "-ss", String(from), "-i", file, "-t", String(span),
			"-an", "-sn", "-dn", "-fps_mode", "passthrough", "-vf", `scale=${width}:${height}:flags=area,format=gray,showinfo`,
			"-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
		], { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] });
		let pending: Buffer = Buffer.alloc(0), lines = "", errors = "";
		child.stdout.on("data", (chunk: Buffer) => {
			pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
			while (pending.length >= frameBytes) {
				pictures.push(new Uint8Array(pending.subarray(0, frameBytes)));
				pending = pending.subarray(frameBytes);
			}
			take();
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			lines += chunk;
			const end = lines.lastIndexOf("\n");
			if (end < 0) return;
			for (const line of lines.slice(0, end).split("\n")) {
				const time = line.includes("showinfo") ? /pts_time:\s*(-?\d+(?:\.\d+)?)/.exec(line) : null;
				if (time) starts.push(Number(time[1]));
				else if (line.trim()) errors = (errors + line + "\n").slice(-4000);
			}
			lines = lines.slice(end + 1);
			take();
		});
		child.on("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message)));
		child.on("close", (code) => {
			if (code !== 0) return reject(new Error(`ffmpeg failed: ${errors.trim().split(/\r?\n/).at(-1) ?? `exit code ${code}`}`));
			take();
			resolve();
		});
	}));
	// After the last frame: it is still shown until the clip's end, unless that is past the file's end.
	for (; next < times.length; next++) builder.add(shown ?? black, width, height);
	return builder.done();
}
