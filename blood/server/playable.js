// A video or a sound that the browser can't play, as an iPhone or a camera may write it, made into one that it can: the same
// picture and sound in a file every browser opens. The page says which ones it can't play (openOrRemake in web/open-file.js).
// One is made at a time: each takes the whole processor.
import { spawn } from "node:child_process";
import { constants, setPriority } from "node:os";
import { stat, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { factsOf, ffprobe } from "./files.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";

const bad = (why) => new Refusal("call", why);
const MISSING = "The server can't read this kind of video: FFmpeg is not installed.";
const FULL = "There is not enough room on the disk for this file.";
/** What stays free on the disk, in bytes, and about how many a second of such a video takes at most. */
const SPARE = 256 * 1024 * 1024;
const A_SECOND = 4_000_000;
/** How bright light is written that a screen of today can't show, by the name FFmpeg has for it: HLG of a phone, and PQ. */
const BRIGHT = new Set(["arib-std-b67", "smpte2084"]);

/**
 * Colours of a bright recording as an ordinary screen has them. A white page (203 cd/m²) is nearly the white of the screen, what
 * is darker stays as it is, and only what is brighter than that is pressed together.
 */
const forScreen = (light) =>
	[
		`zscale=tin=${light}:pin=bt2020:min=bt2020nc:p=bt2020:t=linear:npl=203`,
		"format=gbrpf32le",
		"zscale=p=bt709",
		"tonemap=mobius:param=0.7:desat=0:peak=5",
		// Browsers show the numbers of a video as those of the screen, whose curve is this one. With that of a camera it would be darker.
		"zscale=t=iec61966-2-1:m=bt709:r=tv",
		"setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709",
	].join();
/** Without the filter for that (an FFmpeg of somebody's own) the colours are at least read as what they are. */
const PLAIN = "scale=in_color_matrix=bt2020:out_color_matrix=bt709";

const lightOf = (probe) => (Array.isArray(probe?.streams) ? probe.streams : []).find(({ codec_type: kind }) => kind === "video")?.color_transfer;

/** Fails when there is no FFmpeg, before a large file is sent here for nothing. */
export const needFFmpeg = (ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg") =>
	new Promise((done, fail) => {
		const child = spawn(ffmpeg, ["-version"], { windowsHide: true, stdio: "ignore" });
		child.once("error", (error) => fail(error.code === "ENOENT" ? bad(MISSING) : error));
		child.once("close", done);
	});

let busy = Promise.resolve();
/** Does `work` when all before it is done. One that is stopped while it waits gives its turn away, and one that began ends by itself. */
export function inTurn(work, signal) {
	let began = false;
	const mine = busy.then(() => {
		if (signal?.aborted) return null;
		began = true;
		return work();
	});
	busy = mine.catch(() => {});
	if (!signal) return mine;
	return Promise.race([mine, new Promise((_, fail) => signal.addEventListener("abort", () => began || fail(bad("It was stopped.")), { once: true }))]);
}

/** Runs FFmpeg, and answers "" or what it said last. `told` hears how many seconds are done. */
function run(ffmpeg, args, signal, told) {
	return new Promise((done, fail) => {
		const child = spawn(ffmpeg, ["-v", "error", "-nostdin", "-nostats", "-progress", "pipe:1", "-y", ...args], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], signal });
		try {
			// The person goes on with something else meanwhile.
			setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
		} catch {
			// It is over already, or the system does not let us.
		}
		let said = "";
		let failed = null;
		child.stdout.setEncoding("latin1").on("data", (text) => {
			const [, time] = /out_time_us=(\d+)(?![^]*out_time_us=\d)/.exec(text) ?? [];
			if (time) told(Number(time) / 1e6);
		});
		child.stderr.setEncoding("latin1").on("data", (text) => (said = (said + text).slice(-2000)));
		child.once("error", (error) => {
			failed = error;
			if (child.pid === undefined) fail(error.code === "ENOENT" ? bad(MISSING) : error);
		});
		// Only then is its file free to be taken away.
		child.once("close", (code) => {
			if (signal?.aborted) fail(bad("It was stopped."));
			else if (failed) fail(failed);
			else done(code === 0 ? "" : said.trim() || "It failed.");
		});
	});
}

/**
 * Writes what is in `path` to `to`, and answers the ending it has now. `name` is what the person calls it, and `told` hears
 * `{ part, left }`: the share that is done, and about how many seconds it still takes.
 */
export async function playableOf(path, to, name, { signal, told = () => {}, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", probe = ffprobe } = {}) {
	const unread = `"${name}" can't be read as a video, a picture or a sound.`;
	const facts = await probe(path, undefined, (said) => ({ ...factsOf(said), light: lightOf(said) })).catch(() => {
		throw bad(unread);
	});
	if (!facts) throw bad(MISSING);
	if (facts.kind !== "video" && facts.kind !== "audio") throw bad(unread);
	const isVideo = facts.kind === "video";
	const { bavail, bsize } = await statfs(dirname(to));
	if (bavail * bsize < SPARE + (facts.duration ?? 0) * (isVideo ? A_SECOND : 40_000)) throw bad(FULL);
	const began = Date.now();
	const far = (seconds) => {
		const part = facts.duration ? Math.min(seconds / facts.duration, 1) : 0;
		told({ part, ...(part > 0.02 && { left: ((Date.now() - began) / 1000 / part) * (1 - part) }) });
	};
	// An odd side can't be written. FFmpeg turns what the phone only marked as turned.
	const made = (colours) => [
		...ONLY_MEDIA, "-i", path,
		...(isVideo ? ["-map", "0:V:0", "-map", "0:a?", "-vf", ["scale=trunc(iw/2)*2:trunc(ih/2)*2", ...(colours ? [colours] : []), "format=yuv420p"].join(), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-g", "60", ...(colours ? ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"] : [])] : ["-vn"]),
		"-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", to,
	];
	const isBright = isVideo && BRIGHT.has(facts.light);
	let why = await run(ffmpeg, made(isBright ? forScreen(facts.light) : ""), signal, far);
	if (why && isBright && /zscale|tonemap/i.test(why)) why = await run(ffmpeg, made(PLAIN), signal, far);
	if (why) throw bad(/No space left|ENOSPC/i.test(why) ? FULL : unread);
	if (!(await stat(to)).size) throw bad(unread);
	return isVideo ? ".mp4" : ".m4a";
}
