// Joins the parts of a split recording under AGENT_FILES_ROOT (#1605): a recorder that starts a new file every
// few minutes or at a size limit, or one restarted after a dropped connection (NDI). The files are read with
// ffprobe and grouped as the editor groups them (media/split-recording). Each recording of two or more parts is
// encoded once into a video the browser decodes, beside its first part: "NAME joined.webm" (VP9 with
// transparency) when the first part has transparent pixels, else "NAME joined.mp4" (H.264). H.264 parts that every
// browser plays, with no gaps to fill, are put together without encoding the picture. Parts that carry a
// start timecode are joined in real time (media/split-join): each where it started, the gaps transparent or
// black and silent, so the join stays in sync with a separate audio recording. Others are joined back to back.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDiskFull } from "@/media/convert-disk";
import { ffmpegProgressReader } from "@/media/convert-progress";
import { planSplitJoin } from "@/media/split-join";
import { copyableParts, copySplitRecording, joinSplitRecording } from "@/media/split-join-server";
import { detectSplitRecordingGroups, type SplitGroup, type SplitProbe, type SplitTiming } from "@/media/split-recording";
import { ALPHA_PIXEL_FORMAT, convertLimits, convertLowPriority, encodeStallGuard, hasTransparentPixel, oneAtATime, probeVideo } from "@/media/video-convert-server";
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
/** Files a folder's videos are picked by. */
const VIDEO_EXTENSIONS = new Set([".mov", ".mp4", ".m4v", ".mkv", ".webm", ".avi", ".mxf"]);
/** More files than this in one call are refused: each one is probed. */
export const MAX_JOIN_FILES = 2000;
/** What the join is written as: transparency needs VP9 in WebM. */
const TARGETS = { alpha: { extension: ".webm", codec: "vp9" }, opaque: { extension: ".mp4", codec: "h264" } } as const;
/** The H.264 every browser plays: 8 bits, with halved color. */
const PLAYED_PIXELS = /^yuvj?420p$/;

export type JoinRecordingInput = {
	/** A folder under AGENT_FILES_ROOT: its videos, not those in its subfolders. */
	folder?: string;
	/** Or videos under AGENT_FILES_ROOT. */
	files?: string[];
	/** `files` are one recording in the order given, joined back to back without grouping. */
	inOrder: boolean;
	/** Only say what would be joined. */
	plan: boolean;
	/** Join again even when a join newer than every part is there. */
	replace: boolean;
};

export type JoinRecordingOptions = {
	/** Runs the probes, and asks FFmpeg which encoders work. */
	runner?: Runner;
	/** The runner of each encode, given where FFmpeg's output goes as it prints it; by default at low priority, once a job slot is free. */
	encodeRunner?: (onOutput: (text: string) => void) => Runner;
	/** The share of the recording being joined that is encoded, from 0 to 1. */
	onProgress?: (fraction: number) => void;
	/** Reading the files, waiting for the conversions before it, or joining recording `index` (from 1) of `count`. */
	onStage?: (stage: { doing: "probing" } | { doing: "waiting" } | { doing: "joining"; index: number; count: number }) => void;
	ffmpeg?: string[];
	ffprobe?: string[];
};

type Probe = SplitProbe & { file: string; pixelFormat: string };

type FfprobeStream = {
	codec_type?: unknown; codec_name?: unknown; width?: unknown; height?: unknown; pix_fmt?: unknown; avg_frame_rate?: unknown; r_frame_rate?: unknown;
	duration?: unknown; channels?: unknown; sample_rate?: unknown; tags?: Record<string, unknown>; disposition?: Record<string, unknown>;
};

/** What ffprobe is asked about each file: the streams' format, the start timecode and the creation time. */
export const SPLIT_PROBE_ARGS = [
	"-v", "error", "-show_entries",
	"stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,r_frame_rate,duration,channels,sample_rate:stream_tags=timecode,creation_time:" +
	"stream_disposition=attached_pic:format=duration:format_tags=timecode,creation_time",
	"-of", "json",
];

const rate = (value: unknown) => {
	const [num, den = "1"] = typeof value === "string" ? value.split("/") : [];
	const fps = Number(num) / Number(den);
	return Number.isFinite(fps) && fps > 0 ? fps : 0;
};
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const positive = (value: unknown) => {
	const number = Number(value);
	return Number.isFinite(number) && number > 0 ? number : 0;
};

/**
 * One file's probe for split-recording from ffprobe's JSON (SPLIT_PROBE_ARGS): unreadable when there is no
 * video stream (cover art is none) or it has no frame rate or length.
 */
export function splitProbeFromFfprobe(name: string, output: string, lastModified: number | null): SplitProbe & { pixelFormat: string } {
	let parsed: { streams?: FfprobeStream[]; format?: { duration?: unknown; tags?: Record<string, unknown> } };
	try {
		parsed = JSON.parse(output);
	} catch {
		return { name, readable: false, pixelFormat: "" };
	}
	const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
	const video = streams.find((stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1);
	const sound = streams.find((stream) => stream.codec_type === "audio");
	const fps = video ? rate(video.avg_frame_rate) || rate(video.r_frame_rate) : 0;
	// The picture's own length: sound that runs on past it would move the next part's start.
	const duration = video ? positive(video.duration) || positive(parsed.format?.duration) : 0;
	const pixelFormat = text(video?.pix_fmt) ?? "";
	if (!video || !fps || !duration) return { name, readable: false, pixelFormat };
	const created = Date.parse(text(parsed.format?.tags?.creation_time) ?? text(video.tags?.creation_time) ?? "");
	return {
		name, readable: true, pixelFormat, codec: text(video.codec_name), width: positive(video.width), height: positive(video.height), fps, duration,
		alpha: ALPHA_PIXEL_FORMAT.test(pixelFormat),
		audio: sound ? { channels: positive(sound.channels), sampleRate: positive(sound.sample_rate) } : null,
		// The timecode track's start is on the video stream, the timecode track itself, or the file.
		timecode: text(video.tags?.timecode) ?? streams.map((stream) => text(stream.tags?.timecode)).find(Boolean) ?? text(parsed.format?.tags?.timecode),
		// A clock never set writes 1904 or 1970.
		createdAt: Number.isFinite(created) && created > Date.UTC(1990, 0, 1) ? created : null,
		lastModified,
	};
}

/** A failure of FFmpeg on a file itself, not a stop or a missing tool. */
const fileFailure = (error: unknown) => error instanceof RetrievalError && !(error instanceof Cancelled) && !(error instanceof ToolNotFound);

/** The reason a planned recording gives: it would be joined. */
export const PLANNED = "Only planned: call again without plan to join it.";

const naturalOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export type JoinedRecording = {
	/** The parts in time order, relative to AGENT_FILES_ROOT. */
	parts: string[];
	/** What ordered them: the start timecode, the creation time, the last-written time, or the order given. */
	timing: SplitTiming | "given";
	/** Each part where it started, gaps filled (start timecodes); else back to back. */
	realTime: boolean;
	/**
	 * Seconds the join runs, and the gaps between its parts. Back to back, the gaps (read from creation times, to a
	 * few seconds) are not filled: the join is that much shorter than the recording.
	 */
	duration: number;
	gaps: number;
	longestGap: number;
	/** False when it was not joined; `reason` says why. */
	joined: boolean;
	reason?: string;
	path?: string;
	hadAlpha?: boolean;
	/** "copy" when the parts' picture was kept as it is. */
	encoder?: string | null;
	/** False when a join newer than every part was there and is answered as it is. */
	converted?: boolean;
	asset?: { path: string; type: "video"; name: string };
};

/**
 * Finds the split recordings among `input`'s videos and joins each one (see the top of this file); with
 * `plan`, only says what it would join. A recording ordered only by when its files were last written is a
 * guess, so it is not joined: pass its files in order with `inOrder`. A failed or timed-out join leaves an
 * earlier one as it was and does not stop the next recording; a stop or a full disk does.
 */
export async function joinRecordingCommand(input: JoinRecordingInput, filesRoot: string, signal: AbortSignal, {
	runner = runProcess, encodeRunner, onProgress, onStage, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: JoinRecordingOptions = {}): Promise<{ plan: boolean; recordings: JoinedRecording[]; separate: string[]; unreadable: string[] }> {
	const hasFolder = typeof input.folder === "string" && input.folder.trim() !== "";
	const hasFiles = Array.isArray(input.files) && input.files.length > 0;
	if (hasFolder === hasFiles) throw new Error("Pass a folder, or the files of the recording, under AGENT_FILES_ROOT.");
	if (input.inOrder && !hasFiles) throw new Error("inOrder joins the files given: pass them in order.");
	const base = await fs.realpath(filesRoot).catch(() => null);
	if (!base) throw new Error("AGENT_FILES_ROOT does not exist.");
	const sources = hasFolder ? await folderVideos(base, input.folder!) : await Promise.all(input.files!.map(async (file) => {
		const found = typeof file === "string" && file.trim() ? await fileInside(base, file).catch(() => {
			throw new Error(`${file} is not a file under AGENT_FILES_ROOT.`);
		}) : null;
		if (!found) throw new Error(`No file at ${String(file)} under AGENT_FILES_ROOT.`);
		return found;
	}));
	if (new Set(sources).size !== sources.length) throw new Error("A file is given twice.");
	if (sources.length < 2) throw new Error(`A recording to join needs two or more videos; ${hasFolder ? `${input.folder} has` : "you passed"} ${sources.length}.`);
	if (sources.length > MAX_JOIN_FILES) throw new Error(`At most ${MAX_JOIN_FILES} videos are joined in one call; there are ${sources.length}.`);

	const { maxBytes, maxMinutes } = convertLimits();
	const limit = Math.min(MAX_TIMER_MS, Math.round(maxMinutes * 60_000));
	// Counted from here for the probes, and again from each encode's start, as convert-video counts it.
	let deadline = AbortSignal.timeout(limit);
	const probing = AbortSignal.any([signal, deadline]);
	const timedOut = () => deadline.aborted && !signal.aborted;
	onStage?.({ doing: "probing" });
	const probes: Probe[] = [];
	for (const file of sources) {
		const name = relativeOut(base, file);
		const output = await runTool(runner, ffprobe, [...SPLIT_PROBE_ARGS, file], "ffprobe", probing).catch((error) => {
			if (fileFailure(error) && !probing.aborted) return "";
			if (timedOut()) throw new Error(`The videos were not read within ${maxMinutes} minutes (BOPENCUT_CONVERT_MAX_MINUTES); nothing was joined.`);
			throw error;
		});
		const modified = await fs.stat(file).then((stat) => stat.mtimeMs, () => null);
		probes.push({ ...splitProbeFromFfprobe(name, output, modified), file });
	}

	let groups: (SplitGroup | { parts: { index: number; start: number }[]; timing: "given"; uncertain: false })[];
	let separate: number[] = [];
	let unreadable: number[];
	if (input.inOrder) {
		unreadable = probes.flatMap((probe, index) => (probe.readable ? [] : [index]));
		if (unreadable.length) throw new Error(`${unreadable.map((index) => probes[index].name).join(", ")} could not be read as video, so the recording was not joined.`);
		const [first] = probes;
		// The format the detector groups by: the same codec, size, transparency and sound, and about the same frame rate.
		const other = probes.find((probe) => probe.codec !== first.codec || probe.width !== first.width || probe.height !== first.height ||
			probe.alpha !== first.alpha || Math.abs(probe.fps! - first.fps!) >= 0.5 ||
			probe.audio?.channels !== first.audio?.channels || probe.audio?.sampleRate !== first.audio?.sampleRate);
		if (other) {
			throw new Error(`${other.name} is not in the format of ${first.name} (${first.codec} ${first.width}x${first.height} at ${Number(first.fps!.toFixed(3))} fps, ` +
				`${first.alpha ? "with" : "without"} transparency, ${first.audio ? `${first.audio.channels} channels at ${first.audio.sampleRate} Hz` : "no sound"}), so they cannot be one recording.`);
		}
		const parts: { index: number; start: number }[] = [];
		let start = 0;
		for (const [index, probe] of probes.entries()) {
			parts.push({ index, start });
			start += probe.duration!;
		}
		groups = [{ parts, timing: "given", uncertain: false }];
	} else {
		({ groups, separate, unreadable } = detectSplitRecordingGroups(probes));
	}

	const recordings = groups.map((group) => {
		const parts = group.parts.map((part) => ({ probe: probes[part.index], start: part.start }));
		const realTime = group.timing === "timecode";
		const summary = { parts: parts.map(({ probe }) => probe.name), timing: group.timing, realTime };
		try {
			const plan = planSplitJoin(parts.map(({ probe, start }) => ({ file: probe.file, start, duration: probe.duration! })), {
				fps: parts[0].probe.fps!, alpha: false, realTime,
			});
			// Back to back, the gaps the detector found (past the creation times' slack) are said, not filled.
			const gaps = realTime ? plan.gaps.map((gap) => gap.end - gap.start) : group.parts.map((part) => ("gapBefore" in part ? part.gapBefore : 0)).filter((gap) => gap > 0);
			const longestGap = gaps.reduce((longest, gap) => Math.max(longest, gap), 0);
			return { group, parts, summary: { ...summary, duration: plan.duration, gaps: gaps.length, longestGap: Number(longestGap.toFixed(3)) }, refused: null };
		} catch (error) {
			if (!(error instanceof RangeError)) throw error;
			return { group, parts, summary: { ...summary, duration: 0, gaps: 0, longestGap: 0 }, refused: error.message };
		}
	});
	const names = (indexes: number[]) => indexes.map((index) => probes[index].name);
	const answer = (results: JoinedRecording[]) => ({ plan: input.plan, recordings: results, separate: names(separate), unreadable: names(unreadable) });
	const guess = "Ordered only by when each file was last written, a guess: check the order, then pass the files in that order with inOrder.";
	if (input.plan) {
		return answer(recordings.map(({ group, summary, refused }) => ({ ...summary, joined: false, reason: refused ?? (group.uncertain ? guess : PLANNED) })));
	}

	const toJoin = recordings.filter(({ group, refused }) => !group.uncertain && !refused);
	const results: JoinedRecording[] = [];
	for (const recording of recordings) {
		const { group, parts, summary, refused } = recording;
		if (refused || group.uncertain) {
			results.push({ ...summary, joined: false, reason: refused ?? guess });
			continue;
		}
		const first = parts[0].probe;
		const label = `${first.name} and the ${parts.length - 1} parts after it`;
		const failure = (error: unknown) => {
			if (timedOut()) return new Error(`${label} were not joined within ${maxMinutes} minutes (BOPENCUT_CONVERT_MAX_MINUTES); nothing was saved.`);
			if (isDiskFull(error)) return new Error(`The disk filled up while ${label} were joined. Free some space, then join again.`);
			return error;
		};
		// Each recording has its own time: for its checks, then again from its encode's start.
		deadline = AbortSignal.timeout(limit);
		try {
			const joined = await withToolScratch(signal, base, async (scratch, active) => {
				const checking = AbortSignal.any([active, deadline]);
				const run = (tool: string[], args: string[], what: string) => runTool(runner, tool, args, what, checking);
				// Transparent pixels in the first part's frames, as convert-video reads them.
				const alpha = ALPHA_PIXEL_FORMAT.test(first.pixelFormat) &&
					await hasTransparentPixel({ run, ffmpeg, input: first.file, dir: scratch, duration: first.duration! });
				const made = alpha ? TARGETS.alpha : TARGETS.opaque;
				const target = path.join(path.dirname(first.file), `${path.parse(first.file).name} joined${made.extension}`);
				const out = relativeOut(base, target);
				const result = (encoder: string | null, converted: boolean): JoinedRecording => ({
					...summary, joined: true, path: out, hadAlpha: alpha, encoder, converted,
					asset: { path: out, type: "video", name: path.parse(target).name },
				});
				const earlier = await fs.stat(target).catch(() => null);
				if (earlier && !earlier.isFile()) throw new Error(`${out} is in the way: it is not a file, so the join could not be saved there.`);
				if (earlier && !input.replace) {
					// A part whose time cannot be read counts as newer: joined again.
					const newest = Math.max(...parts.map(({ probe }) => probe.lastModified ?? Number.POSITIVE_INFINITY));
					if (earlier.mtimeMs >= newest) {
						const found = await probeVideo(run, ffprobe, target).catch((error) => {
							if (fileFailure(error) && !checking.aborted) return null;
							throw error;
						});
						if (found?.codec === made.codec) return result(null, false);
					}
				}
				const asTheyAre = first.codec === made.codec && PLAYED_PIXELS.test(first.pixelFormat) && !(summary.realTime && summary.gaps) &&
					await copyableParts({ run, ffprobe, files: parts.map(({ probe }) => probe.file) });
				// Written beside the target and renamed over it once done; the name ends in the extension, which tells FFmpeg the container.
				const staged = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID().slice(0, 8)}${made.extension}`);
				const plan = summary.duration;
				const stall = encodeStallGuard({ duration: plan });
				const encode = (encodeRunner ?? ((onOutput) => (command, args, running, root) =>
					runProcess(command, args, running, root, { lowPriority: convertLowPriority(), onStdout: onOutput })))(ffmpegProgressReader((seconds) => {
					stall.advanced(seconds);
					if (plan > 0) onProgress?.(Math.min(1, seconds / plan));
				}, stall.reported));
				try {
					// One conversion at a time with the editor's imports: VP9 already uses every core.
					const { encoder } = await oneAtATime(signal, async () => {
						onStage?.({ doing: "joining", index: toJoin.indexOf(recording) + 1, count: toJoin.length });
						const options = {
							parts: parts.map(({ probe, start }) => ({ file: probe.file, start, duration: probe.duration! })), fps: first.fps!, realTime: summary.realTime,
							webm: alpha, output: staged, scratch, encode: stall.wrap(encode), runner, ffmpeg, maxBytes,
							signal: AbortSignal.any([active, deadline = AbortSignal.timeout(limit)]),
						};
						if (asTheyAre && await copySplitRecording({ ...options, ffprobe })) return { encoder: "copy" };
						return joinSplitRecording({ ...options, alpha });
					}, () => onStage?.({ doing: "waiting" }));
					if ((await fs.stat(staged)).size >= maxBytes) {
						throw new Error(`The joined video would be larger than ${Math.round(maxBytes / MIB)} MB (BOPENCUT_CONVERT_MAX_MB); nothing was saved.`);
					}
					await renameWithRetry(staged, target, signal);
					return result(encoder, true);
				} finally {
					await fs.rm(staged, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
				}
			});
			results.push(joined);
		} catch (error) {
			// A stop, a full disk or a missing FFmpeg ends every join. Anything else (FFmpeg failing on these parts, the time
			// running out, a join too large, a target that cannot be written) is said, and the next recording is joined.
			if (signal.aborted || isDiskFull(error) || error instanceof ToolNotFound || !(error instanceof Error)) throw failure(error);
			results.push({ ...summary, joined: false, reason: (failure(error) as Error).message });
		}
	}
	return answer(results);
}

/**
 * The videos in `folder` (under `base`, which may be `base` itself), by name as people number them; hidden files
 * (a join being written) are left out.
 */
async function folderVideos(base: string, folder: string): Promise<string[]> {
	const dir = await fs.realpath(path.resolve(base, folder)).catch(() => null);
	const relative = dir === null ? null : path.relative(base, dir);
	if (dir === null || relative === null || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !(await fs.stat(dir)).isDirectory()) {
		throw new Error(`${folder} is not a folder under AGENT_FILES_ROOT.`);
	}
	const entries = await fs.readdir(dir, { withFileTypes: true });
	return entries.filter((entry) => entry.isFile() && !entry.name.startsWith(".") && VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
		.map((entry) => entry.name).sort(naturalOrder).map((name) => path.join(dir, name));
}
