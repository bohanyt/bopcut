import { type Runner, encoderArgs, runTool } from "@/retrieval/server";

// Which H.264 encoder converts a video without transparency on the editor's server: the GPU's when it has one
// that works, since an intra-frame recording (ProRes, DNxHD, SpeedHQ) then converts many times faster and the
// processor stays free for the editor; libx264 otherwise, and whenever the GPU's fails on a file.

/** The GPU encoders tried, in order, when none is configured. */
export function hardwareH264Encoders(platform: NodeJS.Platform = process.platform): string[] {
	return platform === "darwin" ? ["h264_videotoolbox"] : ["h264_nvenc", "h264_qsv", "h264_amf"];
}

/** An encoder that failed on a file is not chosen again for this long. */
const FAILED_FOR_MS = 5 * 60_000;
/** FFmpeg's encoder list, by FFmpeg command: asked once while the server runs. */
const listed = new Map<string, string>();
/** The GPU encoders that encoded a test frame, by FFmpeg command. */
const working = new Map<string, string[]>();
const failedUntil = new Map<string, number>();

/** For tests: forget what was found. */
export function resetH264Encoders() {
	listed.clear();
	working.clear();
	failedUntil.clear();
}

/** Remembers that `encoder` failed on a file, so the next conversions go straight to the next choice for a while. */
export function h264EncoderFailed(encoder: string, now = Date.now()) {
	failedUntil.set(encoder, now + FAILED_FOR_MS);
}

async function encoderList(run: (args: string[]) => Promise<string>, key: string): Promise<string> {
	const known = listed.get(key);
	if (known !== undefined) return known;
	const list = await run(["-hide_banner", "-encoders"]);
	listed.set(key, list);
	return list;
}

const lists = (list: string, encoder: string) => new RegExp(`^\\s*V\\S*\\s+${encoder}\\s`, "m").test(list);

/**
 * The H.264 encoders to try in order, ending with libx264. `configured` (BOPENCUT_VIDEO_ENCODER) comes first
 * when FFmpeg lists it, and `libx264` there means the processor only. Unset, each GPU encoder FFmpeg lists
 * encodes one small test frame, and the first that does comes first; the answer is kept while the server
 * runs. An encoder that failed on a file in the last few minutes is left out. Nothing found, or FFmpeg not
 * answering, leaves libx264 alone: the encode then says what is wrong.
 */
export async function h264Encoders({ ffmpeg, configured, runner, signal, platform = process.platform, now = Date.now() }: {
	ffmpeg: string[];
	configured?: string;
	runner: Runner;
	signal: AbortSignal;
	platform?: NodeJS.Platform;
	now?: number;
}): Promise<string[]> {
	const wanted = configured?.trim();
	if (wanted === "libx264") return ["libx264"];
	const key = ffmpeg.join("\0");
	const run = (args: string[]) => runTool(runner, ffmpeg, args, "ffmpeg", AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
	let choices: string[] = [];
	try {
		const list = await encoderList(run, key);
		if (wanted) {
			choices = lists(list, wanted) ? [wanted] : [];
		} else {
			let found = working.get(key);
			if (!found) {
				found = [];
				for (const encoder of hardwareH264Encoders(platform).filter((name) => lists(list, name))) {
					try {
						// Listed is not enough: a build lists NVENC on a computer without an NVIDIA GPU. Some encoders refuse small pictures.
						await run(["-v", "error", "-f", "lavfi", "-i", "color=s=256x256", "-frames:v", "1", "-c:v", encoder, "-f", "null", "-"]);
						found.push(encoder);
					} catch {
						signal.throwIfAborted();
					}
				}
				working.set(key, found);
			}
			choices = found.slice(0, 1);
		}
	} catch {
		signal.throwIfAborted();
	}
	return [...choices.filter((encoder) => (failedUntil.get(encoder) ?? 0) <= now), "libx264"];
}

/** FFmpeg's video arguments for an H.264 MP4 the browser plays: 4:2:0 (NV12 for Quick Sync, which takes no other), even sides, index first. */
export function h264Args(encoder: string): string[] {
	return [
		...encoderArgs(encoder), "-pix_fmt", encoder === "h264_qsv" ? "nv12" : "yuv420p",
		"-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-movflags", "+faststart",
	];
}
