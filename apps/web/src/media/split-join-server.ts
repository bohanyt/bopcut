// Runs a split recording's join (#1625, see split-join) with FFmpeg: the concat list goes in a scratch folder.
// Parts the browser already decodes, with nothing missing between them, are put together as they are; others are
// encoded once into a video the browser decodes (encodeForBrowser).
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDiskFull } from "@/media/convert-disk";
import { type JoinPart, type JoinPlan, planSplitJoin } from "@/media/split-join";
import { encodeForBrowser, probeVideo } from "@/media/video-convert-server";
import { Cancelled } from "@/retrieval/jobs";
import { type Runner, runTool } from "@/retrieval/server";
import { RetrievalError, ToolNotFound } from "@/retrieval/server-errors";

export type JoinOptions = {
	parts: readonly JoinPart[];
	fps: number;
	realTime: boolean;
	/** Transparent gaps and a VP9 WebM with alpha, when the parts have transparent pixels. */
	alpha: boolean;
	webm: boolean;
	output: string;
	/** A private folder for the list. */
	scratch: string;
	encode: Runner;
	runner: Runner;
	ffmpeg: string[];
	maxBytes: number;
	signal: AbortSignal;
	onRetry?: () => void;
};

/** The concat demuxer's input for a list, its paths made absolute: it reads relative ones from the list's folder. */
async function listInput(scratch: string, list: string): Promise<string[]> {
	const file = path.join(scratch, "join.ffconcat");
	await fs.writeFile(file, list);
	return ["-f", "concat", "-safe", "0", "-i", file];
}
const absolute = (parts: readonly JoinPart[]) => parts.map((part) => ({ ...part, file: path.resolve(part.file) }));

/** Joins `parts` (in time order) into `output`, in real time or back to back; answers the encoder that wrote it and the plan. */
export async function joinSplitRecording({ parts, fps, realTime, alpha, webm, output, scratch, encode, runner, ffmpeg, maxBytes, signal, onRetry }: JoinOptions): Promise<{ encoder: string; plan: JoinPlan }> {
	const plan = planSplitJoin(absolute(parts), { fps, alpha, realTime });
	const input = await listInput(scratch, plan.list);
	const encoder = await encodeForBrowser({
		encode, runner, ffmpeg, input: input[input.length - 1], inputOptions: input.slice(0, -2), videoFilter: plan.videoFilter, audioFilter: plan.audioFilter,
		output, alpha, webm, maxBytes, signal, onRetry,
	});
	return { encoder, plan };
}

/** Codecs whose parts can be put together without encoding, and whether they go in a WebM. */
const COPIED: Record<string, { webm: boolean }> = { h264: { webm: false }, hevc: { webm: false }, vp8: { webm: true }, vp9: { webm: true }, av1: { webm: true } };
/** Files probed at once. */
const PROBES_AT_ONCE = 8;

/**
 * The container the parts go in when they can be put together as they are, or null: one codec a browser may decode,
 * with the same picture, decoder setup and sound tracks in every file (a recorder's parts have them; files from
 * elsewhere may not, and FFmpeg takes the streams of the first).
 */
export async function copyableParts({ run, ffprobe, files }: {
	run: (tool: string[], args: string[], label: string) => Promise<string>;
	ffprobe: string[];
	files: readonly string[];
}): Promise<{ webm: boolean } | null> {
	let first: { key: string; codec: string } | null = null;
	for (let at = 0; at < files.length; at += PROBES_AT_ONCE) {
		const answers = await Promise.all(files.slice(at, at + PROBES_AT_ONCE).map((file) => run(ffprobe, [
			"-v", "error", "-show_data_hash", "MD5", "-show_entries",
			"stream=codec_type,codec_name,width,height,pix_fmt,time_base,extradata_hash,sample_rate,channels", "-of", "json", file,
		], "ffprobe")));
		for (const answer of answers) {
			let streams: { codec_type?: unknown; codec_name?: unknown }[];
			try {
				streams = JSON.parse(answer).streams ?? [];
			} catch {
				return null;
			}
			const codec = streams.find(({ codec_type }) => codec_type === "video")?.codec_name;
			if (typeof codec !== "string") return null;
			// Timecode and data tracks are not joined.
			const key = JSON.stringify(streams.filter(({ codec_type }) => codec_type === "video" || codec_type === "audio"));
			first ??= { key, codec };
			if (key !== first.key) return null;
		}
	}
	return (first && COPIED[first.codec]) ?? null;
}

/** How far the joined picture's length may be from the parts' together, in seconds, before it is taken for a bad join. */
const COPY_SLACK = 0.5;

/**
 * Joins `parts` without encoding the picture: many times faster than encoding it, with nothing lost. They have no gaps between
 * them; `realTime` still puts each where it started, which may be a part of a frame off the end of the one before and
 * would add up over many. The sound is encoded again, so each part's starts with its picture. False when FFmpeg could
 * not, or the result is not as long as the parts: encode them then. A stop, a full disk or a missing FFmpeg is thrown.
 */
export async function copySplitRecording({ parts, fps, realTime, webm, output, scratch, encode, runner, ffmpeg, ffprobe, maxBytes, signal }: Omit<JoinOptions, "alpha" | "onRetry"> & { ffprobe: string[] }): Promise<boolean> {
	// Back to back, each part starts where the picture before it ends: sound that runs past a part's last frame would hold the next one back.
	let start = 0;
	const following = absolute(parts).map((part) => {
		const placed = realTime ? part : { ...part, start };
		start += part.duration;
		return placed;
	});
	const plan = planSplitJoin(following, { fps, alpha: false, realTime: true });
	try {
		await runTool(encode, ffmpeg, [
			"-hide_banner", "-loglevel", "error", "-nostdin", ...await listInput(scratch, plan.list), "-map", "0:v:0", "-map", "0:a?", "-c:v", "copy",
			...(webm ? ["-c:a", "libopus", "-b:a", "160k"] : ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]),
			"-af", plan.audioFilter!, "-fs", String(maxBytes), "-progress", "pipe:1", "-nostats", output,
		], "ffmpeg", signal);
		const made = await probeVideo((tool, args, label) => runTool(runner, tool, args, label, signal), ffprobe, output);
		if (made && Math.abs(made.duration - plan.duration) <= COPY_SLACK) return true;
		console.warn(`The parts joined without encoding are ${made?.duration ?? 0} s instead of ${plan.duration} s, so they are encoded.`);
	} catch (error) {
		if (signal.aborted || !(error instanceof RetrievalError) || error instanceof Cancelled || error instanceof ToolNotFound || isDiskFull(error)) throw error;
		console.warn("The parts could not be joined without encoding, so they are encoded:", error.message);
	}
	await fs.rm(output, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
	return false;
}
