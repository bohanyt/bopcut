// Runs a split recording's join (#1625, see split-join) with FFmpeg: the concat list goes in a scratch folder,
// and the parts are encoded once into a video the browser decodes (encodeForBrowser).
import { promises as fs } from "node:fs";
import path from "node:path";
import { type JoinPart, type JoinPlan, planSplitJoin } from "@/media/split-join";
import { encodeForBrowser } from "@/media/video-convert-server";
import type { Runner } from "@/retrieval/server";

/** Joins `parts` (in time order) into `output`, in real time or back to back; answers the encoder that wrote it and the plan. */
export async function joinSplitRecording({ parts, fps, realTime, alpha, webm, output, scratch, encode, runner, ffmpeg, maxBytes, signal, onRetry }: {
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
}): Promise<{ encoder: string; plan: JoinPlan }> {
	// The list's paths are read relative to the list: they are made absolute.
	const plan = planSplitJoin(parts.map((part) => ({ ...part, file: path.resolve(part.file) })), { fps, alpha, realTime });
	const list = path.join(scratch, "join.ffconcat");
	await fs.writeFile(list, plan.list);
	const encoder = await encodeForBrowser({
		encode, runner, ffmpeg, input: list, inputOptions: ["-f", "concat", "-safe", "0"], videoFilter: plan.videoFilter, audioFilter: plan.audioFilter,
		output, alpha, webm, maxBytes, signal, onRetry,
	});
	return { encoder, plan };
}
