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
import { ALPHA_PIXEL_FORMAT, convertLimits, encodeForBrowser, hasTransparentPixel, oneAtATime, probeVideo } from "@/media/video-convert-server";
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
	runner = runProcess, encodeRunner, onProgress, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: ConvertVideoOptions = {}) {
	if (typeof input.file !== "string" || !input.file.trim()) throw new Error("Pass --file with a video under AGENT_FILES_ROOT.");
	const base = await fs.realpath(filesRoot).catch(() => null);
	if (!base) throw new Error("AGENT_FILES_ROOT does not exist.");
	const source = await fileInside(base, input.file);
	if (!source) throw new Error(`No file at ${input.file} under AGENT_FILES_ROOT.`);
	const label = relativeOut(base, source);
	const run = (tool: string[], args: string[], what: string) => runTool(runner, tool, args, what, signal);
	const facts = await probeVideo(run, ffprobe, source).catch((error) => {
		if (fileFailure(error) && !signal.aborted) throw new Error(`${label} could not be read as a video: ${(error as Error).message}`);
		throw error;
	});
	if (!facts) throw new Error(`${label} has no video to convert.`);
	const answer = (target: string, made: (typeof TARGETS)[number], encoder: string | null, converted: boolean) => {
		const out = relativeOut(base, target);
		return {
			path: out, source: label, codec: facts.codec, hadAlpha: made.alpha, target: made.target, encoder, converted,
			asset: { path: out, type: "video" as const, name: path.parse(source).name },
		};
	};

	if (!input.replace) {
		const sourceTime = (await fs.stat(source)).mtimeMs;
		for (const made of TARGETS) {
			const earlier = await fileInside(base, `${label}${made.extension}`).catch(() => null);
			if (!earlier || (await fs.stat(earlier)).mtimeMs < sourceTime) continue;
			// A file of that name that FFmpeg cannot read, or that holds another codec, is not this command's: converted over.
			const found = await probeVideo(run, ffprobe, earlier).catch((error) => {
				if (fileFailure(error) && !signal.aborted) return null;
				throw error;
			});
			if (found?.codec === made.codec) return answer(earlier, made, null, false);
		}
	}

	// Transparent pixels, read from a few frames: the frames go to a private folder, not the files root.
	const alpha = ALPHA_PIXEL_FORMAT.test(facts.pixelFormat) && await withToolScratch(signal, base, (scratch, active) => hasTransparentPixel({
		run: (tool, args, what) => runTool(runner, tool, args, what, active), ffmpeg, input: source, dir: scratch, duration: facts.duration,
	})).catch((error) => {
		if (fileFailure(error) && !signal.aborted) throw new Error(`${label} could not be read as a video: ${(error as Error).message}`);
		throw error;
	});
	const made = TARGETS.find((target) => target.alpha === alpha)!;
	const target = `${source}${made.extension}`;
	// Written beside the target and renamed over it once done: one write, and an earlier conversion stays until then.
	// The name ends in the extension, which tells FFmpeg the container.
	const staged = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID().slice(0, 8)}${made.extension}`);
	const { maxBytes, maxMinutes } = convertLimits();
	const limit = Math.min(MAX_TIMER_MS, Math.round(maxMinutes * 60_000));
	const encode = (encodeRunner ?? ((onOutput) => (command, args, active, root) =>
		runProcess(command, args, active, root, { lowPriority: true, onStdout: onOutput })))(ffmpegProgressReader((seconds) => {
		if (facts.duration > 0) onProgress?.(Math.min(1, seconds / facts.duration));
	}));
	let deadline: AbortSignal | undefined;
	try {
		// One conversion at a time with the editor's imports: VP9 already uses every core. The time limit counts from the encode's start.
		const encoder = await oneAtATime(signal, () => encodeForBrowser({
			encode, runner, ffmpeg, input: source, output: staged, alpha, webm: alpha, maxBytes,
			signal: AbortSignal.any([signal, deadline = AbortSignal.timeout(limit)]),
		}));
		if ((await fs.stat(staged)).size >= maxBytes) {
			throw new Error(`The converted video would be larger than ${Math.round(maxBytes / MIB)} MB (BOPENCUT_CONVERT_MAX_MB); nothing was saved.`);
		}
		await renameWithRetry(staged, target, signal);
		return answer(target, made, encoder, true);
	} catch (error) {
		if (deadline?.aborted && !signal.aborted) {
			throw new Error(`${label} was not converted within ${maxMinutes} minutes (BOPENCUT_CONVERT_MAX_MINUTES); nothing was saved.`);
		}
		if (isDiskFull(error)) throw new Error(`The disk filled up while ${label} was converted. Free some space, then convert again.`);
		if (fileFailure(error) && !signal.aborted) throw new Error(`${label} could not be converted: ${(error as Error).message}`);
		throw error;
	} finally {
		await fs.rm(staged, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
	}
}
