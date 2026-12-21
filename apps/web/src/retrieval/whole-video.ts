// The whole of an online video, not re-encoded, in two sizes (#2053): a light copy that arrives in
// seconds and is edited at once, and the full quality that takes its place when it has come. Node only.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { FetchProgress } from "@/media/convert-progress";
import { secondsLeftAtPace } from "@/utils/time-left";
import { RetrievalError } from "./server-errors";
import {
	type Probe, type RetrievalDeps, type RetrievalTools, type RetrievedFile,
	cachedDownload, cacheKey, commonDownloadArgs, defaultRunner, parseInfo, runTool, sharedProgress, sourceInfo, toolsFromEnv, ytDlpJobArgs,
} from "./server";
import { formatTime } from "./time";

/** `light` is a small copy to edit with; `full` is the size sections are fetched in (BOPENCUT_RETRIEVE_HEIGHT). */
export type VideoQuality = "light" | "full";
/** The size of the picture: its shorter side is what a "1080p" link means, also for an upright video. */
export type LargerVersion = { width: number; height: number; fps?: number };
export type WholeVideo = RetrievedFile & {
	/** Seconds. */
	duration?: number;
	/** The size `full` comes in; absent when this copy is already the largest one. */
	larger?: LargerVersion;
};

/** The shorter side of the light copy's picture. */
export const LIGHT_SIZE = 360;
const sizeOf = (quality: VideoQuality, tools: Pick<RetrievalTools, "defaultHeight">) =>
	quality === "light" ? Math.min(LIGHT_SIZE, tools.defaultHeight) : tools.defaultHeight;

const PROGRESS = "bopcut-progress ";

/**
 * yt-dlp arguments for the whole video, as the site has it (only packed into an MP4): the largest up to
 * `size` on its shorter side, H.264 and AAC first among equals. A running live stream and a video longer
 * than `maxSeconds` are passed over.
 */
export function wholeVideoArgs({ url, size, maxSeconds, tools, output }: {
	url: string; size: number; maxSeconds: number; tools: RetrievalTools; output: string;
}): string[] {
	return [
		...commonDownloadArgs(tools, `!is_live & duration<=?${maxSeconds}`, "--progress"),
		"-f", "bv*+ba/b", "-S", `res:${size},vcodec:h264,acodec:aac`,
		"--merge-output-format", "mp4", "--remux-video", "mp4", "--concurrent-fragments", "4",
		"--newline", "--progress-template",
		`download:${PROGRESS}%(progress.{status,downloaded_bytes,total_bytes,total_bytes_estimate})j %(info.{vcodec,acodec})j`,
		"-o", output, "--", url,
	];
}

type Format = { width?: number; height?: number; fps?: number; vcodec?: string | null };
type VideoInfo = Probe & Format & { formats?: Format[]; requested_formats?: Format[] };

const shortSide = (format: Format) => Math.min(format.width ?? 0, format.height ?? 0);

/** The picture yt-dlp picks up to `size`, when it is larger than the one `info` says was fetched. */
export function largerVersion(info: VideoInfo, size: number): LargerVersion | undefined {
	const hasPicture = (format: Format) => format.vcodec !== "none" && shortSide(format) > 0;
	const fetched = (info.requested_formats ?? [info]).find(hasPicture);
	if (!fetched) return undefined;
	const h264 = (format: Format) => (format.vcodec?.startsWith("avc1") ? 1 : 0);
	const [best] = (info.formats ?? []).filter((format) => hasPicture(format) && shortSide(format) <= size)
		.sort((a, b) => shortSide(b) - shortSide(a) || h264(b) - h264(a) || (b.fps ?? 0) - (a.fps ?? 0));
	if (!best || shortSide(best) <= shortSide(fetched)) return undefined;
	return { width: best.width as number, height: best.height as number, ...(best.fps && best.fps >= 1 && { fps: best.fps }) };
}

/**
 * Reads the progress lines of wholeVideoArgs. The picture and the sound often come as two files, the
 * picture first: `pictureShare` is how much of the whole it is taken to be.
 */
export function videoProgressReader(pictureShare: number, report: (progress: FetchProgress) => void, now: () => number = Date.now): (text: string) => void {
	let rest = "", finished = 0, highest = 0;
	let first: { at: number; fraction: number } | null = null;
	return (text) => {
		const lines = (rest + text).split(/\r?\n/);
		rest = lines.pop() ?? "";
		for (const line of lines) {
			const match = line.startsWith(PROGRESS) ? /^(\{.*\}) (\{.*\})$/.exec(line.slice(PROGRESS.length).trim()) : null;
			if (!match) continue;
			let progress: { status?: string; downloaded_bytes?: number; total_bytes?: number; total_bytes_estimate?: number };
			let format: { vcodec?: string | null; acodec?: string | null };
			try {
				progress = JSON.parse(match[1]);
				format = JSON.parse(match[2]);
			} catch {
				continue;
			}
			const bytes = progress.downloaded_bytes ?? 0;
			const total = progress.total_bytes ?? progress.total_bytes_estimate;
			const soundOnly = format.vcodec === "none", pictureOnly = format.acodec === "none";
			const [from, share] = soundOnly ? [pictureShare, 1 - pictureShare] : [0, pictureOnly ? pictureShare : 1];
			if (total && total > 0) highest = Math.max(highest, from + share * Math.min(1, bytes / total));
			if (total) first ??= { at: now(), fraction: highest };
			const secondsLeft = !total || !first ? null : secondsLeftAtPace({ elapsedMs: now() - first.at, done: highest - first.fraction, fraction: highest });
			report({ stage: "fetching", fraction: total ? highest : null, secondsLeft, bytes: finished + bytes });
			if (progress.status === "finished") finished += bytes;
		}
	};
}

/** Fetches the whole video at `url` in one of its two sizes, cached by link and size like a section. */
export async function fetchWholeVideo({ url, quality }: { url: string; quality: VideoQuality }, deps: RetrievalDeps): Promise<WholeVideo> {
	const tools = deps.tools ?? toolsFromEnv(deps.env);
	const size = sizeOf(quality, tools);
	const key = cacheKey(["video", url, size]);
	return sharedProgress(deps, key, (onFetchProgress) => cachedDownload<WholeVideo>(deps, key, "retrieved", ".mp4", async (scratch, signal) => {
		const args = wholeVideoArgs({ url, size, maxSeconds: tools.maxSectionSeconds, tools, output: path.join(scratch, "video.%(ext)s") });
		// yt-dlp prints progress on stdout, or on stderr in some of its versions when it is quiet.
		const read = () => videoProgressReader(quality === "light" ? 0.75 : 0.95, onFetchProgress);
		const info = parseInfo(await runTool(deps.runner ?? defaultRunner, tools.ytdlp, [...ytDlpJobArgs(scratch), ...args], "yt-dlp", signal, deps.filesRoot, undefined,
			{ onStdout: read(), onStderr: read() })) as VideoInfo | undefined;
		const file = path.join(scratch, "video.mp4");
		if (!info || !(await fs.stat(file).then((stat) => stat.isFile(), () => false))) {
			throw new RetrievalError(`nothing was downloaded: the link has no video, is a live stream that is still running, or is longer than ${formatTime(tools.maxSectionSeconds)}`);
		}
		const duration = typeof info.duration === "number" && info.duration > 0 ? info.duration : undefined;
		const larger = largerVersion(info, tools.defaultHeight);
		return { file, result: {
			type: "video", mime: "video/mp4", name: info.title ?? "video", source: { ...sourceInfo(info, url, 0, duration ?? 0), link: info.webpage_url || url },
			...(duration !== undefined && { duration }), ...(larger && { larger }),
		} };
	}));
}
