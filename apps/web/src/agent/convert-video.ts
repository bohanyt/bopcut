// Converts a video under AGENT_FILES_ROOT that the browser cannot decode (SpeedHQ, ProRes, DNxHD, QuickTime
// Animation, HEVC where the browser lacks it) into one it can, saved next to it, by the rules of the editor's
// import (media/video-convert-server): PATH.webm (VP9 with transparency) when a frame has transparent pixels,
// else PATH.mp4 (H.264, the GPU's encoder when one works), every audio track kept. A draft or a bundle then
// adds the new path instead of failing on the codec.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDiskFull } from "@/media/convert-disk";
import { ffmpegProgressReader } from "@/media/convert-progress";
import { ALPHA_PIXEL_FORMAT, convertLimits, convertLowPriority, encodeForBrowser, encodeStallGuard, hasTransparentPixel, oneAtATime, probeVideo, type VideoFacts, wholeFrames } from "@/media/video-convert-server";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { fileProbeCommand, type Runner, runTool, toolsFromEnv } from "@/retrieval/server";
import { RetrievalError, ToolNotFound } from "@/retrieval/server-errors";
import { renameWithRetry } from "@/services/storage/server/files";
import { fileInside } from "./inside";
import { relativeOut } from "./voice";

const MIB = 1024 * 1024;
/** The longest timer the runtime keeps (about 24.8 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** What this command writes: the extension, and the codec found in it. WebM is written only for transparency. */
const TARGETS = [
	{ extension: ".webm", codec: "vp9", alpha: true, target: "vp9-webm-alpha" },
	{ extension: ".mp4", codec: "h264", alpha: false, target: "h264-mp4" },
] as const;
type Target = (typeof TARGETS)[number];

export type ConvertVideoInput = {
	/** A video under AGENT_FILES_ROOT. */
	file: string;
	/** Convert again even when a conversion newer than the file is there. */
	replace: boolean;
};

export type ConvertVideoOptions = {
	/** Runs the probes, and asks FFmpeg which encoders work. */
	runner?: Runner;
	/** The runner of the encode, given where FFmpeg's output goes as it prints it; by default at low priority, once a job slot is free. */
	encodeRunner?: (onOutput: (text: string) => void) => Runner;
	/** The share encoded, from 0 to 1, as FFmpeg reports it. */
	onProgress?: (fraction: number) => void;
	/** Waiting for the conversions before it, or converting (told when it has its turn). */
	onStage?: (stage: "waiting" | "converting") => void;
	ffmpeg?: string[];
	ffprobe?: string[];
};

/** A failure of FFmpeg on the file itself, not a stop or a missing tool. */
const fileFailure = (error: unknown) => error instanceof RetrievalError && !(error instanceof Cancelled) && !(error instanceof ToolNotFound);

/**
 * Converts `input.file` to PATH.webm or PATH.mp4 next to it. Without `replace`, a conversion of either name
 * that is newer than the file and holds the codec this command writes is answered as it is (`converted: false`).
 * A failed, cancelled or timed-out run leaves an earlier conversion as it was.
 */
export async function convertVideoCommand(input: ConvertVideoInput, filesRoot: string, signal: AbortSignal, {
	runner = runProcess, encodeRunner, onProgress, onStage, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: ConvertVideoOptions = {}) {
	if (typeof input.file !== "string" || !input.file.trim()) throw new Error("Pass --file with a video under AGENT_FILES_ROOT.");
	const base = await fs.realpath(filesRoot).catch(() => null);
	if (!base) throw new Error("AGENT_FILES_ROOT does not exist.");
	// A path that leads out of the folder, or to a folder, is refused.
	const source = await fileInside(base, input.file).catch(() => {
		throw new Error(`${input.file} is not a file under AGENT_FILES_ROOT.`);
	});
	if (!source) throw new Error(`No file at ${input.file} under AGENT_FILES_ROOT.`);
	const label = relativeOut(base, source);
	const { maxBytes, maxMinutes } = convertLimits();
	const limit = Math.min(MAX_TIMER_MS, Math.round(maxMinutes * 60_000));
	// Counted from here for the probes, and again from the encode's start, as the import counts it.
	let deadline = AbortSignal.timeout(limit);
	const probing = AbortSignal.any([signal, deadline]);
	const failure = (error: unknown, doing: string) => {
		if (deadline.aborted && !signal.aborted) {
			return new Error(`${label} was not converted within ${maxMinutes} minutes (BOPENCUT_CONVERT_MAX_MINUTES); nothing was saved.`);
		}
		if (isDiskFull(error)) return new Error(`The disk filled up while ${label} was converted. Free some space, then convert again.`);
		if (fileFailure(error) && !signal.aborted) return new Error(`${label} ${doing}: ${(error as Error).message}`);
		return error;
	};
	const answer = (facts: VideoFacts, target: string, made: Target, encoder: string | null, converted: boolean) => {
		const out = relativeOut(base, target);
		return {
			path: out, source: label, codec: facts.codec, hadAlpha: made.alpha, target: made.target, encoder, converted,
			asset: { path: out, type: "video" as const, name: path.parse(source).name },
		};
	};

	const run = (tool: string[], args: string[], what: string) => runTool(runner, tool, args, what, probing);
	const inspected: { facts: VideoFacts; earlier?: { file: string; made: Target }; alpha?: boolean } = await (async () => {
		const facts = await probeVideo(run, ffprobe, source);
		if (!facts) throw new Error(`${label} has no video to convert.`);
		if (!input.replace) {
			const sourceTime = (await fs.stat(source)).mtimeMs;
			// A picture with no alpha plane is never converted to WebM: a WebM of that name is not this command's.
			for (const made of TARGETS.filter((target) => !target.alpha || ALPHA_PIXEL_FORMAT.test(facts.pixelFormat))) {
				const file = await fileInside(base, `${label}${made.extension}`).catch(() => null);
				if (!file || (await fs.stat(file)).mtimeMs < sourceTime) continue;
				// A file of that name that FFmpeg cannot read, or that holds another codec, is not this command's: converted over.
				const found = await probeVideo(run, ffprobe, file).catch((error) => {
					if (fileFailure(error) && !probing.aborted) return null;
					throw error;
				});
				if (found?.codec === made.codec) return { facts, earlier: { file, made } };
			}
		}
		// Transparent pixels, read from a few frames: the frames go to a private folder, not the files root.
		const alpha = ALPHA_PIXEL_FORMAT.test(facts.pixelFormat) && await withToolScratch(probing, base, (scratch, active) => hasTransparentPixel({
			run: (tool, args, what) => runTool(runner, tool, args, what, active), ffmpeg, input: source, dir: scratch, duration: facts.duration,
		}));
		return { facts, alpha };
	})().catch((error) => {
		throw failure(error, "could not be read as a video");
	});
	const { facts, earlier } = inspected;
	if (earlier) return answer(facts, earlier.file, earlier.made, null, false);
	const alpha = inspected.alpha === true;

	const made = TARGETS.find((target) => target.alpha === alpha)!;
	const target = `${source}${made.extension}`;
	// Written beside the target and renamed over it once done: one write, and an earlier conversion stays until then.
	// The name ends in the extension, which tells FFmpeg the container.
	const staged = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID().slice(0, 8)}${made.extension}`);
	const stall = encodeStallGuard({ duration: facts.duration });
	const encode = (encodeRunner ?? ((onOutput) => (command, args, active, root) =>
		runProcess(command, args, active, root, { lowPriority: convertLowPriority(), onStdout: onOutput })))(ffmpegProgressReader((seconds) => {
		stall.advanced(seconds);
		if (facts.duration > 0) onProgress?.(Math.min(1, seconds / facts.duration));
	}, stall.reported));
	try {
		// One conversion at a time with the editor's imports: VP9 already uses every core.
		const encoder = await oneAtATime(signal, () => {
			onStage?.("converting");
			return encodeForBrowser({
				encode: stall.wrap(encode), runner, ffmpeg, input: source, videoFilter: wholeFrames(facts), output: staged, alpha, webm: alpha, maxBytes,
				signal: AbortSignal.any([signal, deadline = AbortSignal.timeout(limit)]),
			});
		}, () => onStage?.("waiting"));
		if ((await fs.stat(staged)).size >= maxBytes) {
			throw new Error(`The converted video would be larger than ${Math.round(maxBytes / MIB)} MB (BOPENCUT_CONVERT_MAX_MB); nothing was saved.`);
		}
		await renameWithRetry(staged, target, signal);
		return answer(facts, target, made, encoder, true);
	} catch (error) {
		throw failure(error, "could not be converted");
	} finally {
		await fs.rm(staged, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
	}
}
