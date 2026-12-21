// A live stream that is still running (#205): the part of it that can still be fetched, and a section of that
// part, read from the stream's own playlist (HLS). Only the segments a section needs are downloaded; the
// stream is never recorded or followed. Node only.
//
// Times are seconds from the stream's start, so a section lines up with the same range of the replay. A
// playlist only numbers its segments: their number times their length is the time, nearly. YouTube also says
// the time of its newest segment, and stamps the stream's own clock into the segments, which is exact.
// How far back a stream goes is the site's choice (an hour on YouTube, or only the last seconds when its
// owner turned the rewind off).
import { promises as fs } from "node:fs";
import path from "node:path";
import type { FetchProgress } from "@/media/convert-progress";
import { secondsLeftAtPace } from "@/utils/time-left";
import { Cancelled, checkCancelled } from "./jobs";
import { fetchPublic, readCapped } from "./net";
import {
	type Probe, type RetrievalDeps, type RetrievalTools,
	defaultRunner, encoderArgs, fetchProgressReader, fileProbeCommand, parseInfo, runTool, toolsFromEnv, ytDlpJobArgs,
} from "./server";
import { RetrievalError } from "./server-errors";
import { type SectionRequest, formatTime, isHttpUrl } from "./time";

/** The seconds of the stream, from its start, that can be fetched now. */
export type LiveWindow = { start: number; end: number };

type Format = {
	url?: string; protocol?: string | null; vcodec?: string | null; acodec?: string | null;
	width?: number | null; height?: number | null; fps?: number | null; tbr?: number | null;
	has_drm?: boolean | null; http_headers?: Record<string, string>;
};
export type LiveInfo = Probe & { live_status?: string | null; formats?: Format[] };

/** What yt-dlp prints of a link to know whether it is live, and where its playlists are. */
export const LIVE_FIELDS = "id,title,channel,uploader,duration,thumbnail,webpage_url,extractor_key,live_status,formats";

export const isRunningLive = (info: LiveInfo | undefined): info is LiveInfo => info?.live_status === "is_live" || (!info?.live_status && info?.is_live === true);

/** A stream's playlists stay good for hours; asking yt-dlp again takes seconds. */
const KNOWN_MS = 10 * 60 * 1000;
const MAX_KNOWN = 20;
const known = new Map<string, { at: number; info: LiveInfo }>();

export function rememberLive(url: string, info: LiveInfo, now = Date.now()): void {
	known.delete(url);
	known.set(url, { at: now, info });
	for (const oldest of known.keys()) {
		if (known.size <= MAX_KNOWN) break;
		known.delete(oldest);
	}
}

/** The stream at `url` when it was found running a moment ago. */
export function knownLive(url: string, now = Date.now()): LiveInfo | undefined {
	const found = known.get(url);
	if (found && now - found.at < KNOWN_MS) return found.info;
	known.delete(url);
	return undefined;
}

/** The running stream at `url`, asked of yt-dlp unless it was a moment ago; null when it is not one. */
async function findLive(url: string, deps: RetrievalDeps): Promise<LiveInfo | null> {
	const remembered = knownLive(url);
	if (remembered) return remembered;
	const tools = deps.tools ?? toolsFromEnv(deps.env);
	const info = parseInfo(await runTool(deps.runner ?? defaultRunner, tools.ytdlp, [
		...ytDlpJobArgs(), "--no-playlist", "--playlist-items", "1", "--no-warnings", "-O", `%(.{${LIVE_FIELDS}})j`,
		...(tools.cookiesFromBrowser ? ["--cookies-from-browser", tools.cookiesFromBrowser] : []), "--", url,
	], "yt-dlp", deps.signal, deps.filesRoot)) as LiveInfo | undefined;
	if (!isRunningLive(info)) return null;
	rememberLive(url, info);
	return info;
}

const NO_PLAYLIST = "this live stream has no playlist that can be read while it runs; use it once the replay is available";

const shortSide = (format: Format) => Math.min(format.width ?? Number.POSITIVE_INFINITY, format.height ?? Number.POSITIVE_INFINITY);

/**
 * The playlists a section is read from: the largest picture up to `size` on its shorter side (H.264 first
 * among equals), with its sound's own playlist when the picture comes without. With `soundOnly`, the sound alone
 * when the stream has it, else the smallest picture that carries it.
 */
export function pickFormats(formats: readonly Format[], { size, soundOnly }: { size: number; soundOnly?: boolean }): { picture?: Format; sound?: Format } {
	const playlists = formats.filter((format) => format.protocol?.startsWith("m3u8") && isHttpUrl(format.url) && !format.has_drm);
	const pictures = playlists.filter(({ vcodec }) => vcodec !== "none");
	const sounds = playlists.filter(({ vcodec }) => vcodec === "none");
	const withSound = pictures.filter(({ acodec }) => acodec !== "none");
	// yt-dlp lists them from the worst to the best.
	const smallest = withSound.toSorted((a, b) => shortSide(a) - shortSide(b))[0];
	if (soundOnly) return { sound: sounds.at(-1) ?? smallest };
	const h264 = ({ vcodec }: Format) => (vcodec?.startsWith("avc1") ? 1 : 0);
	const fitting = pictures.filter((format) => shortSide(format) <= size || shortSide(format) === Number.POSITIVE_INFINITY);
	const [picture] = (fitting.length ? fitting : pictures.toSorted((a, b) => shortSide(a) - shortSide(b)).slice(0, 1))
		.toSorted((a, b) => shortSide(b) - shortSide(a) || h264(b) - h264(a) || (b.fps ?? 0) - (a.fps ?? 0) || (b.tbr ?? 0) - (a.tbr ?? 0));
	if (!picture) return {};
	return { picture, ...(picture.acodec === "none" && sounds.length && { sound: sounds.at(-1) }) };
}

export type Segment = { url: string; start: number; end: number; /** The header its bytes need before them (fMP4). */ init?: string };
export type Playlist = { segments: Segment[]; window: LiveWindow; /** The number of its first segment. */ first: number; /** The stream is over. */ ended: boolean };

/** Reads a media playlist; `address` is its own, which the segments' are relative to. */
export function readPlaylist(text: string, address: string): Playlist {
	if (!text.startsWith("#EXTM3U") || text.includes("#EXT-X-STREAM-INF")) throw new RetrievalError(NO_PLAYLIST);
	let first = 0, init: string | undefined, length = 0, elapsed: number | null = null;
	const read: { url: string; length: number; init?: string }[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) first = Number(line.slice(22)) || 0;
		// Twitch says it.
		else if (line.startsWith("#EXT-X-TWITCH-ELAPSED-SECS:")) elapsed = Number.parseFloat(line.slice(27));
		else if (line.startsWith("#EXT-X-KEY:") && !line.includes("METHOD=NONE")) throw new RetrievalError("this live stream is encrypted and cannot be fetched");
		else if (line.startsWith("#EXT-X-BYTERANGE:")) throw new RetrievalError(NO_PLAYLIST);
		else if (line.startsWith("#EXT-X-MAP:")) init = new URL(/URI="([^"]+)"/.exec(line)?.[1] ?? "", address).href;
		else if (line.startsWith("#EXTINF:")) length = Number.parseFloat(line.slice(8));
		else if (line && !line.startsWith("#") && length > 0) {
			read.push({ url: new URL(line, address).href, length, ...(init && { init }) });
			length = 0;
		}
	}
	const typical = read.reduce((sum, segment) => sum + segment.length, 0) / read.length;
	if (!read.length || !Number.isFinite(typical)) throw new RetrievalError("the live stream has nothing to fetch yet; try again in a moment");
	let at = elapsed !== null && elapsed >= 0 ? elapsed : first * typical;
	const start = at;
	const segments = read.map(({ url, length: seconds, init: header }): Segment => {
		const from = at;
		at += seconds;
		return { url, start: from, end: at, ...(header && { init: header }) };
	});
	return { segments, window: { start, end: at }, first, ended: text.includes("#EXT-X-ENDLIST") };
}

/** The playlist with every time `by` seconds later. */
const shifted = ({ segments, window, ...rest }: Playlist, by: number): Playlist => ({
	...rest, window: { start: window.start + by, end: window.end + by },
	segments: segments.map((segment) => ({ ...segment, start: segment.start + by, end: segment.end + by })),
});

const PLAYLIST_BYTES = 32 * 1024 * 1024;
const SEGMENT_BYTES = 200 * 1024 * 1024;
const SEGMENT_TRIES = 3;
/** Segments fetched side by side; they are written in their order. */
const SEGMENTS_AT_ONCE = 4;

/** The stream ended, or its links ran out: the link is read again as any other. */
class StreamOver extends RetrievalError {}

async function request(url: string, headers: Record<string, string> | undefined, deps: RetrievalDeps, range?: string): Promise<Response> {
	const { "User-Agent": agent, Referer: referer, Origin: origin } = headers ?? {};
	const res = await fetchPublic(url, {
		...(deps.fetchImpl && { fetchImpl: deps.fetchImpl }), env: deps.env, signal: deps.signal,
		headers: { ...(agent && { "User-Agent": agent }), ...(referer && { Referer: referer }), ...(origin && { Origin: origin }), ...(range && { Range: range }) },
	});
	if (!res.ok) {
		await res.body?.cancel().catch(() => {});
		throw Object.assign(new RetrievalError(`the stream's site answered ${res.status}`), { status: res.status });
	}
	return res;
}

const fetchBytes = async (url: string, headers: Record<string, string> | undefined, max: number, deps: RetrievalDeps) => readCapped(await request(url, headers, deps), max);

/**
 * How much later a YouTube playlist's segments are than their numbers say: it answers a request for a segment
 * with the number and the time of the newest one. Its segments are not all as long, so over a day the times
 * by number are minutes off.
 */
async function youtubeShift(playlist: Playlist, format: Format, deps: RetrievalDeps): Promise<number> {
	const last = playlist.segments[playlist.segments.length - 1];
	if (!/(^|\.)googlevideo\.com$/.test(new URL(last.url).hostname)) return 0;
	try {
		const { headers, body } = await request(last.url, format.http_headers, deps, "bytes=0-0");
		await body?.cancel().catch(() => {});
		const head = Number(headers.get("x-head-seqnum") ?? Number.NaN), at = Number(headers.get("x-head-time-millis") ?? Number.NaN) / 1000;
		if (!Number.isFinite(head) || !Number.isFinite(at)) return 0;
		const index = head - playlist.first, { segments, window } = playlist;
		const typical = (window.end - window.start) / segments.length;
		const numbered = segments[index]?.start ?? window.end + (index - segments.length) * typical;
		return at - numbered;
	} catch (error) {
		if (error instanceof Cancelled) throw error;
		return 0;
	}
}

async function fetchPlaylist(format: Format, deps: RetrievalDeps): Promise<Playlist> {
	let text: string;
	try {
		text = (await fetchBytes(format.url as string, format.http_headers, PLAYLIST_BYTES, deps)).toString("utf8");
	} catch (error) {
		checkCancelled(deps.signal, "live stream");
		if ([403, 404, 410].includes((error as { status?: number }).status ?? 0)) throw new StreamOver("the live stream is over; use it once its replay is available");
		throw error;
	}
	const playlist = readPlaylist(text, format.url as string);
	if (playlist.ended) throw new StreamOver("the live stream is over; use it once its replay is available");
	return shifted(playlist, await youtubeShift(playlist, format, deps));
}

/** What of a running stream can be fetched now; its smallest playlist is read. */
export async function liveWindow(info: LiveInfo, deps: RetrievalDeps): Promise<LiveWindow> {
	const { sound } = pickFormats(info.formats ?? [], { size: 0, soundOnly: true });
	const format = sound ?? pickFormats(info.formats ?? [], { size: 0 }).picture;
	if (!format) throw new RetrievalError(NO_PLAYLIST);
	const { start, end } = (await fetchPlaylist(format, deps)).window;
	const ms = (seconds: number) => Math.round(seconds * 1000) / 1000;
	return { start: ms(start), end: ms(end) };
}

/** The last `seconds` of the stream as a range, whole seconds; null when the link is not a running stream. */
export async function lastSeconds(url: string, seconds: number, deps: RetrievalDeps): Promise<{ start: number; end: number } | null> {
	const info = await findLive(url, deps);
	if (!info) return null;
	const window = await liveWindow(info, deps);
	const end = Math.floor(window.end);
	const start = Math.max(Math.ceil(window.start), end - seconds);
	if (end <= start) throw new RetrievalError("the live stream has nothing to fetch yet; try again in a moment");
	return { start, end };
}

/** The stream's own clock may put a segment this far from the time its playlist gives it, in seconds. */
const CLOCK_MARGIN = 0.25;

/** The segments that hold [start, end), or why the stream cannot give them. */
export function segmentsFor({ segments, window }: Playlist, start: number, end: number): Segment[] {
	const span = `${formatTime(Math.ceil(window.start))} to ${formatTime(Math.floor(window.end))}`;
	if (end > window.end + 0.05) throw new RetrievalError(`the live stream has not reached ${formatTime(end)} yet; it can give ${span} now`);
	if (start < window.start - 0.05) throw new RetrievalError(`the live stream no longer goes back to ${formatTime(start)}; it can give ${span} now, and the rest once its replay is available`);
	return segments.filter((segment) => segment.end > start - CLOCK_MARGIN && segment.start < end + CLOCK_MARGIN);
}

async function saveSegments({ segments, format, file, deps, signal, onSaved }: {
	segments: readonly Segment[]; format: Format; file: string; deps: RetrievalDeps; signal: AbortSignal; onSaved: (bytes: number) => void;
}): Promise<void> {
	const get = async (url: string) => {
		for (let attempt = 1; ; attempt++) {
			try {
				return await fetchBytes(url, format.http_headers, SEGMENT_BYTES, { ...deps, signal });
			} catch (error) {
				checkCancelled(signal, "live stream");
				if (error instanceof Cancelled || attempt >= SEGMENT_TRIES) throw error;
			}
		}
	};
	const handle = await fs.open(file, "w");
	const coming: Promise<Buffer>[] = [];
	try {
		let next = 0, header: string | undefined;
		for (const segment of segments) {
			while (next < segments.length && coming.length < SEGMENTS_AT_ONCE) {
				const bytes = get(segments[next++].url);
				// Its failure is read in its turn.
				bytes.catch(() => {});
				coming.push(bytes);
			}
			if (segment.init !== header) {
				header = segment.init;
				if (header) await handle.write(await get(header));
			}
			const bytes = await (coming.shift() as Promise<Buffer>);
			await handle.write(bytes);
			onSaved(bytes.byteLength);
		}
	} finally {
		await handle.close();
	}
}

/** A broadcast clock counts 90,000 a second in 33 bits, so it starts over after about 26 and a half hours. */
const CLOCK_WRAP = 2 ** 33 / 90_000;
const STAMP = "com.apple.streaming.transportStreamTimestamp\0";

/** When the first packet of `file` is, on its stream's own clock; null when it does not say. */
export async function firstPacket(file: string, deps: RetrievalDeps, tools: RetrievalTools, signal: AbortSignal): Promise<number | null> {
	try {
		// Sound alone comes without a container: the clock is in an ID3 tag before it.
		const handle = await fs.open(file, "r");
		const head = Buffer.alloc(1024);
		try {
			await handle.read(head, 0, head.length, 0);
		} finally {
			await handle.close();
		}
		if (head.toString("latin1", 0, 3) === "ID3") {
			const at = head.indexOf(STAMP, 0, "latin1");
			return at < 0 || at + STAMP.length + 8 > head.length ? null : Number(head.readBigUInt64BE(at + STAMP.length)) / 90_000;
		}
		const read = Number.parseFloat(await runTool(deps.runner ?? defaultRunner, fileProbeCommand(tools.ffmpeg[0]),
			["-v", "error", "-show_entries", "format=start_time", "-of", "default=nw=1:nk=1", file], "ffprobe", signal, deps.filesRoot));
		return Number.isFinite(read) ? read : null;
	} catch (error) {
		if (error instanceof Cancelled) throw error;
		return null;
	}
}

/** How much of a section's progress is its download; the rest is cutting it exactly. */
const DOWNLOAD_SHARE = 0.7;

/**
 * Fetches [start, end) of the running stream at `url` into `dir`, cut exactly; null when the link is not a
 * running stream (or it just ended).
 */
export async function downloadLive({ url, start, end, height, audioOnly }: SectionRequest, dir: string, signal: AbortSignal, given: RetrievalDeps): Promise<{ file: string; info: LiveInfo } | null> {
	const tools = given.tools ?? toolsFromEnv(given.env);
	const deps = { ...given, tools, signal };
	const info = await findLive(url, deps);
	if (!info) return null;
	const { picture, sound } = pickFormats(info.formats ?? [], { size: height ?? tools.defaultHeight, soundOnly: audioOnly });
	const formats = [picture, sound].filter((format) => format !== undefined);
	if (!formats.length) throw new RetrievalError(NO_PLAYLIST);
	let parts: { format: Format; segments: Segment[]; file: string }[];
	try {
		parts = await Promise.all(formats.map(async (format, index) => ({
			format, segments: segmentsFor(await fetchPlaylist(format, deps), start, end), file: path.join(dir, `live-${index}.media`),
		})));
	} catch (error) {
		if (!(error instanceof StreamOver)) throw error;
		known.delete(url);
		return null;
	}
	const count = parts.reduce((sum, { segments }) => sum + segments.length, 0);
	const began = Date.now();
	let saved = 0, bytes = 0;
	const say = (fraction: number) => given.onFetchProgress?.({
		stage: "fetching", fraction, bytes, secondsLeft: secondsLeftAtPace({ elapsedMs: Date.now() - began, done: fraction, fraction }),
	} satisfies FetchProgress);
	await Promise.all(parts.map(({ format, segments, file }) => saveSegments({ segments, format, file, deps, signal, onSaved: (size) => {
		bytes += size;
		say(DOWNLOAD_SHARE * ++saved / count);
	} })));

	// Where each file really starts: its first packet's time on the stream's clock, when that agrees with the playlist.
	const starts = await Promise.all(parts.map(async ({ file, segments: [{ start: said }] }) => {
		const packet = await firstPacket(file, deps, tools, signal);
		if (packet === null) return said;
		const at = packet + Math.round((said - packet) / CLOCK_WRAP) * CLOCK_WRAP;
		return Math.abs(at - said) < 2 ? at : said;
	}));
	const inputs = parts.flatMap(({ file }, index) => [...(starts[index] !== starts[0] ? ["-itsoffset", (starts[index] - starts[0]).toFixed(6)] : []), "-i", file]);
	const output = path.join(dir, audioOnly ? "section.m4a" : "section.mp4");
	const encode = audioOnly
		? ["-map", "0:a:0", "-vn"]
		: ["-map", "0:v:0", "-map", `${parts.length - 1}:a:0?`, ...encoderArgs(tools.videoEncoder), "-pix_fmt", "yuv420p"];
	const progress = given.onFetchProgress && { onStderr: fetchProgressReader(end - start, ({ fraction }) => {
		if (fraction !== null) say(DOWNLOAD_SHARE + (1 - DOWNLOAD_SHARE) * fraction);
	}) };
	await runTool(deps.runner ?? defaultRunner, tools.ffmpeg, [
		"-hide_banner", "-loglevel", "error", "-progress", "pipe:2", "-nostats", "-y", ...inputs,
		"-ss", Math.max(0, start - starts[0]).toFixed(3), "-t", (end - start).toFixed(3), ...encode,
		"-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", output,
	], "ffmpeg", signal, deps.filesRoot, undefined, progress || undefined);
	await Promise.all(parts.map(({ file }) => fs.rm(file, { force: true })));
	return { file: output, info };
}

/** For tests: forgets the streams found running. */
export const forgetLive = () => known.clear();
