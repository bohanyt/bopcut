import { promises as fs } from "node:fs";
import path from "node:path";
import {
	convertScratch, convertSpaceProblem, defaultConvertScratchRoot, diskFilled, type FreeSpace, freeSpace, isDiskFull, recoverConvertScratch, removeFolder,
} from "@/media/convert-disk";
import { CONVERT_ID_HEADER, ffmpegProgressReader, progressReporter, secondsLeft } from "@/media/convert-progress";
import { h264Args, h264EncoderFailed, h264Encoders } from "@/media/h264-encoder";
import { UPLOAD_IDLE_MS, UploadStalled, saveLimited, streamFile } from "@/media/gif-server";
import { VIDEO_ALPHA_HEADER, VIDEO_TARGET_HEADER } from "@/media/media-utils";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess } from "@/retrieval/process";
import { type Runner, defaultRunner, fileProbeCommand, runTool, toolsFromEnv, vp9Args } from "@/retrieval/server";
import { RetrievalError, ToolNotFound } from "@/retrieval/server-errors";
import { waitWithAbort } from "@/utils/abort";

const MIB = 1024 * 1024;
/** The longest timer the runtime keeps (about 24.8 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Removes a scratch folder, retrying a file a virus scanner still holds; a folder left behind is not an error. */
const removeScratch = (dir: string) => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});

function positive(value: string | undefined, fallback: number): number {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Limits of one conversion: BOPENCUT_CONVERT_MAX_MB (default 16384) for the file sent and for the
 * converted file, BOPENCUT_CONVERT_MAX_MINUTES (default 180) of encoding, counted once the file is in.
 */
export function convertLimits(env: Record<string, string | undefined> = process.env): { maxBytes: number; maxMinutes: number } {
	return {
		maxBytes: Math.round(positive(env.BOPENCUT_CONVERT_MAX_MB, 16384) * MIB),
		maxMinutes: positive(env.BOPENCUT_CONVERT_MAX_MINUTES, 180),
	};
}

/**
 * Whether conversion encodes run at low priority behind the job gate (the default), so the editor and exports
 * come first. BOPENCUT_CONVERT_NORMAL_PRIORITY=1 runs them at normal priority without a job slot: faster where
 * the system keeps a low-priority job at base clock, at the cost of a slower editor meanwhile.
 */
export function convertLowPriority(env: Record<string, string | undefined> = process.env): boolean {
	return env.BOPENCUT_CONVERT_NORMAL_PRIORITY?.trim() !== "1";
}

/** How long an encode may write nothing new once FFmpeg reports, before it is stopped. */
export const ENCODE_STALL_MS = 5 * 60_000;

/** An encode that stopped moving forward (FFmpeg hung on the file, or a stuck GPU encoder): the next encoder may still convert it. */
export class EncodeStalled extends RetrievalError {}

/**
 * Stops an encode that stopped making progress, instead of letting it run until the time limit. Feed it what
 * ffmpegProgressReader reads: `advanced` gets the seconds of output FFmpeg says it wrote, `reported` the end of
 * each report. Runs through `wrap(runner)` are watched, each from its first report, so the wait for a job slot
 * is not counted; a run that reports but writes no first frame is watched too. Newer FFmpeg keeps reporting
 * while stuck, older FFmpeg goes quiet: either way the seconds stop growing. Not watched from 99% of `duration`
 * on, while FFmpeg finishes the file (an MP4's index moved to the front) without writing more video, nor while
 * the computer sleeps.
 */
export function encodeStallGuard({ duration, stallMs = ENCODE_STALL_MS, checkMs = Math.min(5_000, stallMs / 4), now = Date.now }: {
	duration: number;
	stallMs?: number;
	checkMs?: number;
	now?: () => number;
}): { advanced(seconds: number): void; reported(): void; wrap(runner: Runner): Runner } {
	// The furthest point written and when it was reached; -1 s while FFmpeg reports no time yet.
	let last: { seconds: number; at: number } | null = null;
	return {
		advanced(seconds) {
			if (!last || seconds > last.seconds) last = { seconds, at: now() };
		},
		reported() {
			last ??= { seconds: -1, at: now() };
		},
		wrap: (runner) => async (command, args, signal, filesRoot) => {
			last = null;
			const stall = new AbortController();
			let checked = now();
			const check = setInterval(() => {
				const at = now();
				// A check far later than due: the computer slept, or the server froze, and FFmpeg with it.
				if (last && at - checked > checkMs * 4) last.at += at - checked - checkMs;
				checked = at;
				const finishing = last && duration > 0 && last.seconds >= duration * 0.99;
				if (last && !finishing && at - last.at >= stallMs) stall.abort();
			}, checkMs);
			try {
				return await runner(command, args, signal ? AbortSignal.any([signal, stall.signal]) : stall.signal, filesRoot);
			} catch (error) {
				if (stall.signal.aborted && !signal?.aborted) {
					const minutes = Math.max(1, Math.round(stallMs / 60_000));
					throw new EncodeStalled(`FFmpeg wrote nothing new for ${minutes} minute${minutes === 1 ? "" : "s"}, so it was stopped`);
				}
				throw error;
			} finally {
				clearInterval(check);
			}
		},
	};
}

/** Pixel formats that carry an alpha plane (FFmpeg's names). */
export const ALPHA_PIXEL_FORMAT = /^(yuva|gbrap|rgba|bgra|argb|abgr|ya8|ya16|yaf|ayuv|vuya|uyva|pal8)/;

export type VideoFacts = {
	pixelFormat: string;
	duration: number;
	codec: string;
	/** Each frame holds two moments, one in every other line (camcorders, DVDs, TV). */
	interlaced: boolean;
};

/**
 * Makes whole frames of interlaced ones, whose moving edges would show as combs; a frame that is whole stays as
 * it is. One frame per frame, so the frame rate stays.
 */
export const wholeFrames = ({ interlaced }: { interlaced?: boolean }): string | null => (interlaced ? "bwdif=mode=send_frame:deint=interlaced" : null);

/** The first video stream's pixel format, codec and length (the file's when the stream has none), or null when there is no video stream. */
export async function probeVideo(run: (tool: string[], args: string[], label: string) => Promise<string>, ffprobe: string[], input: string): Promise<VideoFacts | null> {
	const output = await run(ffprobe, [
		"-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt,field_order,duration:format=duration", "-of", "json", input,
	], "ffprobe");
	let parsed: { streams?: { codec_name?: unknown; pix_fmt?: unknown; field_order?: unknown; duration?: unknown }[]; format?: { duration?: unknown } };
	try {
		parsed = JSON.parse(output);
	} catch {
		throw new RetrievalError("ffprobe failed: its answer could not be read");
	}
	const stream = parsed.streams?.[0];
	if (!stream) return null;
	// The video's own length: sound that runs on past the picture would put samples after its last frame.
	const duration = [stream.duration, parsed.format?.duration].map(Number).find((value) => Number.isFinite(value) && value > 0) ?? 0;
	const codec = typeof stream.codec_name === "string" ? stream.codec_name : "";
	return {
		pixelFormat: typeof stream.pix_fmt === "string" ? stream.pix_fmt : "", duration, codec,
		// ffprobe does not say it of DV tapes, which nearly always are.
		interlaced: codec === "dvvideo" || ["tt", "bb", "tb", "bt"].includes(String(stream.field_order)),
	};
}

/**
 * Whether a frame of the video has a pixel that is not fully opaque. A pixel format with an alpha plane
 * is not enough: many ProRes 4444 files keep the plane fully opaque. Frames are read at the start and at
 * a quarter, half and three quarters of the length, each one decoded alone.
 */
export async function hasTransparentPixel({ run, ffmpeg, input, dir, duration }: {
	run: (tool: string[], args: string[], label: string) => Promise<string>;
	ffmpeg: string[];
	input: string;
	dir: string;
	duration: number;
}): Promise<boolean> {
	const times = duration > 0 ? [0, 0.25, 0.5, 0.75].map((share) => share * duration) : [0];
	for (const [index, time] of times.entries()) {
		const frame = path.join(dir, `alpha-${index}.gray`);
		await run(ffmpeg, [
			"-hide_banner", "-loglevel", "error", "-nostdin", "-ss", time.toFixed(3), "-i", input,
			// Through RGBA first: alphaextract refuses a palette picture (pal8) that keeps its alpha in the palette.
			"-map", "0:v:0", "-frames:v", "1", "-vf", "format=rgba,alphaextract", "-f", "rawvideo", "-pix_fmt", "gray", frame,
		], "ffmpeg");
		const alpha = await fs.readFile(frame).catch(() => null);
		if (alpha?.some((value) => value < 255)) return true;
	}
	return false;
}

/** `args` with `filter` run first: put before the filter they already have (FFmpeg keeps only the last -vf), or added. */
export function withVideoFilter(args: string[], filter?: string | null): string[] {
	if (!filter) return args;
	const at = args.indexOf("-vf");
	return at < 0 || at === args.length - 1 ? [...args.slice(0, at < 0 ? args.length : at), "-vf", filter] : [...args.slice(0, at + 1), `${filter},${args[at + 1]}`, ...args.slice(at + 2)];
}

/** FFmpeg's words for data it cannot read: no other encoder would do better on the file. */
const UNREADABLE_INPUT = /Invalid data found when processing input|Error while decoding|moov atom not found|could not find codec parameters/i;

/**
 * Encodes `input` into `output` as a video the browser decodes, every audio track kept: VP9 WebM when `webm`
 * (with transparency when `alpha`), else H.264 MP4 on the GPU's encoder when one works (see h264-encoder).
 * A GPU encoder that fails on the file (busy, out of memory, a size it refuses) leaves it to the next choice,
 * from a fresh output, and `onRetry` is told. A stop, a full disk, data FFmpeg cannot read, or the last choice
 * failing is thrown. `encode` runs the encode (FFmpeg writes `-progress` lines to its stdout); `runner` asks
 * FFmpeg which encoders work. `inputOptions` go before the input (a concat list's `-f concat`), and the
 * filters run before the encoder's own. Answers the encoder that converted it.
 */
export async function encodeForBrowser({ encode, runner, ffmpeg, input, inputOptions = [], videoFilter, audioFilter, output, alpha, webm, maxBytes, signal, onRetry }: {
	encode: Runner;
	runner: Runner;
	ffmpeg: string[];
	input: string;
	inputOptions?: string[];
	videoFilter?: string | null;
	audioFilter?: string | null;
	output: string;
	alpha: boolean;
	webm: boolean;
	maxBytes: number;
	signal: AbortSignal;
	onRetry?: () => void;
}): Promise<string> {
	const audio = webm ? ["-c:a", "libopus", "-b:a", "160k"] : ["-c:a", "aac", "-b:a", "192k"];
	// VP9 has no GPU encoder that keeps alpha; H.264 takes the GPU's when one works.
	const choices = webm ? ["libvpx-vp9"] : await h264Encoders({ ffmpeg, configured: process.env.BOPENCUT_VIDEO_ENCODER, runner, signal });
	// GPU encoders that failed on this file: remembered as failed once another encoder converts it, so a file
	// that no encoder can convert does not turn the GPU off for the next ones.
	const failed: string[] = [];
	for (let index = 0; ; index++) {
		const encoder = choices[index];
		const video = withVideoFilter(webm ? vp9Args("import", { alpha }) : h264Args(encoder), videoFilter);
		try {
			await runTool(encode, ffmpeg, [
				"-hide_banner", "-loglevel", "error", "-nostdin", ...inputOptions, "-i", input,
				"-map", "0:v:0", "-map", "0:a?", ...video, ...audio, ...(audioFilter ? ["-af", audioFilter] : []), "-fs", String(maxBytes),
				// key=value lines on stdout as it goes: the share encoded.
				"-progress", "pipe:1", "-nostats", output,
			], "ffmpeg", signal);
			for (const gpu of failed) h264EncoderFailed(gpu);
			return encoder;
		} catch (error) {
			const last = index === choices.length - 1;
			if (last || webm || signal.aborted || !(error instanceof RetrievalError) || error instanceof Cancelled || isDiskFull(error) ||
				UNREADABLE_INPUT.test(error.message)) throw error;
			failed.push(encoder);
			console.warn(`${encoder} could not convert the video, so the next encoder does:`, error.message);
			await fs.rm(output, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
			onRetry?.();
		}
	}
}

// One conversion runs at a time: VP9 already uses every core, so a second one only slows both down.
let lastConversion: Promise<unknown> = Promise.resolve();
/** Conversions queued or running. */
let conversions = 0;

/** Runs `run` after the conversions before it (the editor's imports and the agent's convert_video); `onWait` is called first when it has to wait. */
export function oneAtATime<T>(signal: AbortSignal, run: () => Promise<T>, onWait?: () => void): Promise<T> {
	const previous = lastConversion;
	if (conversions > 0) onWait?.();
	conversions++;
	const result = (async () => {
		try {
			await waitWithAbort(previous.catch(() => {}), signal);
			signal.throwIfAborted();
			return await run();
		} finally {
			conversions--;
		}
	})();
	lastConversion = result.catch(() => {});
	return result;
}

// FFmpeg commands found to run, with their ffprobe: asked once, then not again while the server runs.
const ffmpegFound = new Set<string>();

/**
 * `GET /api/agent/video-convert`: whether FFmpeg and its ffprobe run here, asked before a file is sent so
 * that a computer without them does not upload gigabytes to hear so. 503 with the reason when one is
 * missing or fails to start; 200 otherwise. A tool that does not answer in time, or a problem that is not
 * the tool's (no private temp folder), answers 200 too: the conversion itself then says what is wrong.
 */
export async function handleConvertCheck(request: Request, { runner = defaultRunner, env = process.env, timeoutMs = 10_000 }: {
	runner?: Runner;
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
} = {}): Promise<Response> {
	const ffmpeg = toolsFromEnv(env).ffmpeg;
	const ffprobe = fileProbeCommand(ffmpeg[0], env.BOPENCUT_FFPROBE);
	const key = [...ffmpeg, "", ...ffprobe].join("\0");
	if (!ffmpegFound.has(key)) {
		const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
		try {
			await Promise.all([
				runTool(runner, ffmpeg, ["-hide_banner", "-version"], "ffmpeg", signal),
				runTool(runner, ffprobe, ["-hide_banner", "-version"], "ffprobe", signal),
			]);
			ffmpegFound.add(key);
		} catch (error) {
			if (request.signal.aborted) throw error;
			// Cancelled is a RetrievalError too: a slow start is no missing tool.
			const toolProblem = error instanceof ToolNotFound ||
				(error instanceof RetrievalError && !(error instanceof Cancelled) && /^(ffmpeg|ffprobe) failed: /.test(error.message));
			if (toolProblem) return Response.json({ error: (error as Error).message }, { status: 503, headers: { "Cache-Control": "no-store" } });
			if (!(error instanceof RetrievalError)) throw error;
		}
	}
	return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * `POST /api/agent/video-convert`: a video the browser cannot decode (SpeedHQ, ProRes, DNxHD, QuickTime
 * Animation, HEVC where the browser lacks it) or open (AVI, WMV, FLV, MPG, MXF), converted to one it can. A video with transparent pixels
 * becomes VP9 WebM with alpha; any other becomes H.264 MP4 (the GPU's encoder when one works, see h264-encoder), or
 * VP9 WebM when the request says the browser cannot decode H.264 either. Every audio track is kept.
 *
 * The file is streamed to disk and the converted one streamed back, so neither is held in memory.
 * Encodes run one at a time and at low priority, behind the job gate (services/jobs/job-gate); the
 * probes before them are short and run at once. A request with CONVERT_ID_HEADER reports its progress
 * (waiting, then the share encoded and the time left) to `GET ?progress=<id>` (see convert-progress).
 */
export async function handleVideoConvert(request: Request, options?: ConvertRequestOptions): Promise<Response> {
	return convertRequest(request, async ({ dir, max, idleMs }) => {
		const input = path.join(dir, "in");
		if (!(await saveLimited({ request, file: input, max, idleMs }))) return "too large";
		if (!(await fs.stat(input)).size) return Response.json({ error: "The file is empty" }, { status: 400 });
		let videoFilter: string | null = null;
		return {
			files: [input],
			async inspect({ run, ffmpeg, ffprobe }) {
				const facts = await probeVideo(run, ffprobe, input);
				if (!facts) return Response.json({ error: "The file has no video to convert" }, { status: 422 });
				videoFilter = wholeFrames(facts);
				const alpha = ALPHA_PIXEL_FORMAT.test(facts.pixelFormat) && await hasTransparentPixel({ run, ffmpeg, input, dir, duration: facts.duration });
				return { duration: facts.duration, alpha };
			},
			encode: (encodeOptions) => encodeForBrowser({ ...encodeOptions, input, videoFilter }),
		};
	}, options);
}

/** What a conversion request sent, once saved: how to read it and what to make of it. */
export type SavedUpload = {
	/** Removed once the video is made, before it is sent: they can be gigabytes. */
	files: string[];
	/** The seconds of the video to make, whether it needs transparency, and the container when the codec decides it. */
	inspect(tools: { run: (tool: string[], args: string[], label: string) => Promise<string>; ffmpeg: string[]; ffprobe: string[] }):
		Promise<{ duration: number; alpha: boolean; webm?: boolean } | Response>;
	encode(options: Omit<Parameters<typeof encodeForBrowser>[0], "input">): Promise<unknown>;
};

export type ConvertRequestOptions = {
	/** Runs the probes. */
	runner?: Runner;
	/** An upload that sends nothing for this long is answered 408. */
	uploadIdleMs?: number;
	/** An encode that writes nothing new for this long is stopped (see encodeStallGuard). */
	stallMs?: number;
	/** The runner of the encode, given where FFmpeg's output goes as it prints it; by default at low priority, once a job slot is free. */
	encodeRunner?: (onOutput: (text: string) => void) => Runner;
	/** Where the conversion's files go while it runs (see convertScratch). */
	scratchRoot?: string;
	measure?: FreeSpace;
};

/**
 * One request that sends files and is answered with a video the browser decodes, as handleVideoConvert says. `save`
 * writes what it sends into a private folder: "too large" past `max` bytes, or the Response that refuses it.
 */
export async function convertRequest(
	request: Request,
	save: (into: { dir: string; max: number; idleMs: number; hasSpace: (size: number) => Promise<Response | null> }) => Promise<SavedUpload | Response | "too large">,
	{
		runner = defaultRunner, encodeRunner, uploadIdleMs = UPLOAD_IDLE_MS, stallMs = ENCODE_STALL_MS, scratchRoot = defaultConvertScratchRoot(), measure = freeSpace,
	}: ConvertRequestOptions = {},
): Promise<Response> {
	const { maxBytes, maxMinutes } = convertLimits();
	const tooLarge = () => Response.json({ error: `Videos larger than ${Math.round(maxBytes / MIB)} MB are not converted` }, { status: 413 });
	// Said before gigabytes are sent: the browser gives the file's size.
	const declared = Number(request.headers.get("content-length")) || 0;
	if (declared > maxBytes) return tooLarge();
	await recoverConvertScratch(scratchRoot);
	const hasSpace = async (size: number) => {
		const short = await convertSpaceProblem({ size, scratchRoot, measure });
		return short ? Response.json({ error: short }, { status: 507 }) : null;
	};
	const short = await hasSpace(declared);
	if (short) return short;
	let dir: string | undefined;
	// Made once the try below can finish it.
	const progress = progressReporter(request.headers.get(CONVERT_ID_HEADER));
	let streaming = false;
	let deadline: AbortSignal | undefined;
	try {
		dir = await convertScratch("convert", scratchRoot);
		const scratch = dir;
		const saved = await save({ dir, max: maxBytes, idleMs: uploadIdleMs, hasSpace });
		if (saved === "too large") return tooLarge();
		if (saved instanceof Response) return saved;
		// Counted from here for the probes, and again from the encode's start: a large file that took long
		// to arrive, or waited for other conversions, still gets the whole time to encode.
		const limit = Math.min(MAX_TIMER_MS, Math.round(maxMinutes * 60_000));
		deadline = AbortSignal.timeout(limit);
		const signal = AbortSignal.any([request.signal, deadline]);
		const tools = toolsFromEnv();
		const run = (tool: string[], args: string[], label: string) => runTool(runner, tool, args, label, signal);
		const facts = await saved.inspect({ run, ffmpeg: tools.ffmpeg, ffprobe: fileProbeCommand(tools.ffmpeg[0]) });
		if (facts instanceof Response) return facts;
		const { alpha } = facts;
		const webm = facts.webm ?? (alpha || request.headers.get(VIDEO_TARGET_HEADER) === "vp9");
		const output = path.join(dir, webm ? "out.webm" : "out.mp4");
		const stall = encodeStallGuard({ duration: facts.duration, stallMs });
		const encode = (encodeRunner ?? ((onOutput) => (command, args, activeSignal, filesRoot) =>
			runProcess(command, args, activeSignal, filesRoot, { lowPriority: convertLowPriority(), onStdout: onOutput })))(ffmpegProgressReader((seconds) => {
			stall.advanced(seconds);
			// Timed from FFmpeg's first report, not from the job slot it may have waited for.
			encodeStart ??= Date.now();
			const fraction = facts.duration > 0 ? Math.min(1, seconds / facts.duration) : null;
			progress.report({
				stage: "converting", fraction,
				secondsLeft: fraction === null ? null : secondsLeft({ elapsedMs: Date.now() - encodeStart, fraction }),
			});
		}, stall.reported));
		let encodeStart: number | null = null;
		await oneAtATime(request.signal, () => {
			const stop = AbortSignal.any([request.signal, deadline = AbortSignal.timeout(limit)]);
			// No share yet: the encode may still wait for a job slot behind other background work.
			progress.report({ stage: "converting", fraction: null, secondsLeft: null });
			return saved.encode({
				encode: stall.wrap(encode), runner, ffmpeg: tools.ffmpeg, output, alpha, webm, maxBytes, signal: stop,
				// Another encoder starts over: so do the share and the time left.
				onRetry: () => {
					encodeStart = null;
					progress.report({ stage: "converting", fraction: null, secondsLeft: null });
				},
			});
		}, () => progress.report({ stage: "waiting" }));
		const size = (await fs.stat(output)).size;
		if (size >= maxBytes) {
			return Response.json({ error: `The converted video would be larger than ${Math.round(maxBytes / MIB)} MB` }, { status: 413 });
		}
		// Only the converted file is kept while it is sent: the source can be gigabytes.
		for (const file of saved.files) await fs.rm(file, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
		const body = await streamFile(output, () => removeScratch(scratch));
		streaming = true;
		return new Response(body, {
			headers: {
				"Content-Type": webm ? "video/webm" : "video/mp4",
				"Cache-Control": "no-store",
				// Next.js drops Content-Length from route responses.
				"X-File-Size": String(size),
				...(alpha && { [VIDEO_ALPHA_HEADER]: "1" }),
			},
		});
	} catch (error) {
		if (error instanceof UploadStalled) return Response.json({ error: error.message }, { status: 408 });
		if (error instanceof Cancelled || request.signal.aborted || deadline?.aborted) {
			if (deadline?.aborted && !request.signal.aborted) {
				return Response.json({ error: `The video was not converted within ${maxMinutes} minutes` }, { status: 504 });
			}
			throw error;
		}
		// Checked before FFmpeg's failures: one that could not write its output is not the file's fault.
		if (isDiskFull(error)) {
			// The space told is the space there is once the part written is gone.
			if (dir) await removeFolder(dir).catch(() => {});
			return Response.json({ error: diskFilled((await measure(scratchRoot))?.free ?? null) }, { status: 507 });
		}
		// No FFmpeg is the setup's fault. FFmpeg failing on the file (damaged data, a codec it lacks) is the file's.
		if (error instanceof ToolNotFound) return Response.json({ error: error.message }, { status: 503 });
		if (error instanceof RetrievalError) return Response.json({ error: `The video could not be converted: ${error.message}` }, { status: 422 });
		throw error;
	} finally {
		progress.finish();
		if (!streaming && dir) await removeScratch(dir);
	}
}
