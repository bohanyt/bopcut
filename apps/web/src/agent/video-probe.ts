// What a video tool needs to know of its source before FFmpeg runs: the picture's size and frame rate, the length,
// whether it is a picture, and whether the chosen sound track is there.
import { Cancelled } from "@/retrieval/jobs";
import type { Runner } from "@/retrieval/server";
import { toolFailure } from "./tool-source";

/** Square pixels, even sides: what x264 and the editor expect. */
export const SQUARE_VIDEO = "scale=trunc(iw*sar/2)*2:trunc(ih/2)*2,setsar=1";

export type Probed = { width: number; height: number; fps: number; seconds: number | null; still: boolean; sound: boolean };

export async function probeVideo(ffprobe: string[], file: string, audioTrack: number, runner: Runner, signal: AbortSignal, filesRoot: string): Promise<Probed | null> {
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
