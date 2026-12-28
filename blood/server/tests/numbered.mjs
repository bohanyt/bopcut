// Real videos for the checks, made by FFmpeg: each picture carries its own number, as eight bars.
// FFMPEG_NEEDED=1 makes a missing FFmpeg a failure; without it what needs one is skipped.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";

const NEEDED = Boolean(process.env.FFMPEG_NEEDED);
const there = ["ffmpeg", "ffprobe"].every((name) => spawnSync(name, ["-version"], { windowsHide: true }).status === 0);
export const FFMPEG = { timeout: 90000, skip: there || NEEDED ? false : "needs FFmpeg" };

/** Eight bars, 20 pixels each: the bits of the picture's number, bright for one. */
const NUMBERED = "geq=lum='if(mod(floor(N/pow(2,floor(X/20))),2),235,16)':cb=128:cr=128";
/** Makes a video with a tone. The pictures are 160 x 32. */
export const make = (to, { rate = "30", filter = "", more = [], seconds = 3 }) =>
	execFileSync(
		"ffmpeg",
		["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", `color=black:s=160x32:r=${rate}:d=${seconds}`, "-f", "lavfi", "-i", `sine=d=${seconds}`]
			.concat(["-vf", `${NUMBERED}${filter}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "24", "-bf", "3", "-threads", "2", ...more, to]),
		{ windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
	);

/** When the first picture of a file starts, on the clock a player shows: FFmpeg may let the sound begin before it. */
export function firstOf(video) {
	const read = ["-v", "error", "-of", "json", "-select_streams", "v:0", "-show_entries", "packet=pts_time:format=start_time", video];
	const { packets, format } = JSON.parse(execFileSync("ffprobe", read, { windowsHide: true }));
	return Math.min(...packets.map((packet) => Number(packet.pts_time))) - Math.max(0, Number(format.start_time));
}

/** The number a still carries. */
export function numberOf(png) {
	const gray = execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", png, "-pix_fmt", "gray", "-f", "rawvideo", "-"], { windowsHide: true });
	assert.equal(gray.length, 160 * 32);
	let number = 0;
	for (let bit = 0; bit < 8; bit += 1) if (gray[160 * 16 + 20 * bit + 10] > 125) number += 2 ** bit;
	return number;
}
