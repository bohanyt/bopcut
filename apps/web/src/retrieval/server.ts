// Server-side media retrieval: fetch only a section of an online video (yt-dlp downloads just that range
// Node only: used by the agent API route and the retrieve CLI.
import { runProcess, runYtDlpProcess, type ToolOutput } from "./process";
import { type FetchProgress, ffmpegProgressReader, isProgressLine, progressReporter } from "@/media/convert-progress";
import { secondsLeftAtPace } from "@/utils/time-left";
import { Cancelled, cacheTargets, checkCancelled, publishMedia, reusePublished, sharedJob, withScratch } from "./jobs";
import { existsSync } from "node:fs";
import { RetrievalError, ToolCannotRun, ToolNotFound } from "./server-errors";
import { cookiesFromBrowser } from "@/accounts/store";
import { assertPublicUrl, fetchPublic, readCapped } from "./net";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { MAX_VIDEO_RESULTS, searchVideos } from "./video-search";
import { fetchWholeVideo } from "./whole-video";
import { type LiveInfo, type LiveWindow, LIVE_FIELDS, downloadLive, isRunningLive, knownLive, lastSeconds, liveWindow, rememberLive } from "./live";
import { HEIF_BRANDS, HEIF_UNSUPPORTED, VIDEO_CONTAINER_UNSUPPORTED, sniffUnreadableFormat } from "@/media/file-format";
import {
	type FrameRequest,
	type SectionRequest,
	formatTime,
	isHttpUrl,
	linkAt,
	normalizeFrameRequest,
	normalizeSectionRequest,
	parseTime,
} from "./time";
import { RETRIEVE_STREAM } from "./client";

export { RetrievalError };

export type RetrievalTools = {
	ytdlp: string[];
	ffmpeg: string[];
	cookiesFromBrowser?: string;
	videoEncoder: string;
	defaultHeight: number;
	maxSectionSeconds: number;
};

/** Splits a command such as `python -m yt_dlp` or `"C:\\Program Files\\ffmpeg\\ffmpeg.exe"` into argv. */
export function splitCommand(command: string): string[] {
	const parts: string[] = [];
	const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
	for (let m = re.exec(command); m; m = re.exec(command)) parts.push(m[1] ?? m[2] ?? m[3]);
	return parts;
}

function positiveInt(value: string | undefined, fallback: number): number {
	const n = Number(value);
	return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Tools from the environment:
 * BOPENCUT_YTDLP (default `yt-dlp`), BOPENCUT_FFMPEG (default `ffmpeg`),
 * BOPENCUT_YTDLP_COOKIES_FROM_BROWSER (e.g. `firefox`; the browser chosen on the home page's Setup tab
 * comes first), BOPENCUT_VIDEO_ENCODER (default `libx264`;
 * e.g. `h264_nvenc`, `h264_qsv`, `h264_amf`, `h264_videotoolbox`), BOPENCUT_RETRIEVE_HEIGHT (default 1080),
 * BOPENCUT_RETRIEVE_MAX_SECONDS (default 1800). Each yt-dlp run also has the limits of `ytDlpLimits`.
 */
/** A setting that names an existing file is one executable path, even with spaces; otherwise a command line. */
export function commandFromSetting(value: string | undefined, fallback: string, fileExists: (p: string) => boolean = existsSync): string[] {
	const raw = value?.trim();
	if (!raw) return [fallback];
	const unquoted = raw.replace(/^(['"])(.*)\1$/, "$2");
	return fileExists(unquoted) ? [unquoted] : splitCommand(raw);
}

export function fileProbeCommand(ffmpeg: string, configured = process.env.BOPENCUT_FFPROBE) {
	const executable = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
	const sibling = path.join(path.dirname(ffmpeg), executable);
	return commandFromSetting(configured, ffmpeg !== path.basename(ffmpeg) && existsSync(sibling) ? sibling : executable);
}

export function toolsFromEnv(env: Record<string, string | undefined> = process.env, fileExists: (p: string) => boolean = existsSync): RetrievalTools {
	return {
		ytdlp: commandFromSetting(env.BOPENCUT_YTDLP, "yt-dlp", fileExists),
		ffmpeg: commandFromSetting(env.BOPENCUT_FFMPEG, "ffmpeg", fileExists),
		cookiesFromBrowser: cookiesFromBrowser(env),
		videoEncoder: env.BOPENCUT_VIDEO_ENCODER?.trim() || "libx264",
		defaultHeight: positiveInt(env.BOPENCUT_RETRIEVE_HEIGHT, 1080),
		maxSectionSeconds: positiveInt(env.BOPENCUT_RETRIEVE_MAX_SECONDS, 1800),
	};
}

/** Encoder arguments: quality-based settings for libx264 and NVENC, a bitrate for other hardware encoders. */
export function encoderArgs(encoder: string): string[] {
	if (encoder === "libx264") return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"];
	if (encoder.endsWith("_nvenc")) return ["-c:v", encoder, "-preset", "p5", "-cq", "21"];
	return ["-c:v", encoder, "-b:v", "12M"];
}

/** What a VP9 encode is for: each weighs time against size and quality its own way. */
export type Vp9Purpose = "import" | "gif" | "cutout";

const VP9_SETTINGS: Record<Vp9Purpose, { crf: number; deadline: "realtime" | "good"; cpuUsed: number }> = {
	// A working copy for editing, where time counts more than size: realtime at speed 8 encodes about six times
	// as fast as "good" at speed 5, at the same picture quality, into a file about 1.7 times as large.
	import: { crf: 24, deadline: "realtime", cpuUsed: 8 },
	// Small and looped: crf 18 keeps flat colours and edges clean.
	gif: { crf: 18, deadline: "good", cpuUsed: 4 },
	cutout: { crf: 24, deadline: "good", cpuUsed: 5 },
};

/**
 * VP9 encoder arguments for `purpose`, with transparency (`yuva420p`) unless `alpha` is false: VP9 with alpha is
 * the one transparent format the editor decodes in every browser. Every purpose threads by rows and splits the
 * frame into tile columns: on a 1080p clip, row-mt made a GIF's encode about a quarter faster, and one tile
 * column instead of libvpx's own choice took twice as long. BOPENCUT_VP9_CPU_USED (0 to 8; higher is faster,
 * at some quality) replaces each purpose's speed.
 */
export function vp9Args(purpose: Vp9Purpose, { alpha = true, env = process.env }: { alpha?: boolean; env?: Record<string, string | undefined> } = {}): string[] {
	const { crf, deadline, cpuUsed } = VP9_SETTINGS[purpose];
	const configured = Number(env.BOPENCUT_VP9_CPU_USED?.trim() || Number.NaN);
	const speed = Number.isInteger(configured) && configured >= 0 && configured <= 8 ? configured : cpuUsed;
	return [
		"-c:v", "libvpx-vp9", "-pix_fmt", alpha ? "yuva420p" : "yuv420p", "-b:v", "0", "-crf", String(crf),
		"-deadline", deadline, "-cpu-used", String(speed), "-row-mt", "1", "-tile-columns", "2",
	];
}

/**
 * `filesRoot` is the caller's files root: private tool files must never be written inside it. `output` gets
 * the tool's output as it prints it, for a run that shows its progress.
 */
export type Runner = (command: string, args: string[], signal?: AbortSignal, filesRoot?: string, output?: ToolOutput) => Promise<{ stdout: string; stderr: string }>;
export const defaultRunner: Runner = runProcess;

/** Keep the user's extractor settings while overriding side effects and job paths. */
export function ytDlpJobArgs(scratch?: string) {
	return [
		"--no-cache-dir", "--no-download-archive", "--no-exec", "--no-exec-before-download",
		"--no-write-description", "--no-write-info-json", "--no-write-subs", "--no-write-auto-subs",
		"--no-write-thumbnail", "--no-split-chapters", "--no-check-formats",
		...(scratch ? ["-P", "temp:" + scratch] : []),
	];
}

export async function runTool(runner: Runner, tool: string[], args: string[], label: string, signal?: AbortSignal, filesRoot?: string, workspace?: string, output?: ToolOutput): Promise<string> {
	return (await runToolOutput(runner, tool, args, label, signal, filesRoot, workspace, output)).stdout;
}

/** FFmpeg was built without `encoder`, which a conversion needs. */
export function missingEncoderMessage(encoder: string): string {
	const named = encoder === "libvpx-vp9" ? "VP9 (libvpx-vp9)" : encoder === "libx264" ? "H.264 (libx264)" : encoder;
	return `FFmpeg on this computer has no ${named} encoder. Install an FFmpeg build that includes it, then import again.`;
}

/**
 * Exit codes Windows gives a program its loader refused (a DLL missing, an entry point missing, a DLL of the
 * wrong architecture, a DLL that failed to start), and what the loaders of Linux and macOS print then. A crash or
 * a kill while FFmpeg runs ends silently too, but with other codes: that is not read as a broken setup.
 */
const LOADER_EXITS = new Set([0xc0000135, 0xc0000139, 0xc000007b, 0xc0000142]);
const LOADER_STDERR = /error while loading shared libraries|Library not loaded/;

/** FFmpeg or ffprobe could not start: its loader refused it, so the copy is broken, not the file. */
export function cannotStartMessage(label: "ffmpeg" | "ffprobe", exitCode: number): string {
	return label === "ffprobe"
		? `FFprobe could not start on this computer (exit code ${exitCode}). Reinstall FFmpeg, or set BOPENCUT_FFPROBE to a working copy.`
		: `FFmpeg could not start on this computer (exit code ${exitCode}). Reinstall FFmpeg, or set BOPENCUT_FFMPEG to a working copy.`;
}

/**
 * Runs a configured tool; missing tools and failures become a RetrievalError with a short message. An FFmpeg
 * that cannot start, or lacks an encoder it is asked for, is a ToolCannotRun: the setup's fault, not the input's.
 */
export async function runToolOutput(runner: Runner, tool: string[], args: string[], label: string, signal?: AbortSignal, filesRoot?: string, workspace?: string, output?: ToolOutput): Promise<{ stdout: string; stderr: string }> {
	try {
		checkCancelled(signal, label);
		const argv = [...tool.slice(1), ...args];
		const result = label === "yt-dlp" && runner === defaultRunner
			? await runYtDlpProcess(tool[0], argv, signal, filesRoot, workspace, output)
			: await runner(tool[0], argv, signal, filesRoot, output);
		checkCancelled(signal, label);
		return result;
	} catch (error) {
		if (error instanceof Cancelled) throw new Cancelled(label);
		checkCancelled(signal, label);
		if (error instanceof RetrievalError) throw error;
		const e = error as NodeJS.ErrnoException & { stderr?: string; exitCode?: unknown };
		const stderr = e.stderr?.trim() ?? "";
		if ((label === "ffmpeg" || label === "ffprobe") && typeof e.exitCode === "number" &&
			(LOADER_STDERR.test(stderr) || (!stderr && LOADER_EXITS.has(e.exitCode >>> 0)))) {
			// Before "not found": on Linux a missing library exits 127, the code a missing program gets.
			throw new ToolCannotRun(cannotStartMessage(label, e.exitCode));
		}
		if (e.code === "ENOENT") {
			const env = label === "yt-dlp" ? "BOPENCUT_YTDLP (for example `python -m yt_dlp`)" : "BOPENCUT_FFMPEG";
			throw new ToolNotFound(`${label} was not found. Install it or set ${env}.`);
		}
		const encoder = label === "ffmpeg" ? /Unknown encoder '([^']+)'/.exec(stderr)?.[1] : undefined;
		if (encoder) throw new ToolCannotRun(missingEncoderMessage(encoder));
		// FFmpeg's stats and `-progress` lines say how far it got, not why it stopped.
		const lines = (e.stderr || e.message || "").trim().split(/\r?\n/).filter((l) => l.trim() && !/^\s*size=/.test(l) && !isProgressLine(l));
		throw new RetrievalError(`${label} failed: ${lines.length ? lines.slice(-3).join(" ") : e.message}`);
	}
}

export type Probe = {
	title?: string;
	uploader?: string;
	channel?: string;
	id?: string;
	extractor_key?: string;
	webpage_url?: string;
	duration?: number;
	is_live?: boolean;
};

export type SourceInfo = {
	url: string;
	pageUrl: string;
	link: string;
	title?: string;
	uploader?: string;
	id?: string;
	extractor?: string;
	start: number;
	end: number;
	fetchedAt: string;
};

export type RetrievedFile = {
	/** Relative to the files root, with forward slashes: use it as a draft/bundle asset `path`. */
	path: string;
	type: "video" | "audio" | "image";
	/** The verified media type of a file fetched from a web link (its bytes, not the server's header). */
	mime?: string;
	name: string;
	source: SourceInfo;
	cached: boolean;
};

/**
 * What yt-dlp picks: the largest picture up to `size` on its shorter side (so an upright video is not
 * fetched at half its size), H.264 and AAC first among equals.
 */
export const pickFormat = (size: number) => ["-f", "bv*+ba/b", "-S", `res:${size},vcodec:h264,acodec:aac`];

/**
 * FFmpeg's progress on stderr, and not its stats line. `-O` makes yt-dlp quiet, and it runs FFmpeg with
 * `-loglevel quiet` then: the progress is all FFmpeg prints (`-progress` writes at any log level).
 */
const FFMPEG_PROGRESS = "-progress pipe:2 -nostats";

/** `--ffmpeg-location` for yt-dlp when ffmpeg is configured as a path rather than a command on PATH. */
function ffmpegLocation(tools: RetrievalTools): string[] {
	const [command, ...rest] = tools.ffmpeg;
	return rest.length === 0 && /[\\/]/.test(command) ? ["--ffmpeg-location", command] : [];
}

/** yt-dlp arguments every download starts with: the first video of the link that passes `filter`, and its info JSON printed. */
export function commonDownloadArgs(tools: RetrievalTools, filter: string, progress: "--no-progress" | "--progress"): string[] {
	return [
		"--no-playlist", "--playlist-items", "1", "--no-warnings", progress, "--no-simulate", "-O", "%()j", "--force-overwrites", "--match-filter", filter,
		...(tools.cookiesFromBrowser ? ["--cookies-from-browser", tools.cookiesFromBrowser] : []), ...ffmpegLocation(tools),
	];
}

/**
 * yt-dlp arguments that download only [start, end) and print the info JSON. Video is re-encoded with key
 * frames at the cuts, so the section starts exactly at `start`. Running live streams are skipped. yt-dlp has
 * FFmpeg fetch a section, so FFmpeg reports the progress (`-progress` on stderr, which yt-dlp passes through).
 */
export function downloadArgs({ url, start, end, height, audioOnly, tools, output }: { url: string; start: number; end: number; height: number; audioOnly?: boolean; tools: RetrievalTools; output: string }): string[] {
	const args = [...commonDownloadArgs(tools, "!is_live", "--no-progress"), ...(audioOnly ? ["-f", "ba[ext=m4a]/ba/b"] : pickFormat(height)), "--download-sections", `*${start.toFixed(3)}-${end.toFixed(3)}`];
	if (audioOnly) {
		args.push("-x", "--audio-format", "m4a", "--downloader-args", `ffmpeg_o:${FFMPEG_PROGRESS}`);
	} else {
		// -f mp4: H.264 + AAC always land in an MP4 container, also when the source was a single WebM stream.
		const encode = [...encoderArgs(tools.videoEncoder), "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-f", "mp4", FFMPEG_PROGRESS].join(" ");
		args.push("--force-keyframes-at-cuts", "--downloader-args", `ffmpeg_o:${encode}`, "--merge-output-format", "mp4");
	}
	args.push("-o", output, "--", url);
	return args;
}

/** The info JSON yt-dlp prints for `-O "%()j"`; undefined when it printed none (nothing passed its filters). */
export function parseInfo(stdout: string): Probe | undefined {
	const line = stdout
		.split(/\r?\n/)
		.reverse()
		.find((l) => l.trim().startsWith("{"));
	if (!line) return undefined;
	try {
		return JSON.parse(line) as Probe;
	} catch {
		return undefined;
	}
}

export const cacheKey = (parts: unknown[]) => createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

const toPosix = (rel: string) => rel.split(path.sep).join("/");

export function sourceInfo(info: Probe, url: string, start: number, end: number): SourceInfo {
	const pageUrl = info.webpage_url || url;
	return {
		url,
		pageUrl,
		link: linkAt(pageUrl, start),
		title: info.title,
		uploader: info.uploader || info.channel,
		id: info.id,
		extractor: info.extractor_key,
		start,
		end,
		fetchedAt: new Date().toISOString(),
	};
}

async function exists(file: string) {
	try {
		await fs.access(file);
		return true;
	} catch {
		return false;
	}
}

/** A cached result, or undefined when the media or its sidecar is missing or unreadable (a cache miss). */
async function readCached(media: string, meta: string): Promise<RetrievedFile | undefined> {
	if (!(await exists(media))) return undefined;
	try {
		return { ...(JSON.parse(await fs.readFile(meta, "utf8")) as Omit<RetrievedFile, "cached">), cached: true };
	} catch {
		return undefined;
	}
}

const once = sharedJob<RetrievedFile>();

export type RetrievalDeps = {
	filesRoot: string; tools?: RetrievalTools; runner?: Runner; env?: Record<string, string | undefined>;
	fetchImpl?: typeof fetch; signal?: AbortSignal;
	/** How a section's fetch is getting on; a request that joins a fetch already running hears it too. */
	onFetchProgress?: (progress: FetchProgress) => void;
	/** Names the fetch for `GET /api/agent/retrieve?progress=<id>` (FETCH_ID_HEADER). */
	progressId?: string | null;
};

/** Fetches the section into `dir`: of a running stream from the stream itself, else with yt-dlp. */
export async function downloadSection(
	request: SectionRequest, dir: string, signal: AbortSignal, deps: RetrievalDeps,
): Promise<{ file: string; info: Probe }> {
	const { start, end, url, audioOnly } = request;
	const { tools = toolsFromEnv(deps.env), runner = defaultRunner } = deps;
	const height = request.height ?? tools.defaultHeight;
	const fromLive = () => downloadLive({ ...request, height }, dir, signal, { ...deps, tools });
	const live = knownLive(url) && await fromLive();
	if (live) return live;
	const stem = "section";
	const output = path.join(dir, stem + ".%(ext)s");
	const args = downloadArgs({ url, start, end, height, audioOnly, tools, output });
	const progress = deps.onFetchProgress && { onStderr: fetchProgressReader(end - start, deps.onFetchProgress) };
	const info = parseInfo(await runTool(runner, tools.ytdlp, [...ytDlpJobArgs(dir), ...args], "yt-dlp", signal, deps.filesRoot, undefined, progress));
	const files = await fs.readdir(dir);
	const expected = stem + (audioOnly ? ".m4a" : ".mp4");
	const produced = files.includes(expected) ? expected : files.find((file) =>
		file.startsWith(stem + ".") && !/\.f\d+\.|\.(part|ytdl)$|\.temp/.test(file.slice(stem.length)));
	if (info && produced) return { file: path.join(dir, produced), info };
	// yt-dlp passes a running stream over: its section is read from the stream itself.
	const running = await fromLive();
	if (!running) throw new RetrievalError("nothing was downloaded: the link has no video that can be fetched");
	return running;
}

/**
 * Reads FFmpeg's progress while it writes a section `seconds` long. The time left is judged from the first
 * report on: before it, yt-dlp was still finding the video's formats.
 */
export function fetchProgressReader(seconds: number, report: (progress: FetchProgress) => void, now: () => number = Date.now): (text: string) => void {
	let written: number | null = null;
	let first: { at: number; fraction: number } | null = null;
	return ffmpegProgressReader((time) => { written = time; }, ({ bytes }) => {
		const fraction = written === null || !(seconds > 0) ? null : Math.min(1, Math.max(0, written / seconds));
		written = null;
		if (fraction !== null) first ??= { at: now(), fraction };
		const secondsLeft = fraction === null || !first ? null
			: secondsLeftAtPace({ elapsedMs: now() - first.at, done: fraction - first.fraction, fraction });
		report({ stage: "fetching", fraction, secondsLeft, bytes });
	});
}

export function cachedDownload<T extends RetrievedFile = RetrievedFile>(
	deps: RetrievalDeps, key: string, directory: string, extension: string,
	work: (scratch: string, signal: AbortSignal) => Promise<{ file: string; result: Omit<T, "path" | "cached"> }>,
): Promise<T> {
	const root = path.resolve(deps.filesRoot);
	const legacyMeta = path.join(root, directory, key + ".json");
	// One key always has one kind of result.
	return once(root + "|" + key, deps.signal, async (signal) => {
		const { meta, sidecars } = await cacheTargets(legacyMeta);
		const mediaName = key + extension;
		const media = path.join(path.dirname(meta), mediaName);
		const lookup = async () => {
			for (const sidecar of sidecars) {
				const found = await readCached(path.join(path.dirname(sidecar), mediaName), sidecar);
				if (found) return found;
			}
		};
		const cached = await lookup();
		if (cached) return cached;
		return withScratch(path.join(root, directory), signal, async (scratch) => {
			const { file, result } = await work(scratch, signal);
			const saved = { ...result, path: toPosix(path.relative(root, media)) };
			if (!(await publishMedia(file, media, signal, { file: meta, value: saved }))) return reusePublished(lookup);
			return { ...saved, cached: false };
		});
	}) as Promise<T>;
}

/**
 * A channel's own link gives another stream every day: the one running there now is part of the cache key,
 * unless the link names it already.
 */
const streamOf = (url: string): string[] => {
	const id = knownLive(url)?.id;
	return id && !url.includes(id) ? ["stream", id] : [];
};

/** Fetch [start, end) and cache it by link, range, height and audio mode. */
export async function fetchSection(request: SectionRequest, deps: RetrievalDeps): Promise<RetrievedFile> {
	const tools = deps.tools ?? toolsFromEnv(deps.env);
	const validated = normalizeSectionRequest(request, tools.maxSectionSeconds);
	if (!validated.ok) throw new RetrievalError(validated.error);
	const { url, start, end, audioOnly } = validated.value;
	const height = request.height ?? tools.defaultHeight;
	const key = cacheKey(["section", url, start, end, height, audioOnly ? true : "short side", ...streamOf(url)]);
	const ext = audioOnly ? ".m4a" : ".mp4";
	return sharedProgress(deps, key, (onFetchProgress) => cachedDownload(deps, key, "retrieved", ext, async (scratch, signal) => {
		const { file, info } = await downloadSection({ ...validated.value, height }, scratch, signal, { ...deps, tools, onFetchProgress });
		return { file, result: {
			type: audioOnly ? "audio" : "video",
			name: (info.title ?? "clip") + " " + formatTime(start) + "-" + formatTime(end),
			source: sourceInfo(info, url, start, end),
		} };
	}));
}

/** The requests listening to each fetch, by its cachedDownload job. */
const fetchListeners = new Map<string, Set<(progress: FetchProgress) => void>>();

/**
 * Runs `fetch` with a progress callback everyone hears. Every request for the same `key` shares one fetch
 * (cachedDownload): each one waiting hears its progress, also after the one that started it was cancelled.
 */
export async function sharedProgress<T>(deps: RetrievalDeps, key: string, fetch: (report: (progress: FetchProgress) => void) => Promise<T>): Promise<T> {
	const job = path.resolve(deps.filesRoot) + "|" + key;
	const listener = deps.onFetchProgress;
	if (listener) fetchListeners.set(job, new Set([...(fetchListeners.get(job) ?? []), listener]));
	try {
		return await fetch((progress) => {
			for (const heard of fetchListeners.get(job) ?? []) heard(progress);
		});
	} finally {
		const left = fetchListeners.get(job);
		if (listener && left) {
			left.delete(listener);
			if (!left.size) fetchListeners.delete(job);
		}
	}
}

/** Grab the first frame of a one-second window and keep only its JPEG. */
export async function fetchFrame(request: FrameRequest, deps: RetrievalDeps): Promise<RetrievedFile> {
	const { url, time, width = 960 } = request;
	const key = cacheKey(["frame", url, time, width, ...streamOf(url)]);
	return cachedDownload(deps, key, "retrieved/frames", ".jpg", async (scratch, signal) => {
		const { file: video, info } = await downloadSection({ url, start: time, end: time + 1, height: 720 }, scratch, signal, deps);
		const file = path.join(scratch, "still.jpg");
		await runTool(deps.runner ?? defaultRunner, (deps.tools ?? toolsFromEnv(deps.env)).ffmpeg,
			["-hide_banner", "-loglevel", "error", "-y", "-i", video, "-frames:v", "1", "-vf", "scale=" + width + ":-2", "-q:v", "3", file], "ffmpeg", signal, deps.filesRoot);
		return { file, result: { type: "image", name: (info.title ?? "frame") + " " + formatTime(time), source: sourceInfo(info, url, time, time) } };
	});
}

/** What a link is, read without downloading anything: for the Add from link dialog (#1733). */
export type LinkInfo = {
	title?: string;
	channel?: string;
	/** Seconds. */
	duration?: number;
	/** An https picture of the video, from its site. */
	thumbnail?: string;
	/** A live stream that is still running. */
	live?: true;
	/** The replay of a stream: it may have a live chat. */
	wasLive?: true;
	/** Of a running stream: the seconds from its start that can be fetched now. */
	window?: LiveWindow;
	/** Longer than BOPENCUT_RETRIEVE_MAX_SECONDS: only a part of it can be fetched. */
	long?: true;
};

/** yt-dlp arguments that print only the fields LinkInfo needs, for the first video of the link. */
export function linkInfoArgs(url: string, tools: Pick<RetrievalTools, "cookiesFromBrowser">): string[] {
	const args = ["--no-playlist", "--playlist-items", "1", "--no-warnings", "-O", `%(.{${LIVE_FIELDS}})j`];
	if (tools.cookiesFromBrowser) args.push("--cookies-from-browser", tools.cookiesFromBrowser);
	return [...args, "--", url];
}

/** LinkInfo from yt-dlp's printed fields; whatever is missing or odd is left out. */
export function linkInfoOf(stdout: string): LinkInfo {
	const raw = parseInfo(stdout) as Record<string, unknown> | undefined;
	if (!raw) throw new RetrievalError("yt-dlp could not read this link");
	const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : undefined);
	const title = text(raw.title);
	const channel = text(raw.channel) ?? text(raw.uploader);
	const duration = typeof raw.duration === "number" && Number.isFinite(raw.duration) && raw.duration >= 0 ? raw.duration : undefined;
	const thumbnail = typeof raw.thumbnail === "string" && /^https:\/\/[^\s]+$/.test(raw.thumbnail) && raw.thumbnail.length <= 2000 ? raw.thumbnail : undefined;
	return {
		...(title && { title }),
		...(channel && { channel }),
		...(duration !== undefined && { duration }),
		...(thumbnail && { thumbnail }),
		...(isRunningLive(raw as LiveInfo) && { live: true as const }),
		...(raw.live_status === "was_live" && { wasLive: true as const }),
	};
}

/**
 * Reads what `url` is (title, channel, length, thumbnail, and how far back a running stream goes) with
 * yt-dlp; nothing is downloaded or written.
 */
export async function readLinkInfo(url: string, deps: RetrievalDeps): Promise<LinkInfo> {
	const tools = deps.tools ?? toolsFromEnv(deps.env);
	const stdout = await runTool(deps.runner ?? defaultRunner, tools.ytdlp, [...ytDlpJobArgs(), ...linkInfoArgs(url, tools)], "yt-dlp", deps.signal, deps.filesRoot);
	const { thumbnail, ...info } = linkInfoOf(stdout);
	if (info.live) {
		const stream = parseInfo(stdout) as LiveInfo;
		rememberLive(url, stream);
		// How long it runs so far says nothing of what can be fetched: that is the window.
		delete info.duration;
		const window = await liveWindow(stream, { ...deps, tools }).catch((error: unknown) => {
			checkCancelled(deps.signal, "live stream");
			if (error instanceof RetrievalError) return undefined;
			throw error;
		});
		if (window) info.window = window;
	} else if (info.duration !== undefined && info.duration > tools.maxSectionSeconds) info.long = true;
	// The editor loads the picture itself: one on this machine or the local network is left out, as a link there would be.
	const shown = thumbnail && (await assertPublicUrl(thumbnail, deps.env, undefined, deps.signal).then(() => true, () => false));
	return shown ? { ...info, thumbnail } : info;
}

/** A link to a playlist page rather than one video (a video link with `list=` is fine: one entry is taken). */
export function isPlaylistOnly(url: string): boolean {
	try {
		const u = new URL(url);
		return /(^|\.)youtube\.com$/.test(u.hostname) && u.pathname === "/playlist";
	} catch {
		return false;
	}
}

/** A supported media file recognized from its first bytes (the server's Content-Type is not trusted). */
export type SniffedMedia = { ext: string; type: "image" | "video" | "audio"; mime: string };

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The media format of a file from its first bytes, "svg" for SVG documents, or null when unsupported. */
export function sniffMedia(bytes: Uint8Array): SniffedMedia | "svg" | "heif" | null {
	const b = bytes;
	if (b.length < 4) return null;
	if (b[0] === 0x89 && ascii(b, 1, 4) === "PNG") return { ext: ".png", type: "image", mime: "image/png" };
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: ".jpg", type: "image", mime: "image/jpeg" };
	if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a") return { ext: ".gif", type: "image", mime: "image/gif" };
	if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { ext: ".webp", type: "image", mime: "image/webp" };
	if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE") return { ext: ".wav", type: "audio", mime: "audio/wav" };
	if (ascii(b, 4, 8) === "ftyp") {
		const brands = [ascii(b, 8, 12), ...Array.from({ length: 6 }, (_, i) => ascii(b, 16 + i * 4, 20 + i * 4))];
		if (brands.some((brand) => brand === "avif" || brand === "avis")) return { ext: ".avif", type: "image", mime: "image/avif" };
		// HEIC/HEIF photos share the MP4 box layout but browsers cannot decode them.
		if (brands.some((brand) => HEIF_BRANDS.has(brand))) return "heif";
		if (brands[0] === "M4A " || brands[0] === "M4B ") return { ext: ".m4a", type: "audio", mime: "audio/mp4" };
		if (brands[0] === "qt  ") return { ext: ".mov", type: "video", mime: "video/quicktime" };
		return { ext: ".mp4", type: "video", mime: "video/mp4" };
	}
	if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: ".webm", type: "video", mime: "video/webm" };
	if (ascii(b, 0, 4) === "OggS") return { ext: ".ogg", type: "audio", mime: "audio/ogg" };
	if (ascii(b, 0, 4) === "fLaC") return { ext: ".flac", type: "audio", mime: "audio/flac" };
	if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return { ext: ".mp3", type: "audio", mime: "audio/mpeg" };
	const head = new TextDecoder().decode(b.subarray(0, 512)).replace(/^\uFEFF/, "").trimStart().toLowerCase();
	if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
	return null;
}

const MAX_WEB_FILE_BYTES = 100 * 1024 * 1024;
const WEB_FETCH_TIMEOUT_MS = 120_000;

/**
 * A media file from a web link (an image dragged from a web page, a pasted image link) into
 * `<filesRoot>/retrieved/web/`, cached by link. Only images, videos and sounds up to 100 MB are kept.
 * Every redirect hop must point at a public address, the body is read with a size cap and a timeout, and
 * the format comes from the file's own bytes. SVG documents are refused (they can carry scripts).
 */
export function fetchWebFile(url: string, deps: RetrievalDeps): Promise<RetrievedFile> {
	const key = cacheKey(["web", url]);
	return once(path.resolve(deps.filesRoot) + "|" + key, deps.signal, (signal) =>
		downloadWebFile(url, key, deps, signal));
}

async function downloadWebFile(url: string, key: string, { filesRoot, fetchImpl, env }: RetrievalDeps, signal: AbortSignal): Promise<RetrievedFile> {
	const dir = path.join(filesRoot, "retrieved", "web");
	const legacyMeta = path.join(dir, key + ".json");
	const { meta, sidecars } = await cacheTargets(legacyMeta);
	const lookup = async (): Promise<RetrievedFile | undefined> => {
		for (const sidecar of sidecars) {
			try {
				const cached = JSON.parse(await fs.readFile(sidecar, "utf8")) as Omit<RetrievedFile, "cached">;
				if (await exists(path.join(filesRoot, cached.path))) return { ...cached, cached: true };
			} catch {
				// Missing or unreadable sidecar.
			}
		}
	};
	const cached = await lookup();
	if (cached) return cached;
	return withScratch(dir, signal, async (scratch, signal) => {
		let res: Response;
		let bytes: Buffer;
		try {
			res = await fetchPublic(url, {
				fetchImpl,
				env,
				timeoutMs: WEB_FETCH_TIMEOUT_MS,
				signal,
				headers: { "User-Agent": "Mozilla/5.0 (compatible; bopencut)", Accept: "image/*,video/*,audio/*;q=0.9,*/*;q=0.1" },
			});
			if (!res.ok) {
				await res.body?.cancel();
				throw new RetrievalError(`the link answered ${res.status}`);
			}
			bytes = await readCapped(res, MAX_WEB_FILE_BYTES);
		} catch (error) {
			checkCancelled(signal, "web download");
			if (error instanceof RetrievalError) throw error;
			throw new RetrievalError(`could not download the link: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (bytes.length === 0) throw new RetrievalError("the link gave an empty file");
		const kind = sniffMedia(bytes);
		if (kind === "svg") throw new RetrievalError("SVG images are not supported; use a PNG or JPEG of it");
		if (kind === "heif") throw new RetrievalError(HEIF_UNSUPPORTED);
		if (!kind) {
			// An AVI, FLV, WMV or MPG link says to convert it, instead of naming only its declared type.
			if (sniffUnreadableFormat(bytes) === "video container") throw new RetrievalError(VIDEO_CONTAINER_UNSUPPORTED);
			const declared = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
			throw new RetrievalError(`the link is not a supported image, video or sound (${declared || "unknown type"})`);
		}
		const file = path.join(path.dirname(meta), key + kind.ext);
		const staged = path.join(scratch, "web" + kind.ext);
		await fs.writeFile(staged, bytes, { signal });
		let name = "web media";
		try {
			name = decodeURIComponent(new URL(res.url || url).pathname.split("/").pop() || "").replace(/\.[a-z0-9]{2,5}$/i, "") || name;
		} catch {
			// keep the default name
		}
		const result: Omit<RetrievedFile, "cached"> = {
			path: toPosix(path.relative(filesRoot, file)),
			type: kind.type,
			mime: kind.mime,
			name,
			source: { url, pageUrl: url, link: url, start: 0, end: 0, fetchedAt: new Date().toISOString() },
		};
		if (!(await publishMedia(staged, file, signal, { file: meta, value: result }))) return reusePublished(lookup);
		return { ...result, cached: false };
	});

}

/**
 * As handleRetrieve, answered as it goes in one reply: a line of JSON for each step (`{progress}`), then one
 * with the answer (`{status, body}`). A long download so takes one of the few connections a browser keeps to
 * a server, not two. A blank line now and then keeps it open while nothing is reported.
 */
export function streamRetrieve(body: unknown, deps: RetrievalDeps, { everyMs = 500, pingMs = 15_000 }: { everyMs?: number; pingMs?: number } = {}): Response {
	const gone = new AbortController();
	const signal = deps.signal ? AbortSignal.any([deps.signal, gone.signal]) : gone.signal;
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (text: string) => {
				if (!signal.aborted) controller.enqueue(encoder.encode(`${text}\n`));
			};
			const ping = setInterval(() => send(""), pingMs);
			let sentAt = -Infinity;
			const onFetchProgress = (progress: FetchProgress) => {
				if (Date.now() - sentAt < everyMs) return;
				sentAt = Date.now();
				send(JSON.stringify({ progress }));
			};
			void handleRetrieve(body, { ...deps, signal, onFetchProgress })
				.catch((error: unknown) => {
					console.error("Retrieval:", error);
					return { status: 500, body: { error: String(error) } };
				})
				.then((answer) => {
					clearInterval(ping);
					send(JSON.stringify(answer));
					// Closed or cancelled by the reader already: there is nothing to close.
					try { controller.close(); } catch { /* the reader left */ }
				});
		},
		cancel: () => gone.abort(),
	});
	return new Response(stream, { headers: { "Content-Type": RETRIEVE_STREAM, "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

/**
 * Body of POST /api/agent/retrieve: `{kind:"section", url, start, end|duration, height?, audioOnly?}` (or `last`
 * in place of the times: the last seconds of a running stream),
 * `{kind:"video", url, quality:"light"|"full"}` (the whole of it, see fetchWholeVideo), `{kind:"frame", url, time, width?}`,
 * `{kind:"file", url}`, `{kind:"info", url}` or `{kind:"search", query, limit?}`.
 */
export async function handleRetrieve(body: unknown, deps: RetrievalDeps): Promise<{ status: number; body: unknown }> {
	const tools = deps.tools ?? toolsFromEnv(deps.env);
	const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	try {
		checkCancelled(deps.signal, "preparation");
		if (input.kind === "section") {
			// `last`: the last seconds of a running stream, whose times are only known once it is read.
			const last = input.last === undefined || input.last === null || input.last === "" ? null : parseTime(input.last as string | number);
			if (last !== null && !(last >= 1)) return { status: 400, body: { error: "last must be a time of at least 1 second" } };
			if (last !== null && (input.start !== undefined || input.end !== undefined || input.duration !== undefined)) {
				return { status: 400, body: { error: "give last, or start and end" } };
			}
			const request = normalizeSectionRequest(last === null ? input : { ...input, start: 0, end: last }, tools.maxSectionSeconds);
			if (!request.ok) return { status: 400, body: { error: request.error } };
			if (isPlaylistOnly(request.value.url)) return { status: 400, body: { error: "this is a playlist link; use the link of one video" } };
			await assertPublicUrl(request.value.url, deps.env, undefined, deps.signal);
			if (last !== null) {
				const range = await lastSeconds(request.value.url, last, { ...deps, tools });
				if (!range) return { status: 400, body: { error: "last needs a live stream that is still running; give start and end" } };
				Object.assign(request.value, range);
			}
			const progress = progressReporter(deps.progressId ?? null);
			try {
				return { status: 200, body: await fetchSection(request.value, { ...deps, tools, onFetchProgress: deps.onFetchProgress ?? progress.report }) };
			} finally {
				progress.finish();
			}
		}
		if (input.kind === "video") {
			const { url, quality } = input;
			if (!isHttpUrl(url) || url.length > 2000) return { status: 400, body: { error: "url must be an http(s) link" } };
			if (quality !== "light" && quality !== "full") return { status: 400, body: { error: 'quality must be "light" or "full"' } };
			if (isPlaylistOnly(url)) return { status: 400, body: { error: "this is a playlist link; use the link of one video" } };
			await assertPublicUrl(url, deps.env, undefined, deps.signal);
			const progress = progressReporter(deps.progressId ?? null);
			try {
				return { status: 200, body: await fetchWholeVideo({ url, quality }, { ...deps, tools, onFetchProgress: deps.onFetchProgress ?? progress.report }) };
			} finally {
				progress.finish();
			}
		}
		if (input.kind === "frame") {
			const request = normalizeFrameRequest(input);
			if (!request.ok) return { status: 400, body: { error: request.error } };
			if (isPlaylistOnly(request.value.url)) return { status: 400, body: { error: "this is a playlist link; use the link of one video" } };
			await assertPublicUrl(request.value.url, deps.env, undefined, deps.signal);
			return { status: 200, body: await fetchFrame(request.value, { ...deps, tools }) };
		}
		if (input.kind === "file") {
			if (!isHttpUrl(input.url)) return { status: 400, body: { error: "url must be an http(s) link" } };
			return { status: 200, body: await fetchWebFile(input.url, deps) };
		}
		if (input.kind === "info") {
			const url = typeof input.url === "string" ? input.url.trim() : "";
			if (!isHttpUrl(url) || url.length > 2000) return { status: 400, body: { error: "url must be an http(s) link" } };
			if (isPlaylistOnly(url)) return { status: 400, body: { error: "this is a playlist link; use the link of one video" } };
			await assertPublicUrl(url, deps.env, undefined, deps.signal);
			return { status: 200, body: await readLinkInfo(url, { ...deps, tools }) };
		}
		if (input.kind === "search") {
			const query = typeof input.query === "string" ? input.query.trim() : "";
			if (!query || query.length > 200) return { status: 400, body: { error: "query must be 1 to 200 characters" } };
			const limit = input.limit === undefined ? undefined : Number(input.limit);
			if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_VIDEO_RESULTS)) {
				return { status: 400, body: { error: `limit must be a whole number from 1 to ${MAX_VIDEO_RESULTS}` } };
			}
			return { status: 200, body: await searchVideos(query, { ...deps, tools, limit }) };
		}
		return { status: 400, body: { error: 'kind must be "section", "video", "frame", "file", "info" or "search"' } };
	} catch (error) {
		if (error instanceof RetrievalError) return { status: error instanceof Cancelled ? 499 : 502, body: { error: error.message } };
		throw error;
	}
}
