// The shot detector's frames of a stored video, read with ffmpeg, so the server can split a clip into its
// shots without a browser (the editor reads them with WebCodecs: scene-cut-frames). Node only.
import { spawn } from "node:child_process";
import { toolsFromEnv } from "@/retrieval/server";
import { ffmpegShare, inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";
import { SCENE_FRAME_WIDTH, sceneSignalBuilder, type SceneSignal } from "./scene-cuts";

/** How far before the first time decoding starts (seconds), so the frame shown then is among those read. */
const LEAD = 0.25;
/**
 * How much earlier each new try starts when a seek landed after the first time (seconds); then the start of
 * the file. A seek into a file without an index (MPEG-TS) can land on a key frame after the time asked for.
 */
const EARLIER = [5, 30];

/**
 * What the shot detector needs of the video at each of `times` (source seconds, in order), as the editor
 * reads it: for each time, the last frame that starts at or before it. Times are the file's own timestamps,
 * as the editor's decoder gives them (a file can start after 0, as MPEG-TS does), so ffmpeg seeks by them
 * (`-seek_timestamp`). It decodes every frame from a little before the first time, and each frame's own
 * time (from `showinfo`) picks the times it is shown at, so a cut lands on the same frame as in the editor.
 * A time before the first frame gets a black frame, and one after the last frame gets that frame, as in
 * the editor. `media` is the picture's size as the project stores it.
 */
export async function ffmpegSceneSignal({ file, media, times, signal, ffmpeg = toolsFromEnv().ffmpeg }: {
	file: string;
	media: { width: number; height: number };
	times: number[];
	signal?: AbortSignal;
	ffmpeg?: string[];
}): Promise<SceneSignal> {
	if (!times.length) return sceneSignalBuilder().done();
	const width = Math.max(2, Math.min(SCENE_FRAME_WIDTH, media.width));
	const height = Math.max(2, Math.round((width * media.height) / media.width));
	const first = Math.max(0, times[0] - LEAD);
	for (const from of [first, ...EARLIER.map((earlier) => Math.max(0, first - earlier)).filter((from) => from < first), 0]) {
		const read = await readFrom({ file, times, from, width, height, signal, ffmpeg });
		if (read) return read;
	}
	throw new Error("ffmpeg could not read the clip's first frame");
}

/**
 * The signal from one ffmpeg run that starts decoding at `from`, or null when its seek landed after the
 * first time (a frame before the first one decoded was shown then) and an earlier start must be tried.
 */
async function readFrom({ file, times, from, width, height, signal, ffmpeg }: {
	file: string; times: number[]; from: number; width: number; height: number; signal?: AbortSignal; ffmpeg: string[];
}): Promise<SceneSignal | null> {
	const builder = sceneSignalBuilder();
	const frameBytes = width * height;
	const span = times[times.length - 1] - from + LEAD;
	const black = new Uint8Array(frameBytes);
	let next = 0;
	let shown: Uint8Array | null = null;
	let late = false;
	let lastStart = -Infinity;
	// Each decoded frame and its time arrive on two streams: paired in order as both come in.
	const pictures: Uint8Array[] = [];
	const starts: number[] = [];
	const stop = new AbortController();
	const take = () => {
		while (pictures.length && starts.length && !late) {
			const picture = pictures.shift()!, time = starts.shift()!;
			// A frame without a time is shown right after the one before it.
			const start = Number.isFinite(time) ? from + time : lastStart;
			lastStart = start;
			if (!shown && from > 0 && start > times[0] + 1e-6) {
				late = true;
				stop.abort();
				return;
			}
			// The times before this frame starts showed the one before it.
			for (; next < times.length && times[next] < start - 1e-6; next++) builder.add(shown ?? black, width, height);
			shown = picture;
		}
	};
	const [exe, ...args] = ffmpeg;
	await withJobSlot(signal, () => new Promise<void>((resolve, reject) => {
		const child = inBackground(spawn(exe, [
			...args, "-hide_banner", "-nostats", "-loglevel", "info", ...ffmpegShare(), "-seek_timestamp", "1", "-ss", String(from), "-i", file, "-t", String(span),
			"-an", "-sn", "-dn", "-fps_mode", "passthrough", "-vf", `scale=${width}:${height}:flags=area,format=gray,showinfo`,
			"-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
		], { windowsHide: true, signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, stdio: ["ignore", "pipe", "pipe"] }));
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
				// One line per frame ("n: 3 pts: … pts_time:0.1 …"); its other lines (side data) have no frame number.
				const frame = line.includes("showinfo") ? /\bn:\s*\d+\s.*?pts_time:\s*(\S+)/.exec(line) : null;
				if (frame) starts.push(Number(frame[1]));
				else if (line.trim() && !line.includes("showinfo")) errors = (errors + line + "\n").slice(-4000);
			}
			lines = lines.slice(end + 1);
			take();
		});
		child.on("error", (error: NodeJS.ErrnoException) => {
			if (late) return resolve();
			reject(new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message));
		});
		child.on("close", (code) => {
			if (late) return resolve();
			if (code !== 0) return reject(new Error(`ffmpeg failed: ${errors.trim().split(/\r?\n/).at(-1) ?? `exit code ${code}`}`));
			take();
			resolve();
		});
	}));
	if (late) return null;
	// After the last frame: it is still shown, as the editor shows it.
	for (; next < times.length; next++) builder.add(shown ?? black, width, height);
	return builder.done();
}
