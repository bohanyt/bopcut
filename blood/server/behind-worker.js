// The thread of behind.js: FFmpeg reads single pictures of a file, and the arithmetic of the page makes one of them.

import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { Behind, momentsIn, plateSize } from "../web/measure/behind.js";
import { pngOf } from "./hdr.js";
import { ONLY_MEDIA } from "./only-media.js";
import { shownOf } from "./shown.js";

const { path, from, to, out, ffmpeg, ffprobe } = workerData;
let reading = null;

parentPort.on("message", () => {
	reading?.kill();
	parentPort.close();
	process.exit();
});

/** The picture at a second of the file, four bytes a point, or null when there is none. */
function pictureAt(time, [width, height], filter) {
	const args = ["-v", "error", "-nostdin", "-seek_timestamp", "1", "-ss", Math.max(0, time).toFixed(6), ...ONLY_MEDIA, "-i", path, "-map", "0:v:0", "-frames:v", "1", "-vf", filter, "-f", "rawvideo", "-"];
	return new Promise((done, fail) => {
		const child = (reading = spawn(ffmpeg, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
		const parts = [];
		child.stdout.on("data", (part) => parts.push(part));
		child.once("error", fail);
		child.once("close", () => {
			reading = null;
			const all = Buffer.concat(parts);
			done(all.length === width * height * 4 ? all : null);
		});
	});
}

try {
	const film = await shownOf(path, ffprobe);
	const size = plateSize(...film.shown);
	// Without a word of how its colours were written the preview takes a large video for Rec. 709, FFmpeg for Rec. 601.
	const colours = film.matrix === "unknown" && Math.min(...film.coded) >= 720 ? ":in_color_matrix=bt709" : "";
	const filter = `scale=${size.join(":")}:flags=area${colours},format=rgba`;
	const behind = new Behind(...size);
	const moments = momentsIn({ from, to }, film);
	let count = 0;
	for (const [i, { time, isOwn }] of moments.entries()) {
		const rgba = await pictureAt(time, size, filter);
		if (rgba) behind.add(rgba, isOwn);
		if (rgba && isOwn) count++;
		parentPort.postMessage({ share: (0.9 * (i + 1)) / moments.length });
	}
	if (!count) throw Error("FFmpeg can't read the pictures of this file.");
	const { data, isSteady } = behind.made();
	const [width, height] = size;
	const rgb = Buffer.alloc(width * height * 3);
	for (let i = 0, k = 0; k < rgb.length; i += 4, k += 3) [rgb[k], rgb[k + 1], rgb[k + 2]] = [data[i], data[i + 1], data[i + 2]];
	await writeFile(out, pngOf({ width, height, data: rgb }));
	parentPort.postMessage({ isSteady });
} catch (error) {
	parentPort.postMessage({ why: error.code === "ENOENT" ? "What is behind it can't be found here: FFmpeg is not installed." : error.message });
}
