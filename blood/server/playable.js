// A video or a sound that the browser can't play, as an iPhone or a camera may write it, made into one that it can: the same
// picture and sound in a file every browser opens. The page says which ones it can't play (openOrRemake in web/open-file.js).
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { ffprobe } from "./files.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";

const bad = (why) => new Refusal("call", why);

/** Writes what is in `path` to `to`, and answers the ending it has now. `name` is what the person calls it. */
export async function playableOf(path, to, name, { signal, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", probe = ffprobe } = {}) {
	const unread = `"${name}" can't be read as a video, a picture or a sound.`;
	const facts = await probe(path).catch(() => {
		throw bad(unread);
	});
	if (!facts) throw bad("The server can't read this kind of video: FFmpeg is not installed.");
	if (facts.kind !== "video" && facts.kind !== "audio") throw bad(unread);
	const sound = ["-c:a", "aac", "-b:a", "192k"];
	// An odd side can't be written. FFmpeg turns what the phone only marked as turned.
	const picture = ["-map", "0:V:0", "-map", "0:a?", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-g", "60"];
	const isVideo = facts.kind === "video";
	const args = ["-v", "error", "-nostdin", "-y", ...ONLY_MEDIA, "-i", path, ...(isVideo ? picture : ["-vn"]), ...sound, "-movflags", "+faststart", "-f", "mp4", to];
	await new Promise((done, fail) => {
		const child = spawn(ffmpeg, args, { windowsHide: true, stdio: "ignore", signal });
		child.on("error", (error) => fail(error.code === "ENOENT" ? bad("The server can't read this kind of video: FFmpeg is not installed.") : error));
		child.on("close", (code) => (code === 0 ? done() : fail(bad(unread))));
	});
	if (!(await stat(to)).size) throw bad(unread);
	return isVideo ? ".mp4" : ".m4a";
}
